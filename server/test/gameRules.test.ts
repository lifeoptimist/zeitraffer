import { describe, expect, it } from 'vitest';
import type { StopInfo, VehicleDetail } from '@dl/shared';
import { type GameState, advance, newGame, pickTask } from '../../web/src/game/rules';

const name = (id: string) => id.toUpperCase();
const T0 = 1_000_000;

function trip(stations: string[], times: number[], passedUntil = -1): VehicleDetail {
  return {
    id: 'v1',
    tripId: 't1',
    lineId: '3',
    headsign: 'End',
    delay: null,
    source: 'realtime',
    geometry: 'exact',
    stops: stations.map((s, i) => ({
      stopId: `${s}:1`,
      stationId: s,
      name: s,
      scheduled: times[i]!,
      predicted: null,
      passed: i <= passedUntil,
    })),
  };
}

describe('Umsteige-Rallye', () => {
  it('wählt Start und Ziel ohne gemeinsame Linie', () => {
    const s = (id: string, lon: number, lines: string[]): StopInfo => ({
      id,
      name: id,
      lon,
      lat: 51.05,
      lines,
      modes: ['tram'],
    });
    const stops = [s('a', 13.7, ['1', '2']), s('b', 13.75, ['1', '4']), s('c', 13.76, ['3', '6'])];
    for (let i = 0; i < 20; i++) {
      const t = pickTask(stops)!;
      expect(['a|c', 'c|a']).toContain(`${t.startId}|${t.targetId}`);
    }
  });

  it('einsteigen, umsteigen, ankommen', () => {
    let g = newGame('a', 'd', T0);
    g = {
      ...g,
      phase: {
        kind: 'waiting',
        at: 'a',
        plan: { vehicleId: 'v1', lineId: '3', headsign: 'End', dep: T0 + 60_000 },
      },
    };
    const d = trip(['x', 'a', 'b', 'c'], [T0, T0 + 60_000, T0 + 120_000, T0 + 180_000]);
    // noch vor der Abfahrt: warten
    expect(advance(g, d, T0 + 30_000, name).state.phase.kind).toBe('waiting');
    // Abfahrt erreicht: eingestiegen
    let r = advance(g, d, T0 + 61_000, name);
    expect(r.state.phase).toMatchObject({ kind: 'riding', boardIndex: 1 });
    expect(r.state.boardings).toBe(1);
    // Ausstieg an b wählen
    g = {
      ...r.state,
      phase: {
        ...(r.state.phase as Extract<GameState['phase'], { kind: 'riding' }>),
        alightAt: 'b',
      },
    };
    expect(advance(g, d, T0 + 100_000, name).state.phase.kind).toBe('riding');
    r = advance(g, d, T0 + 121_000, name);
    expect(r.state.phase).toEqual({ kind: 'waiting', at: 'b', plan: null });
    // zweite Fahrt hält am Ziel → automatisch ausgestiegen, gewonnen
    g = {
      ...r.state,
      phase: {
        kind: 'waiting',
        at: 'b',
        plan: { vehicleId: 'v2', lineId: '7', headsign: 'Z', dep: T0 + 200_000 },
      },
    };
    const d2 = trip(['b', 'd', 'z'], [T0 + 200_000, T0 + 300_000, T0 + 400_000]);
    r = advance(g, d2, T0 + 200_500, name);
    expect(r.state.phase.kind).toBe('riding');
    r = advance(r.state, d2, T0 + 300_000, name);
    expect(r.state.phase).toEqual({ kind: 'won', durationMs: 300_000, transfers: 1 });
  });

  it('verpasste/verschwundene Fahrt', () => {
    const g = {
      ...newGame('a', 'd', T0),
      phase: {
        kind: 'waiting' as const,
        at: 'a',
        plan: { vehicleId: 'v1', lineId: '3', headsign: 'E', dep: T0 },
      },
    };
    const r = advance(g, null, T0, name);
    expect(r.state.phase).toEqual({ kind: 'waiting', at: 'a', plan: null });
    expect(r.message).toBeTruthy();
  });

  it('Endhalt: man steigt automatisch aus', () => {
    const g = {
      ...newGame('a', 'd', T0),
      boardings: 1,
      phase: {
        kind: 'riding' as const,
        vehicleId: 'v1',
        lineId: '3',
        headsign: 'E',
        boardedAt: 'a',
        boardIndex: 0,
        alightAt: null,
        lastStation: 'c',
      },
    };
    const d = trip(['a', 'b', 'c'], [T0, T0 + 60_000, T0 + 120_000], 2);
    expect(advance(g, d, T0 + 130_000, name).state.phase).toEqual({
      kind: 'waiting',
      at: 'c',
      plan: null,
    });
  });
});
