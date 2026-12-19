/**
 * Spielstand der Umsteige-Rallye: in localStorage gesichert, fragt während
 * einer geplanten oder laufenden Fahrt regelmäßig die Live-Fahrtdaten ab.
 */
import type { StopInfo, VehicleDetail } from '@dl/shared';
import { ApiError, api } from '../api';
import { type GameState, type Plan, advance, newGame, pickTask } from './rules';

const KEY = 'dl.game.v1';
const BEST_KEY = 'dl.game.best.v1';
const POLL_MS = 5000;

export interface GameView {
  game: GameState | null;
  /** zuletzt geladene Fahrtdaten des geplanten/aktuellen Fahrzeugs */
  detail: VehicleDetail | null;
  best: number | null;
}

function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function save(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* privat/gesperrt: Spiel läuft trotzdem, nur ohne Speichern */
  }
}

let view: GameView = { game: load<GameState>(KEY), detail: null, best: load<number>(BEST_KEY) };
const listeners = new Set<() => void>();
let onMessage: (msg: string) => void = () => undefined;
let names: (id: string) => string = (id) => id;
let timer: number | undefined;
let busy = false;

function set(next: Partial<GameView>) {
  view = { ...view, ...next };
  if ('game' in next) save(KEY, view.game);
  listeners.forEach((l) => l());
  schedule();
}

function vehicleOf(g: GameState | null): string | null {
  if (!g) return null;
  if (g.phase.kind === 'riding') return g.phase.vehicleId;
  if (g.phase.kind === 'waiting') return g.phase.plan?.vehicleId ?? null;
  return null;
}

async function tick() {
  const g = view.game;
  const vid = vehicleOf(g);
  if (!g || !vid || busy) return;
  busy = true;
  let detail: VehicleDetail | null = null;
  try {
    detail = await api.vehicle(vid);
  } catch (e) {
    busy = false;
    if (!(e instanceof ApiError && e.status === 404)) return; // Netzfehler: später nochmal
  }
  busy = false;
  if (view.game !== g) return; // inzwischen geändert (z. B. neu geplant)
  const r = advance(g, detail, Date.now(), names);
  if (r.state.phase.kind === 'won' && g.phase.kind !== 'won') {
    const ms = r.state.phase.durationMs;
    if (view.best === null || ms < view.best) {
      save(BEST_KEY, ms);
      view = { ...view, best: ms };
    }
  }
  set({ game: r.state, detail: vehicleOf(r.state) === vid ? detail : null });
  if (r.message) onMessage(r.message);
}

function schedule() {
  window.clearTimeout(timer);
  if (!vehicleOf(view.game) || document.hidden) return;
  timer = window.setTimeout(() => void tick().finally(schedule), POLL_MS);
}

document.addEventListener('visibilitychange', () => (document.hidden ? schedule() : void tick()));

export const gameStore = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  getState: () => view,
  configure(opts: { onMessage(msg: string): void; name(id: string): string }) {
    onMessage = opts.onMessage;
    names = opts.name;
    void tick();
    schedule();
  },
  start(stops: StopInfo[]): GameState | null {
    const task = pickTask(stops);
    if (!task) return null;
    const g = newGame(task.startId, task.targetId, Date.now());
    set({ game: g, detail: null });
    return g;
  },
  stop() {
    set({ game: null, detail: null });
  },
  plan(p: Plan) {
    const g = view.game;
    if (!g || g.phase.kind !== 'waiting') return;
    set({ game: { ...g, phase: { ...g.phase, plan: p } }, detail: null });
    void tick();
  },
  cancelPlan() {
    const g = view.game;
    if (!g || g.phase.kind !== 'waiting') return;
    set({ game: { ...g, phase: { ...g.phase, plan: null } }, detail: null });
  },
  alightAt(station: string | null) {
    const g = view.game;
    if (!g || g.phase.kind !== 'riding') return;
    set({ game: { ...g, phase: { ...g.phase, alightAt: station } } });
  },
};
