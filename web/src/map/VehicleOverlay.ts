/**
 * Fahrzeugmarker als DOM-Overlay über der Karte, mit requestAnimationFrame
 * auf 60 fps bewegt. DOM-Knöpfe sind barrierearm (Fokus, ARIA-Label) und für
 * einige hundert Fahrzeuge schnell genug.
 */
import type { Map as MlMap } from 'maplibre-gl';
import type { LineInfo } from '@dl/shared';
import { delayLong, delayShort, delayTone, modeName } from '../format';
import { type AnimatedVehicle, type LiveStore } from '../live/store';

export interface OverlayOptions {
  lines: Map<string, LineInfo>;
  isVisible: (v: AnimatedVehicle) => boolean;
  onSelect: (id: string) => void;
  reducedMotion: boolean;
}

interface MarkerEl {
  root: HTMLButtonElement;
  dir: HTMLSpanElement;
  label: HTMLSpanElement;
  version: number;
  lastBearing: number;
  shown: boolean;
}

const SOURCE_TEXT = {
  realtime: 'Position aus Echtzeit geschätzt',
  schedule: 'Position nur nach Fahrplan',
  tlms: 'Position von TLMS-Funkdaten',
} as const;

function geoBearing(a: [number, number], b: [number, number]): number | null {
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  const dy = b[1] - a[1];
  if (Math.hypot(dx, dy) < 1.5e-5) return null; // < ~1,5 m
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

export class VehicleOverlay {
  private container: HTMLDivElement;
  private markers = new Map<string, MarkerEl>();
  private raf = 0;
  private storeVersion = -1;
  private selected: string | null = null;
  private followId: string | null = null;
  private lastFrame = 0;
  private zoomClass = '';
  private opts: OverlayOptions;

  constructor(
    private readonly map: MlMap,
    private readonly store: LiveStore,
    opts: OverlayOptions,
  ) {
    this.opts = opts;
    this.container = document.createElement('div');
    this.container.className = 'vehicle-layer';
    this.container.setAttribute('role', 'group');
    this.container.setAttribute('aria-label', 'Fahrzeuge');
    map.getCanvasContainer().appendChild(this.container);
    this.container.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button.veh');
      if (btn?.dataset.id) {
        e.stopPropagation();
        this.opts.onSelect(btn.dataset.id);
      }
    });
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  update(opts: Partial<OverlayOptions>): void {
    const linesChanged = opts.lines !== undefined && opts.lines !== this.opts.lines;
    this.opts = { ...this.opts, ...opts };
    // Marker, die vor den Liniendaten entstanden sind, neu beschriften
    if (linesChanged) for (const m of this.markers.values()) m.version = -1;
    this.storeVersion = -1; // Marker neu beschriften
  }

  setSelected(id: string | null): void {
    if (this.selected) this.markers.get(this.selected)?.root.classList.remove('selected');
    this.selected = id;
    if (id) this.markers.get(id)?.root.classList.add('selected');
  }

  setFollow(id: string | null): void {
    this.followId = id;
  }

  /** Aktuelle Position eines Fahrzeugs (für "Folgen" und Hineinzoomen) */
  positionOf(id: string): [number, number] | null {
    const v = this.store.vehicles.get(id);
    return v ? this.store.position(v, this.store.serverNow()) : null;
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.container.remove();
    this.markers.clear();
  }

  private createMarker(id: string): MarkerEl {
    const root = document.createElement('button');
    root.type = 'button';
    root.className = 'veh';
    root.dataset.id = id;
    const dir = document.createElement('span');
    dir.className = 'veh-dir';
    dir.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'veh-label';
    label.setAttribute('aria-hidden', 'true');
    root.append(dir, label);
    this.container.appendChild(root);
    return { root, dir, label, version: -1, lastBearing: NaN, shown: true };
  }

  private refreshMarkers(): void {
    const { lines } = this.opts;
    const state = this.store.getState();
    for (const [id, v] of this.store.vehicles) {
      let m = this.markers.get(id);
      if (!m) {
        m = this.createMarker(id);
        this.markers.set(id, m);
      }
      if (m.version === state.version) continue;
      m.version = state.version;
      const line = lines.get(v.data.lineId);
      const d = v.data;
      m.root.style.setProperty('--c', line?.color ?? '#5B6770');
      m.root.style.setProperty('--t', line?.textColor ?? '#FFFFFF');
      m.label.textContent = line?.name ?? '?';
      m.root.classList.toggle('bus', line?.mode === 'bus');
      m.root.classList.toggle('sbahn', line?.mode === 'sbahn');
      m.root.classList.toggle('src-schedule', d.source === 'schedule');
      m.root.classList.toggle('src-tlms', d.source === 'tlms');
      m.root.classList.toggle('geo-approx', d.geometry !== 'exact');
      m.root.classList.toggle('waiting', d.state === 'waiting');
      m.root.classList.toggle('selected', id === this.selected);
      m.root.dataset.tone = delayTone(d.delay);
      const mode = modeName(line?.mode);
      m.root.setAttribute(
        'aria-label',
        `${mode} ${line?.name ?? ''} nach ${d.headsign}, ${d.delay === null ? 'nach Fahrplan' : delayLong(d.delay)}, nächster Halt ${d.nextStop}. ${SOURCE_TEXT[d.source]}`,
      );
      m.root.title = `${line?.name ?? ''} → ${d.headsign} (${delayShort(d.delay)})`;
    }
    for (const [id, m] of this.markers) {
      if (!this.store.vehicles.has(id)) {
        m.root.remove();
        this.markers.delete(id);
      }
    }
  }

  private loop(ts: number): void {
    this.raf = requestAnimationFrame(this.loop);
    // Bei reduzierter Bewegung nur einmal pro Sekunde springen statt gleiten
    if (this.opts.reducedMotion && ts - this.lastFrame < 1000) return;
    this.lastFrame = ts;

    const state = this.store.getState();
    if (state.version !== this.storeVersion) {
      this.storeVersion = state.version;
      this.refreshMarkers();
    }

    const zoom = this.map.getZoom();
    const zc = zoom < 11.5 ? 'z-far' : zoom < 13 ? 'z-mid' : 'z-near';
    if (zc !== this.zoomClass) {
      this.container.classList.remove(this.zoomClass || 'none');
      this.container.classList.add(zc);
      this.zoomClass = zc;
      const focusable = zc === 'z-near';
      for (const m of this.markers.values()) m.root.tabIndex = focusable ? 0 : -1;
    }

    const t = this.store.serverNow();
    const canvas = this.map.getCanvas();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const mapBearing = this.map.getBearing();
    const lost = state.connection === 'lost';

    for (const [id, v] of this.store.vehicles) {
      const m = this.markers.get(id);
      if (!m) continue;
      const visible = this.opts.isVisible(v);
      const pos = this.store.position(v, t);
      const p = this.map.project(pos);
      const inView = p.x > -40 && p.y > -40 && p.x < w + 40 && p.y < h + 40;
      const show = visible && inView;
      if (show !== m.shown) {
        m.root.style.display = show ? '' : 'none';
        m.shown = show;
      }
      if (!show) continue;
      m.root.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;

      // Richtung aus der Bewegung ableiten, sonst vom Server
      const ahead = this.store.position(v, t + 1500);
      const b = geoBearing(pos, ahead) ?? v.bearing;
      v.bearing = b;
      const rel = Math.round(b - mapBearing);
      if (rel !== m.lastBearing) {
        m.dir.style.transform = `rotate(${rel}deg)`;
        m.lastBearing = rel;
      }
      m.root.classList.toggle('stale', lost || this.store.isStale(v, t));
    }

    if (this.followId) {
      const v = this.store.vehicles.get(this.followId);
      if (v) this.map.setCenter(this.store.position(v, t));
    }
  }
}
