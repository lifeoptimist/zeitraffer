/**
 * Fahrzeugmarker auf der Grafikkarte: eine eigene WebGL-Zeichenfläche über der
 * Karte. Alle Marker (Linienschild, Richtungsspitze, Auswahlring, Fahrzeugform)
 * liegen als Bilder in einer Textur und werden je Bild in einem Durchgang
 * gezeichnet. Die Karte selbst wird dafür nicht neu gerendert – das spart Akku.
 *
 * Barrierefreiheit: Eine unsichtbare Liste von Knöpfen (nur bei nahem Zoom)
 * macht die Fahrzeuge per Tastatur und Screenreader erreichbar.
 */
import type { Map as MlMap } from 'maplibre-gl';
import type { LineInfo, Mode } from '@dl/shared';
import { delayLong, modeName } from '../format';
import { type AnimatedVehicle, type LiveStore } from '../live/store';

export interface OverlayOptions {
  lines: Map<string, LineInfo>;
  isVisible: (v: AnimatedVehicle) => boolean;
  onSelect: (id: string) => void;
  reducedMotion: boolean;
  dark?: boolean;
}

const SOURCE_TEXT = {
  realtime: 'Position aus Echtzeit geschätzt',
  schedule: 'Position nur nach Fahrplan',
  tlms: 'Position von TLMS-Funkdaten',
} as const;

/** Größen in CSS-Pixeln je Zoomstufe */
const SIZE = { near: 28, mid: 20, far: 9 } as const;
type ZoomClass = keyof typeof SIZE;

// ---------------------------------------------------------------- Sprites

interface Sprite {
  /** Texturkoordinaten */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** Größe in CSS-Pixeln (inkl. Rand) und Mittelpunkt-Versatz */
  w: number;
  h: number;
}

const ATLAS = 2048;
const PAD = 4; // Platz für Schatten

class Atlas {
  readonly canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private x = 0;
  private y = 0;
  private rowH = 0;
  private sprites = new Map<string, Sprite>();
  /** Zähler, damit die Textur nur bei Änderungen neu hochgeladen wird */
  version = 0;

  constructor(readonly dpr: number) {
    this.canvas.width = ATLAS;
    this.canvas.height = ATLAS;
    this.ctx = this.canvas.getContext('2d')!;
  }

  clear(): void {
    this.ctx.clearRect(0, 0, ATLAS, ATLAS);
    this.sprites.clear();
    this.x = this.y = this.rowH = 0;
    this.version++;
  }

  get(key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): Sprite {
    const have = this.sprites.get(key);
    if (have) return have;
    const pw = Math.ceil((w + PAD * 2) * this.dpr);
    const ph = Math.ceil((h + PAD * 2) * this.dpr);
    if (this.x + pw > ATLAS) {
      this.x = 0;
      this.y += this.rowH + 1;
      this.rowH = 0;
    }
    if (this.y + ph > ATLAS) this.clear(); // voll: neu anfangen (sehr selten)
    const c = this.ctx;
    c.save();
    c.translate(this.x, this.y);
    c.scale(this.dpr, this.dpr);
    c.translate(PAD, PAD);
    draw(c);
    c.restore();
    const s: Sprite = {
      u0: this.x / ATLAS,
      v0: this.y / ATLAS,
      u1: (this.x + pw) / ATLAS,
      v1: (this.y + ph) / ATLAS,
      w: w + PAD * 2,
      h: h + PAD * 2,
    };
    this.x += pw + 1;
    this.rowH = Math.max(this.rowH, ph);
    this.sprites.set(key, s);
    this.version++;
    return s;
  }
}

function shapePath(c: CanvasRenderingContext2D, mode: Mode, w: number, h: number, r: number) {
  c.beginPath();
  if (mode === 'bus' && w === h) c.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2);
  else c.roundRect(0, 0, w, h, mode === 'tram' ? r : h / 2);
}

function bodyWidth(mode: Mode, size: number): number {
  return mode === 'sbahn' ? Math.round(size * 1.35) : size;
}

const FONT = '"Barlow Semi Condensed", "Barlow", system-ui, sans-serif';

/** Linienschild wie bisher im CSS: Farbe, Rand, Schatten, Nummer */
function drawBadge(
  c: CanvasRenderingContext2D,
  line: LineInfo | undefined,
  mode: Mode,
  size: number,
  ring: string,
  hatched: boolean,
  label: boolean,
) {
  const w = bodyWidth(mode, size);
  const h = size;
  const r = size >= 20 ? 6 : 2;
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.35)';
  c.shadowBlur = size >= 20 ? 3 : 1;
  c.shadowOffsetY = size >= 20 ? 1 : 0;
  shapePath(c, mode, w, h, r);
  c.fillStyle = line?.color ?? '#5B6770';
  c.fill();
  c.restore();
  if (hatched) {
    c.save();
    shapePath(c, mode, w, h, r);
    c.clip();
    c.strokeStyle = 'rgba(255,255,255,0.22)';
    c.lineWidth = 2;
    for (let x = -h; x < w + h; x += 5) {
      c.beginPath();
      c.moveTo(x, h);
      c.lineTo(x + h, 0);
      c.stroke();
    }
    c.restore();
  }
  shapePath(c, mode, w, h, r);
  c.lineWidth = size >= 20 ? 1.5 : 1;
  c.strokeStyle = ring;
  c.stroke();
  if (!label) return;
  const text = line?.name ?? '?';
  c.fillStyle = line?.textColor ?? '#FFFFFF';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let fs = mode === 'tram' ? 14 : 13;
  c.font = `700 ${fs}px ${FONT}`;
  while (c.measureText(text).width > w - 4 && fs > 8) {
    fs -= 1;
    c.font = `700 ${fs}px ${FONT}`;
  }
  c.fillText(text, w / 2, h / 2 + 0.5);
}

function drawArrow(c: CanvasRenderingContext2D, color: string, ring: string) {
  // Spitze nach oben, 10 × 6 px
  c.beginPath();
  c.moveTo(5, 0);
  c.lineTo(10, 6);
  c.lineTo(0, 6);
  c.closePath();
  c.lineWidth = 2;
  c.strokeStyle = ring;
  c.stroke();
  c.fillStyle = color;
  c.fill();
}

// ---------------------------------------------------------------- WebGL

const VS = `
attribute vec2 a_pos;
attribute vec2 a_uv;
attribute vec4 a_color;
attribute float a_gray;
uniform vec2 u_size;
varying vec2 v_uv;
varying vec4 v_color;
varying float v_gray;
void main() {
  vec2 clip = a_pos / u_size * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = a_uv;
  v_color = a_color;
  v_gray = a_gray;
}`;

const FS = `
precision mediump float;
uniform sampler2D u_tex;
varying vec2 v_uv;
varying vec4 v_color;
varying float v_gray;
void main() {
  vec4 t = texture2D(u_tex, v_uv);
  vec3 rgb = t.rgb * v_color.rgb;
  float l = dot(rgb, vec3(0.299, 0.587, 0.114));
  rgb = mix(rgb, vec3(l), v_gray);
  float a = t.a * v_color.a;
  gl_FragColor = vec4(rgb * v_color.a, a);
}`;

/** Floats je Vertex: x, y, u, v, r, g, b, a, gray */
const STRIDE = 9;

class SpriteBatch {
  private gl: WebGLRenderingContext;
  private buf: WebGLBuffer;
  private tex: WebGLTexture;
  private data = new Float32Array(STRIDE * 6 * 2048);
  private n = 0;
  private uSize: WebGLUniformLocation;
  private texVersion = -1;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL nicht verfügbar');
    this.gl = gl;
    const prog = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VS],
      [gl.FRAGMENT_SHADER, FS],
    ] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(sh) ?? 'Shader');
      gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog);
    gl.useProgram(prog);
    this.buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const attr = (name: string, size: number, offset: number) => {
      const loc = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
    };
    attr('a_pos', 2, 0);
    attr('a_uv', 2, 2);
    attr('a_color', 4, 4);
    attr('a_gray', 1, 8);
    this.uSize = gl.getUniformLocation(prog, 'u_size')!;
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  begin(w: number, h: number, atlas: Atlas): void {
    const gl = this.gl;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(this.uSize, w, h);
    if (atlas.version !== this.texVersion) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
      this.texVersion = atlas.version;
    }
    this.n = 0;
  }

  /**
   * Zeichnet ein Sprite mit Mittelpunkt (x, y), Skalierung, Drehung (Grad,
   * im Uhrzeigersinn), Färbung und Graustufe.
   */
  draw(
    s: Sprite,
    x: number,
    y: number,
    scale: number,
    rot: number,
    color: [number, number, number, number],
    gray = 0,
    sx = 1,
    sy = 1,
    oy = 0,
  ): void {
    if ((this.n + 6) * STRIDE > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    const hw = (s.w / 2) * scale * sx;
    const hh = (s.h / 2) * scale * sy;
    const a = (rot * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    // Ecken relativ zum Mittelpunkt, optional nach oben versetzt (oy, vor der Drehung)
    const corner = (cx: number, cy: number, u: number, v: number) => {
      const py = cy - oy;
      const i = this.n * STRIDE;
      this.data[i] = x + cx * cos - py * sin;
      this.data[i + 1] = y + cx * sin + py * cos;
      this.data[i + 2] = u;
      this.data[i + 3] = v;
      this.data[i + 4] = color[0];
      this.data[i + 5] = color[1];
      this.data[i + 6] = color[2];
      this.data[i + 7] = color[3];
      this.data[i + 8] = gray;
      this.n++;
    };
    corner(-hw, -hh, s.u0, s.v0);
    corner(hw, -hh, s.u1, s.v0);
    corner(-hw, hh, s.u0, s.v1);
    corner(hw, -hh, s.u1, s.v0);
    corner(hw, hh, s.u1, s.v1);
    corner(-hw, hh, s.u0, s.v1);
  }

  flush(): void {
    const gl = this.gl;
    if (!this.n) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.n * STRIDE), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, this.n);
  }

  isLost(): boolean {
    return this.gl.isContextLost();
  }
}

// ---------------------------------------------------------------- Overlay

function hexRgb(hex: string | undefined): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return [0.36, 0.4, 0.44];
  const n = parseInt(m[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Länge des Schweifs in ms Fahrzeit */
const TAIL_MS = 30_000;

function geoBearing(a: [number, number], b: [number, number]): number | null {
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  const dy = b[1] - a[1];
  if (Math.hypot(dx, dy) < 1.5e-5) return null; // < ~1,5 m
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

interface Drawn {
  id: string;
  x: number;
  y: number;
  r: number;
}

/** Zustand je Fahrzeug, der nur für die Darstellung gebraucht wird */
interface ViewState {
  shownBearing: number;
  /** jüngste Positionen für den kleinen Schweif [lon, lat, t] */
  hist?: [number, number, number][];
}

const WHITE: [number, number, number, number] = [1, 1, 1, 1];

export class VehicleOverlay {
  private canvas: HTMLCanvasElement;
  private batch: SpriteBatch | null = null;
  private atlas: Atlas;
  private a11y: HTMLDivElement;
  private raf = 0;
  private storeVersion = -1;
  private selected: string | null = null;
  private focused: string | null = null;
  private followId: string | null = null;
  private lastDraw = 0;
  private lastTs = 0;
  private opts: OverlayOptions;
  private drawn: Drawn[] = [];
  private view = new Map<string, ViewState>();
  private zoomClass: ZoomClass = 'near';
  private lowPower = false;
  private failed = false;
  private onRender = () => this.frame(performance.now(), true);
  private onMove = (e: { point: { x: number; y: number } }) => {
    const hit = this.hit(e.point);
    this.map.getCanvas().style.cursor = hit ? 'pointer' : '';
  };

  constructor(
    private readonly map: MlMap,
    private readonly store: LiveStore,
    opts: OverlayOptions,
  ) {
    this.opts = opts;
    this.atlas = new Atlas(Math.min(3, window.devicePixelRatio || 1));
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'vehicle-gl';
    this.canvas.setAttribute('aria-hidden', 'true');
    map.getCanvasContainer().appendChild(this.canvas);
    try {
      this.batch = new SpriteBatch(this.canvas);
    } catch (err) {
      console.warn('Fahrzeugmarker: WebGL nicht verfügbar', err);
      this.failed = true;
    }
    this.canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.batch = new SpriteBatch(this.canvas);
      this.atlas.version++;
    });

    this.a11y = document.createElement('div');
    this.a11y.className = 'vehicle-a11y';
    this.a11y.setAttribute('role', 'group');
    this.a11y.setAttribute('aria-label', 'Fahrzeuge in der Nähe');
    map.getContainer().appendChild(this.a11y);
    this.a11y.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
      if (b?.dataset.id) this.opts.onSelect(b.dataset.id);
    });
    this.a11y.addEventListener('focusin', (e) => {
      this.focused = (e.target as HTMLElement).dataset.id ?? null;
    });
    this.a11y.addEventListener('focusout', () => {
      this.focused = null;
    });

    map.on('render', this.onRender);
    map.on('mousemove', this.onMove);
    // Akku schonen: bei wenig Akku ohne Ladegerät seltener zeichnen
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener(t: string, cb: () => void): void;
      }>;
    };
    void nav
      .getBattery?.()
      .then((b) => {
        const upd = () => (this.lowPower = !b.charging && b.level <= 0.2);
        upd();
        b.addEventListener('levelchange', upd);
        b.addEventListener('chargingchange', upd);
      })
      .catch(() => undefined);
    // Atlas neu zeichnen, sobald die Schrift geladen ist
    void document.fonts?.load(`700 14px ${FONT}`).then(() => this.atlas.clear());
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  /** true, wenn kein WebGL verfügbar ist (dann zeigt die Karte keine Marker) */
  get unavailable(): boolean {
    return this.failed;
  }

  update(opts: Partial<OverlayOptions>): void {
    const themeChanged = opts.dark !== undefined && opts.dark !== this.opts.dark;
    const linesChanged = opts.lines !== undefined && opts.lines !== this.opts.lines;
    this.opts = { ...this.opts, ...opts };
    if (themeChanged || linesChanged) this.atlas.clear();
    this.storeVersion = -1;
    this.lastDraw = 0;
  }

  setSelected(id: string | null): void {
    this.selected = id;
    this.lastDraw = 0;
  }

  setFollow(id: string | null): void {
    this.followId = id;
  }

  positionOf(id: string): [number, number] | null {
    const v = this.store.vehicles.get(id);
    return v ? this.store.position(v, this.store.serverNow()) : null;
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.map.off('render', this.onRender);
    this.map.off('mousemove', this.onMove);
    this.canvas.remove();
    this.a11y.remove();
  }

  /** Nächstes Fahrzeug unter dem Punkt (Bildschirm-Pixel) */
  hit(p: { x: number; y: number }): string | null {
    let best: Drawn | null = null;
    let bestD = Infinity;
    for (const d of this.drawn) {
      const dist = Math.hypot(d.x - p.x, d.y - p.y);
      if (dist <= d.r + 6 && dist < bestD) {
        best = d;
        bestD = dist;
      }
    }
    return best?.id ?? null;
  }

  // ------------------------------------------------------------ Zeichnen

  private targetInterval(): number {
    if (this.opts.reducedMotion) return 1000;
    const base =
      this.zoomClass === 'far' ? 1000 / 12 : this.zoomClass === 'mid' ? 1000 / 30 : 1000 / 60;
    return this.lowPower ? base * 2 : base;
  }

  private loop(ts: number): void {
    this.raf = requestAnimationFrame(this.loop);
    if (ts - this.lastDraw < this.targetInterval() - 2) return;
    this.frame(ts, false);
  }

  private resize(): { w: number; h: number } {
    const mc = this.map.getCanvas();
    const w = mc.clientWidth;
    const h = mc.clientHeight;
    const dpr = this.atlas.dpr;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }
    return { w, h };
  }

  private frame(ts: number, fromMap: boolean): void {
    // Karte bewegt sich: in jedem Kartenbild mitzeichnen; sonst nach eigener Bildrate
    if (fromMap && ts - this.lastDraw < 4) return;
    const dt = this.lastTs ? Math.min(250, ts - this.lastTs) : 16;
    this.lastTs = ts;
    this.lastDraw = ts;
    const state = this.store.getState();
    if (state.version !== this.storeVersion) {
      this.storeVersion = state.version;
      this.refreshA11y();
    }
    const zoom = this.map.getZoom();
    const zc: ZoomClass = zoom < 11.5 ? 'far' : zoom < 13 ? 'mid' : 'near';
    if (zc !== this.zoomClass) {
      this.zoomClass = zc;
      this.refreshA11y();
    }
    const t = this.store.serverNow();
    if (this.followId) {
      const v = this.store.vehicles.get(this.followId);
      // nicht während einer Zoom-Animation (z. B. Tasten +/−), sonst bricht sie ab
      if (v && !this.map.isEasing() && !this.map.isZooming())
        this.map.setCenter(this.store.position(v, t));
    }
    if (!this.batch || this.batch.isLost()) return;
    const { w, h } = this.resize();
    this.draw(w, h, t, zoom, dt);
  }

  private draw(w: number, h: number, t: number, zoom: number, dt: number): void {
    const batch = this.batch!;
    const { lines, isVisible, dark } = this.opts;
    const ring = dark ? '#14110D' : '#FFFFFF';
    const ink = dark ? '#F2F3F5' : '#111214';
    const mapBearing = this.map.getBearing();
    const lost = this.store.getState().connection === 'lost';
    const zc = this.zoomClass;
    const size = SIZE[zc];
    const scale = zc === 'mid' ? SIZE.mid / SIZE.near : 1;
    const k = 1 - Math.exp(-dt / 140); // Glättung der Drehung

    interface Item {
      v: AnimatedVehicle;
      x: number;
      y: number;
      b: number;
      sel: boolean;
      hist?: [number, number, number][];
    }
    const items: Item[] = [];
    for (const [id, v] of this.store.vehicles) {
      if (!isVisible(v)) continue;
      const pos = this.store.position(v, t);
      const p = this.map.project(pos);
      if (p.x < -60 || p.y < -60 || p.x > w + 60 || p.y > h + 60) continue;
      // Richtung aus der Bewegung, sanft nachgeführt
      const ahead = this.store.position(v, t + 1500);
      const target = geoBearing(pos, ahead) ?? v.bearing;
      v.bearing = target;
      let vs = this.view.get(id);
      if (!vs) this.view.set(id, (vs = { shownBearing: target }));
      const diff = ((target - vs.shownBearing + 540) % 360) - 180;
      vs.shownBearing = (vs.shownBearing + diff * (this.opts.reducedMotion ? 1 : k) + 360) % 360;
      // Verlauf für den Schweif (Sprünge nach neuer Meldung verwerfen)
      if (!this.opts.reducedMotion && this.zoomClass !== 'far') {
        const h = (vs.hist ??= []);
        const last = h[h.length - 1];
        if (!last || t - last[2] >= 250) {
          if (last && Math.abs(pos[0] - last[0]) + Math.abs(pos[1] - last[1]) > 0.0012)
            h.length = 0;
          h.push([pos[0], pos[1], t]);
        }
        while (h.length && t - h[0]![2] > TAIL_MS) h.shift();
      } else vs.hist = undefined;
      items.push({
        v,
        x: p.x,
        y: p.y,
        b: vs.shownBearing,
        sel: id === this.selected,
        hist: vs.hist,
      });
    }
    // weiter unten Liegendes oben zeichnen, Auswahl ganz oben
    items.sort((a, b) => (a.sel ? 1 : 0) - (b.sel ? 1 : 0) || a.y - b.y);

    batch.begin(w, h, this.atlas);
    const drawn: Drawn[] = [];
    for (const it of items) {
      const d = it.v.data;
      const line = lines.get(d.lineId);
      const mode: Mode = line?.mode ?? 'bus';
      const stale = lost || this.store.isStale(it.v, t);
      // Je älter die Echtzeitmeldung, desto blasser (ab 2 min, höchstens auf 55 %)
      let alpha = d.source === 'schedule' ? 0.88 : 1;
      if (d.rtAge !== undefined && d.rtAge > 120)
        alpha *= Math.max(0.55, 1 - (d.rtAge - 120) / 900);
      if (stale) alpha = 0.4;
      const gray = stale ? 1 : 0;
      const rel = it.b - mapBearing;
      const key = `${d.lineId}|${zc === 'far' ? 'f' : 'n'}|${d.source === 'schedule' ? 'h' : ''}`;
      const bw = bodyWidth(mode, zc === 'far' ? SIZE.far : SIZE.near);

      // kleiner Schweif: verblassende Punkte entlang des zuletzt gefahrenen Wegs,
      // fest in Bildschirmpixeln hinter dem Schild
      if (it.hist && it.hist.length > 1 && d.state === 'moving' && !stale) {
        const rgb = hexRgb(line?.color);
        const dot = this.atlas.get('tail', 12, 12, (c) => {
          c.beginPath();
          c.arc(6, 6, 6, 0, Math.PI * 2);
          c.fillStyle = '#fff';
          c.fill();
        });
        const start = size * 0.45;
        const len = zc === 'mid' ? 16 : 24;
        const n = zc === 'mid' ? 6 : 8;
        // Weg rückwärts in Pixeln
        const pts: [number, number][] = [[it.x, it.y]];
        let total = 0;
        for (let i = it.hist.length - 1; i >= 0 && total < start + len; i--) {
          const q = this.map.project([it.hist[i]![0], it.hist[i]![1]]);
          const prev = pts[pts.length - 1]!;
          const dd = Math.hypot(q.x - prev[0], q.y - prev[1]);
          if (dd < 0.5) continue;
          total += dd;
          pts.push([q.x, q.y]);
        }
        const avail = Math.min(len, total - start);
        if (avail > 4) {
          let seg = 1;
          let acc = 0;
          for (let k = 0; k < n; k++) {
            const f = k / (n - 1);
            const target = start + f * avail;
            while (seg < pts.length - 1) {
              const sl = Math.hypot(
                pts[seg]![0] - pts[seg - 1]![0],
                pts[seg]![1] - pts[seg - 1]![1],
              );
              if (acc + sl >= target) break;
              acc += sl;
              seg++;
            }
            const p0 = pts[seg - 1]!;
            const p1 = pts[seg]!;
            const sl = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
            const u = Math.max(0, Math.min(1, (target - acc) / sl));
            const r = ((zc === 'mid' ? 3.2 : 4.2) * (1 - f * 0.6)) / 6;
            batch.draw(dot, p0[0] + (p1[0] - p0[0]) * u, p0[1] + (p1[1] - p0[1]) * u, r, 0, [
              rgb[0],
              rgb[1],
              rgb[2],
              0.7 * (1 - f) * alpha,
            ]);
          }
        }
      }

      // Auswahl- bzw. Fokusring
      if (it.sel || d.id === this.focused) {
        const rs = this.atlas.get(
          `sel|${mode}|${ring}|${ink}`,
          bodyWidth(mode, SIZE.near) + 9,
          SIZE.near + 9,
          (c) => {
            const ww = bodyWidth(mode, SIZE.near) + 9;
            const hh = SIZE.near + 9;
            c.save();
            c.shadowColor = 'rgba(0,0,0,0.35)';
            c.shadowBlur = 6;
            c.shadowOffsetY = 2;
            shapePath(c, mode, ww, hh, 9);
            c.fillStyle = ink;
            c.fill();
            c.restore();
            c.save();
            c.translate(2.5, 2.5);
            shapePath(c, mode, ww - 5, hh - 5, 7.5);
            c.fillStyle = ring;
            c.fill();
            c.restore();
          },
        );
        batch.draw(rs, it.x, it.y, scale * 1.22, 0, WHITE);
      }

      // Richtungsspitze
      if (zc !== 'far' && !stale) {
        const arrow = this.atlas.get(`arrow|${d.lineId}|${ring}`, 10, 6, (c) =>
          drawArrow(c, line?.color ?? '#5B6770', ring),
        );
        const radius = (size / 2) * (it.sel ? 1.22 : 1) + (zc === 'mid' ? 6 : 7) - 3 * scale;
        batch.draw(
          arrow,
          it.x,
          it.y,
          scale,
          rel,
          [1, 1, 1, d.state === 'waiting' ? 0.45 : alpha],
          gray,
          1,
          1,
          radius,
        );
      }

      // Linienschild
      const badge = this.atlas.get(`${key}|${ring}`, bw, zc === 'far' ? SIZE.far : SIZE.near, (c) =>
        drawBadge(
          c,
          line,
          mode,
          zc === 'far' ? SIZE.far : SIZE.near,
          ring,
          d.source === 'schedule' && zc !== 'far',
          zc !== 'far',
        ),
      );
      const bScale = (zc === 'far' ? 1 : scale) * (it.sel ? 1.22 : 1);
      batch.draw(badge, it.x, it.y, bScale, 0, [1, 1, 1, alpha], gray);

      // TLMS-Punkt und Störungshinweis
      if (zc !== 'far') {
        const half = (bw * bScale) / 2;
        if (d.source === 'tlms') {
          const dot = this.atlas.get(`tlms|${ring}`, 8, 8, (c) => {
            c.beginPath();
            c.arc(4, 4, 4, 0, Math.PI * 2);
            c.fillStyle = '#17A34A';
            c.fill();
            c.lineWidth = 1.5;
            c.strokeStyle = ring;
            c.stroke();
          });
          batch.draw(dot, it.x + half - 1, it.y - (size * bScale) / 2 + 1, scale, 0, WHITE);
        }
        if (d.alert) {
          const al = this.atlas.get(`alert|${ring}`, 12, 12, (c) => {
            c.beginPath();
            c.arc(6, 6, 6, 0, Math.PI * 2);
            c.fillStyle = '#E8590C';
            c.fill();
            c.lineWidth = 1.5;
            c.strokeStyle = ring;
            c.stroke();
            c.fillStyle = '#fff';
            c.font = `800 9px ${FONT}`;
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText('!', 6, 6.5);
          });
          batch.draw(al, it.x - half + 1, it.y - (size * bScale) / 2 + 1, scale, 0, WHITE);
        }
      }
      drawn.push({ id: d.id, x: it.x, y: it.y, r: Math.max(8, (size * bScale) / 2) });
    }
    batch.flush();
    this.drawn = drawn;
    // Zustand verschwundener Fahrzeuge aufräumen
    if (this.view.size > this.store.vehicles.size * 2 + 50)
      for (const id of this.view.keys()) if (!this.store.vehicles.has(id)) this.view.delete(id);
  }

  // ------------------------------------------------------------ Barrierefreiheit

  /** Unsichtbare Knöpfe für die Fahrzeuge im Ausschnitt (nicht bei weitem Zoom) */
  private refreshA11y(): void {
    const { lines, isVisible } = this.opts;
    // weit herausgezoomt keine Einzelfahrzeuge (zu viele, zu klein)
    const near = this.zoomClass !== 'far';
    const keep = new Set<string>();
    if (near) {
      const b = this.map.getBounds();
      const t = this.store.serverNow();
      let count = 0;
      for (const [id, v] of this.store.vehicles) {
        if (count >= 80) break;
        if (!isVisible(v)) continue;
        const p = this.store.position(v, t);
        if (!b.contains(p)) continue;
        keep.add(id);
        count++;
        let btn = this.a11y.querySelector<HTMLButtonElement>(`button[data-id="${CSS.escape(id)}"]`);
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.dataset.id = id;
          this.a11y.appendChild(btn);
        }
        const d = v.data;
        const line = lines.get(d.lineId);
        btn.textContent = `${modeName(line?.mode)} ${line?.name ?? ''} nach ${d.headsign}, ${
          d.delay === null ? 'nach Fahrplan' : delayLong(d.delay)
        }, nächster Halt ${d.nextStop}. ${SOURCE_TEXT[d.source]}`;
      }
    }
    for (const btn of [...this.a11y.querySelectorAll<HTMLButtonElement>('button[data-id]')])
      if (!keep.has(btn.dataset.id!)) btn.remove();
  }
}
