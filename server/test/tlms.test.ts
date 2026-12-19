import { describe, expect, it } from 'vitest';
import { parseTlmsMessage } from '../src/rt/tlms.js';

const now = 1_797_692_084_000;

describe('parseTlmsMessage', () => {
  it('liest einen Wegpunkt mit String-Zahlen (Protobuf-JSON)', () => {
    const p = parseTlmsMessage(
      JSON.stringify({
        id: '17',
        source: 1,
        time: String(now),
        region: '0',
        lat: 51.05,
        lon: 13.73,
        line: 11,
        run: 3,
      }),
      now,
    );
    expect(p).toEqual({ line: '11', run: 3, lat: 51.05, lon: 13.73, time: now });
  });

  it('wandelt Sekunden-Zeitstempel um', () => {
    const p = parseTlmsMessage(
      JSON.stringify({ time: now / 1000, lat: 51.05, lon: 13.73, line: 3 }),
      now,
    );
    expect(p?.time).toBe(now);
    expect(p?.run).toBeNull();
  });

  it('verwirft fremde Regionen, fehlende Felder, Unsinn und Koordinaten außerhalb', () => {
    expect(
      parseTlmsMessage(JSON.stringify({ region: 1, lat: 51.05, lon: 13.73, line: 3 }), now),
    ).toBeNull();
    expect(parseTlmsMessage(JSON.stringify({ lat: 51.05, line: 3 }), now)).toBeNull();
    expect(parseTlmsMessage('kein json', now)).toBeNull();
    expect(parseTlmsMessage('[1,2]', now)).toBeNull();
    expect(parseTlmsMessage(JSON.stringify({ lat: 0, lon: 0, line: 3 }), now)).toBeNull();
  });

  it('ersetzt unplausible Zeitstempel durch die Empfangszeit', () => {
    const p = parseTlmsMessage(
      JSON.stringify({ time: 1000, lat: 51.05, lon: 13.73, line: 3 }),
      now,
    );
    expect(p?.time).toBe(now);
  });
});
