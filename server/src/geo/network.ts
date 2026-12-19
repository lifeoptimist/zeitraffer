/**
 * Netzgraph aus den Liniengeometrien der Stadt Dresden (OGC API).
 *
 * Die Quelldaten liefern je Linie ungerichtete, ungeordnete Teilstücke, teils
 * mit Lücken. Wir verschmelzen alle Linien eines Verkehrsmittels zu einem
 * Graphen und suchen zwischen zwei Haltestellen den kürzesten Weg. Kanten der
 * eigenen Linie werden bevorzugt, damit z. B. eine Tram nicht über eine
 * Parallelstrecke einer anderen Linie "abkürzt".
 */
import { type LonLat, type XY, dist, projectOnSegment, toXY } from './geo.js';

export interface LineFeature {
  line: string; // Linienname wie in GTFS route_short_name
  parts: LonLat[][];
}

interface Edge {
  a: number;
  b: number;
  len: number;
  lines: string[];
  alive: boolean;
}

interface EdgeHit {
  edge: number;
  t: number;
  d: number;
  point: XY;
}

export interface RouteResult {
  points: XY[];
  length: number;
}

export interface NetworkOptions {
  /** Knoten näher als dieser Abstand werden verschmolzen (m) */
  snap?: number;
  /** Lose Enden werden bis zu diesem Abstand an Nachbarkanten angeschlossen (m) */
  joinDangling?: number;
  /** Strafe für Kanten fremder Linien */
  foreignPenalty?: number;
}

const CELL = 60; // Rasterweite des Kantenindex in Metern

export class Network {
  readonly nodes: XY[] = [];
  readonly edges: Edge[] = [];
  private adj: number[][] = [];
  private grid = new Map<string, number[]>();
  private nodeGrid = new Map<string, number[]>();
  private readonly snap: number;
  private readonly joinDangling: number;
  private readonly foreignPenalty: number;

  constructor(features: LineFeature[], opts: NetworkOptions = {}) {
    this.snap = opts.snap ?? 3;
    this.joinDangling = opts.joinDangling ?? 15;
    this.foreignPenalty = opts.foreignPenalty ?? 1.5;
    for (const f of features) {
      for (const part of f.parts) {
        let prev = -1;
        for (const ll of part) {
          const n = this.nodeFor(toXY(ll));
          if (prev >= 0 && prev !== n) this.addEdge(prev, n, [f.line]);
          prev = n;
        }
      }
    }
    this.rebuildEdgeGrid();
    this.connectNearbyNodes();
    this.rebuildEdgeGrid();
  }

  get edgeCount(): number {
    return this.edges.filter((e) => e.alive).length;
  }

  // ---------- Aufbau ----------

  private key(x: number, y: number, cell: number): string {
    return `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  }

  private nodeFor(p: XY): number {
    const cx = Math.floor(p[0] / this.snap);
    const cy = Math.floor(p[1] / this.snap);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = this.nodeGrid.get(`${cx + dx},${cy + dy}`);
        if (!list) continue;
        for (const n of list) if (dist(this.nodes[n]!, p) <= this.snap) return n;
      }
    }
    const id = this.nodes.length;
    this.nodes.push(p);
    this.adj.push([]);
    const k = `${cx},${cy}`;
    const l = this.nodeGrid.get(k);
    if (l) l.push(id);
    else this.nodeGrid.set(k, [id]);
    return id;
  }

  private addEdge(a: number, b: number, lines: string[]): number {
    // Doppelte Kanten zusammenführen
    for (const ei of this.adj[a]!) {
      const e = this.edges[ei]!;
      if (e.alive && ((e.a === a && e.b === b) || (e.a === b && e.b === a))) {
        for (const l of lines) if (!e.lines.includes(l)) e.lines.push(l);
        return ei;
      }
    }
    const id = this.edges.length;
    this.edges.push({
      a,
      b,
      len: dist(this.nodes[a]!, this.nodes[b]!),
      lines: [...lines],
      alive: true,
    });
    this.adj[a]!.push(id);
    this.adj[b]!.push(id);
    return id;
  }

  private rebuildEdgeGrid(): void {
    this.grid.clear();
    this.edges.forEach((e, i) => {
      if (e.alive) this.indexEdge(i);
    });
  }

  private indexEdge(i: number): void {
    const e = this.edges[i]!;
    const A = this.nodes[e.a]!;
    const B = this.nodes[e.b]!;
    const x0 = Math.floor(Math.min(A[0], B[0]) / CELL);
    const x1 = Math.floor(Math.max(A[0], B[0]) / CELL);
    const y0 = Math.floor(Math.min(A[1], B[1]) / CELL);
    const y1 = Math.floor(Math.max(A[1], B[1]) / CELL);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const k = `${x},${y}`;
        const l = this.grid.get(k);
        if (l) l.push(i);
        else this.grid.set(k, [i]);
      }
    }
  }

  /** Teilt Kante `ei` am Punkt mit Parameter t, gibt den neuen Knoten zurück. */
  private splitEdge(ei: number, point: XY): number {
    const e = this.edges[ei]!;
    const n = this.nodes.length;
    this.nodes.push(point);
    this.adj.push([]);
    e.alive = false;
    const e1 = this.addEdge(e.a, n, e.lines);
    const e2 = this.addEdge(n, e.b, e.lines);
    this.indexEdge(e1);
    this.indexEdge(e2);
    return n;
  }

  /**
   * Verbindet Knoten mit Kanten anderer Teilstücke, die sehr nahe vorbeilaufen
   * (gemeinsame Gleise, T-Kreuzungen ohne gemeinsamen Stützpunkt) sowie lose
   * Enden mit etwas größerer Toleranz.
   */
  private connectNearbyNodes(): void {
    const nodeCount = this.nodes.length;
    for (let n = 0; n < nodeCount; n++) {
      const degree = this.adj[n]!.filter((ei) => this.edges[ei]!.alive).length;
      const tol = degree <= 1 ? this.joinDangling : this.snap * 1.5;
      const hits = this.nearestEdges(this.nodes[n]!, tol, 4).filter((h) => {
        const e = this.edges[h.edge]!;
        return e.a !== n && e.b !== n;
      });
      for (const h of hits) {
        const e = this.edges[h.edge]!;
        if (!e.alive) continue;
        let target: number;
        if (h.t < 0.02 || dist(h.point, this.nodes[e.a]!) < this.snap) target = e.a;
        else if (h.t > 0.98 || dist(h.point, this.nodes[e.b]!) < this.snap) target = e.b;
        else target = this.splitEdge(h.edge, h.point);
        if (target !== n) {
          const ne = this.addEdge(n, target, ['~']);
          this.indexEdge(ne);
        }
        if (degree > 1) break; // für innere Knoten reicht eine Verbindung
      }
    }
  }

  // ---------- Abfragen ----------

  nearestEdges(p: XY, maxDist: number, limit = 8, line?: string): EdgeHit[] {
    const r = Math.ceil(maxDist / CELL);
    const cx = Math.floor(p[0] / CELL);
    const cy = Math.floor(p[1] / CELL);
    const seen = new Set<number>();
    const hits: EdgeHit[] = [];
    for (let x = cx - r; x <= cx + r; x++) {
      for (let y = cy - r; y <= cy + r; y++) {
        const list = this.grid.get(`${x},${y}`);
        if (!list) continue;
        for (const ei of list) {
          if (seen.has(ei)) continue;
          seen.add(ei);
          const e = this.edges[ei]!;
          if (!e.alive) continue;
          if (line && !e.lines.includes(line)) continue;
          const pr = projectOnSegment(p, this.nodes[e.a]!, this.nodes[e.b]!);
          if (pr.d <= maxDist) hits.push({ edge: ei, t: pr.t, d: pr.d, point: pr.point });
        }
      }
    }
    hits.sort((a, b) => a.d - b.d);
    return hits.slice(0, limit);
  }

  /** Bester Anschlusspunkt einer Haltestelle; Kanten der eigenen Linie werden bevorzugt. */
  attach(p: XY, line: string, maxDist: number): EdgeHit | null {
    const any = this.nearestEdges(p, maxDist, 1)[0];
    if (!any) return null;
    const own = this.nearestEdges(p, Math.min(maxDist, any.d + 25), 1, line)[0];
    return own ?? any;
  }

  private weight(e: Edge, line: string): number {
    return e.lines.includes(line) ? e.len : e.len * this.foreignPenalty;
  }

  /**
   * Kürzester Weg zwischen zwei Punkten im Netz (A*), bezogen auf eine Linie.
   * Gibt null zurück, wenn kein plausibler Weg existiert.
   */
  route(from: XY, to: XY, line: string, maxAttach = 80): RouteResult | null {
    const s = this.attach(from, line, maxAttach);
    const t = this.attach(to, line, maxAttach);
    if (!s || !t) return null;
    const straight = dist(s.point, t.point);
    const es = this.edges[s.edge]!;
    const et = this.edges[t.edge]!;

    // Gleiche Kante: direkter Weg entlang der Kante
    if (s.edge === t.edge) {
      return { points: [s.point, t.point], length: straight };
    }

    const limit = Math.max(straight * 3, straight + 1500);
    const n = this.nodes.length;
    const g = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const heap = new MinHeap();
    const h = (i: number) => dist(this.nodes[i]!, t.point);

    const startCost = (node: number, frac: number) => {
      const c = frac * this.weight(es, line);
      if (c < g[node]!) {
        g[node] = c;
        prev[node] = -2; // Start
        heap.push(node, c + h(node));
      }
    };
    startCost(es.a, s.t);
    startCost(es.b, 1 - s.t);

    const wT = this.weight(et, line);
    const endA = t.t * wT;
    const endB = (1 - t.t) * wT;
    let bestEnd = Infinity;
    let bestEndNode = -1;

    while (heap.size) {
      const [u, f] = heap.pop()!;
      if (f >= bestEnd) break;
      if (f > limit * this.foreignPenalty) break;
      const gu = g[u]!;
      if (u === et.a && gu + endA < bestEnd) {
        bestEnd = gu + endA;
        bestEndNode = u;
      }
      if (u === et.b && gu + endB < bestEnd) {
        bestEnd = gu + endB;
        bestEndNode = u;
      }
      for (const ei of this.adj[u]!) {
        const e = this.edges[ei]!;
        if (!e.alive) continue;
        const v = e.a === u ? e.b : e.a;
        const c = gu + this.weight(e, line);
        if (c < g[v]!) {
          g[v] = c;
          prev[v] = u;
          heap.push(v, c + h(v));
        }
      }
    }
    if (bestEndNode < 0) return null;

    const nodePath: number[] = [];
    for (let v = bestEndNode; v >= 0; v = prev[v]!) nodePath.push(v);
    nodePath.reverse();
    const points: XY[] = [s.point, ...nodePath.map((i) => this.nodes[i]!), t.point];
    const clean: XY[] = [];
    for (const p of points) {
      const last = clean[clean.length - 1];
      if (!last || dist(last, p) > 0.01) clean.push(p);
    }
    let length = 0;
    for (let i = 1; i < clean.length; i++) length += dist(clean[i - 1]!, clean[i]!);

    // Plausibilität: ein Umweg von mehr als Faktor 2,5 deutet auf fehlende Geometrie hin
    if (length > Math.max(straight * 2.5, straight + 400)) return null;
    return { points: clean, length };
  }
}

/** Binärer Min-Heap für (Knoten, Priorität). */
class MinHeap {
  private ids: number[] = [];
  private pr: number[] = [];

  get size(): number {
    return this.ids.length;
  }

  push(id: number, p: number): void {
    this.ids.push(id);
    this.pr.push(p);
    let i = this.ids.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.pr[parent]! <= this.pr[i]!) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): [number, number] | undefined {
    if (!this.ids.length) return undefined;
    const top: [number, number] = [this.ids[0]!, this.pr[0]!];
    const lastId = this.ids.pop()!;
    const lastPr = this.pr.pop()!;
    if (this.ids.length) {
      this.ids[0] = lastId;
      this.pr[0] = lastPr;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.ids.length && this.pr[l]! < this.pr[m]!) m = l;
        if (r < this.ids.length && this.pr[r]! < this.pr[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private swap(i: number, j: number): void {
    [this.ids[i], this.ids[j]] = [this.ids[j]!, this.ids[i]!];
    [this.pr[i], this.pr[j]] = [this.pr[j]!, this.pr[i]!];
  }
}
