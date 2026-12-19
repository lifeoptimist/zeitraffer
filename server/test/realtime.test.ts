import { describe, expect, it } from 'vitest';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { decodeFeed } from '../src/rt/realtime.js';

const { transit_realtime: T } = GtfsRealtimeBindings;

function feed(entities: GtfsRealtimeBindings.transit_realtime.IFeedEntity[]): Uint8Array {
  const msg = T.FeedMessage.create({
    header: { gtfsRealtimeVersion: '2.0', timestamp: 1_797_692_084 },
    entity: entities,
  });
  return T.FeedMessage.encode(msg).finish();
}

describe('decodeFeed', () => {
  it('filtert Fahrten und liest Verspätungen, Ausfälle und ausgelassene Halte', () => {
    const buf = feed([
      {
        id: '1',
        tripUpdate: {
          trip: { tripId: 'dvb1', startDate: '20261219' },
          stopTimeUpdate: [
            { stopSequence: 0, departure: { delay: 0 } },
            { stopSequence: 3, arrival: { delay: -45 }, departure: { delay: 30 } },
            { stopSequence: 4, scheduleRelationship: 1 },
          ],
        },
      },
      {
        id: '2',
        tripUpdate: { trip: { tripId: 'dvb2', startDate: '20261219', scheduleRelationship: 3 } },
      },
      { id: '3', tripUpdate: { trip: { tripId: 'fremd' }, stopTimeUpdate: [{ stopSequence: 0 }] } },
    ]);
    const snap = decodeFeed(buf, (id) => id.startsWith('dvb'));
    expect(snap.feedTime).toBe(1_797_692_084_000);
    expect(snap.trips.size).toBe(2);
    const t1 = snap.trips.get('dvb1|20261219')!;
    expect(t1.canceled).toBe(false);
    expect(t1.updates[0]).toMatchObject({ seq: 0, depDelay: 0, arrDelay: null });
    expect(t1.updates[1]).toMatchObject({ seq: 3, arrDelay: -45, depDelay: 30 });
    expect(t1.updates[2]!.skipped).toBe(true);
    expect(snap.trips.get('dvb2|20261219')!.canceled).toBe(true);
  });

  it('nutzt einen leeren Betriebstag, wenn start_date fehlt', () => {
    const snap = decodeFeed(feed([{ id: '1', tripUpdate: { trip: { tripId: 'x' } } }]), () => true);
    expect(snap.trips.has('x|')).toBe(true);
  });
});
