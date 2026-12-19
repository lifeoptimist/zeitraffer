/**
 * Umsteige-Rallye: Regeln als reine Funktionen (ohne React, ohne Netz).
 *
 * Ablauf: Start- und Zielhaltestelle werden zufällig gewählt, ohne gemeinsame
 * Linie (mindestens einmal umsteigen). Man wählt an der Haltestelle eine echte
 * Abfahrt, steigt ein, sobald das Fahrzeug laut Live-Daten abfährt, und steigt
 * an einem gewählten Halt aus, sobald es dort ankommt. Die Uhr läuft echt.
 */
import type { StopInfo, VehicleDetail } from '@dl/shared';

export interface Plan {
  vehicleId: string;
  lineId: string;
  headsign: string;
  /** erwartete Abfahrt an der aktuellen Haltestelle (ms) */
  dep: number;
}

export type Phase =
  | { kind: 'waiting'; at: string; plan: Plan | null }
  | {
      kind: 'riding';
      vehicleId: string;
      lineId: string;
      headsign: string;
      boardedAt: string;
      boardIndex: number;
      alightAt: string | null;
      /** letzte Station der Fahrt (falls das Fahrzeug verschwindet) */
      lastStation: string | null;
    }
  | { kind: 'won'; durationMs: number; transfers: number };

export interface GameState {
  startId: string;
  targetId: string;
  startedAt: number;
  boardings: number;
  phase: Phase;
}

export interface Advance {
  state: GameState;
  message?: string;
}

const CENTER: [number, number] = [13.7373, 51.0504];

export function distanceKm(a: [number, number], b: [number, number]): number {
  const kx = 111.32 * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110.57);
}

/** Zufällige Aufgabe: beide Halte mit Straßenbahn, 2,5–6 km auseinander, keine gemeinsame Linie */
export function pickTask(
  stops: StopInfo[],
  rnd: () => number = Math.random,
): { startId: string; targetId: string } | null {
  const pool = stops.filter(
    (s) =>
      s.modes.includes('tram') && distanceKm([s.lon, s.lat], CENTER) < 6.5 && s.lines.length >= 2,
  );
  if (pool.length < 2) return null;
  for (let i = 0; i < 400; i++) {
    const a = pool[Math.floor(rnd() * pool.length)]!;
    const b = pool[Math.floor(rnd() * pool.length)]!;
    const d = distanceKm([a.lon, a.lat], [b.lon, b.lat]);
    if (a.id === b.id || d < 2.5 || d > 6) continue;
    if (a.lines.some((l) => b.lines.includes(l))) continue;
    return { startId: a.id, targetId: b.id };
  }
  return null;
}

export function newGame(startId: string, targetId: string, now: number): GameState {
  return {
    startId,
    targetId,
    startedAt: now,
    boardings: 0,
    phase: { kind: 'waiting', at: startId, plan: null },
  };
}

const stationOf = (s: VehicleDetail['stops'][number]) => s.stationId ?? s.stopId;
const timeOf = (s: VehicleDetail['stops'][number]) => s.predicted ?? s.scheduled;

function arrive(g: GameState, station: string, now: number, name: (id: string) => string): Advance {
  if (station === g.targetId) {
    return {
      state: {
        ...g,
        phase: {
          kind: 'won',
          durationMs: now - g.startedAt,
          transfers: Math.max(0, g.boardings - 1),
        },
      },
      message: `Ziel erreicht: ${name(station)}!`,
    };
  }
  return {
    state: { ...g, phase: { kind: 'waiting', at: station, plan: null } },
    message: `Ausgestiegen: ${name(station)}. Jetzt umsteigen!`,
  };
}

/**
 * Schreibt den Spielstand mit den aktuellen Fahrtdaten fort.
 * `detail` = null heißt: Fahrt nicht (mehr) gefunden.
 */
export function advance(
  g: GameState,
  detail: VehicleDetail | null,
  now: number,
  name: (id: string) => string,
): Advance {
  const p = g.phase;
  if (p.kind === 'waiting' && p.plan) {
    if (!detail) {
      return {
        state: { ...g, phase: { ...p, plan: null } },
        message: 'Diese Fahrt gibt es nicht mehr – such dir eine andere.',
      };
    }
    // Halt an der eigenen Haltestelle, zeitlich am nächsten an der geplanten Abfahrt
    let k = -1;
    for (let i = 0; i < detail.stops.length - 1; i++) {
      if (stationOf(detail.stops[i]!) !== p.at) continue;
      if (
        k < 0 ||
        Math.abs(timeOf(detail.stops[i]!) - p.plan.dep) <
          Math.abs(timeOf(detail.stops[k]!) - p.plan.dep)
      )
        k = i;
    }
    if (k < 0) {
      return {
        state: { ...g, phase: { ...p, plan: null } },
        message: 'Diese Fahrt hält hier nicht.',
      };
    }
    const s = detail.stops[k]!;
    if (s.skipped) {
      return {
        state: { ...g, phase: { ...p, plan: null } },
        message: 'Der Halt entfällt – such dir eine andere Fahrt.',
      };
    }
    const dep = timeOf(s);
    if (s.passed || now >= dep) {
      return {
        state: {
          ...g,
          boardings: g.boardings + 1,
          phase: {
            kind: 'riding',
            vehicleId: p.plan.vehicleId,
            lineId: p.plan.lineId,
            headsign: p.plan.headsign,
            boardedAt: p.at,
            boardIndex: k,
            alightAt: null,
            lastStation: stationOf(detail.stops[detail.stops.length - 1]!),
          },
        },
        message: `Eingestiegen – Richtung ${p.plan.headsign}`,
      };
    }
    // Abfahrtszeit nachführen (Verspätung)
    return dep !== p.plan.dep
      ? { state: { ...g, phase: { ...p, plan: { ...p.plan, dep } } } }
      : { state: g };
  }

  if (p.kind === 'riding') {
    if (!detail) return arrive(g, p.lastStation ?? p.boardedAt, now, name);
    const stops = detail.stops;
    // Ausstieg am gewählten Halt; am Ziel steigt man immer automatisch aus
    for (let j = p.boardIndex + 1; j < stops.length; j++) {
      const s = stops[j]!;
      const st = stationOf(s);
      if (s.skipped || (st !== g.targetId && st !== p.alightAt)) continue;
      if (s.passed || now >= timeOf(s)) return arrive(g, st, now, name);
      break;
    }
    const last = stops[stops.length - 1]!;
    if (last.passed || now >= timeOf(last) + 30_000) return arrive(g, stationOf(last), now, name);
    return { state: g };
  }
  return { state: g };
}

/** Halte, an denen man aussteigen kann (nach dem Einstieg, noch nicht erreicht) */
export function alightOptions(g: GameState, detail: VehicleDetail): VehicleDetail['stops'] {
  if (g.phase.kind !== 'riding') return [];
  return detail.stops.slice(g.phase.boardIndex + 1).filter((s) => !s.passed && !s.skipped);
}
