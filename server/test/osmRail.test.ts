import { describe, expect, it } from 'vitest';
import {
  findSbahnRelations,
  findTrackRelations,
  parseRelationFull,
  sbahnRef,
} from '../src/geo/osmRail.js';

describe('S-Bahn-Gleise aus OpenStreetMap', () => {
  it('erkennt nur S1/S2/S3/S8 des VVO', () => {
    expect(sbahnRef('S 1')).toBe('S1');
    expect(sbahnRef('S8')).toBe('S8');
    expect(sbahnRef('S4')).toBeNull();
    expect(sbahnRef('RE 50')).toBeNull();
    const rels = findSbahnRelations({
      elements: [
        {
          type: 'relation',
          id: 1,
          tags: { route: 'train', ref: 'S 1', network: 'Verkehrsverbund Oberelbe' },
        },
        { type: 'relation', id: 2, tags: { route: 'train', ref: 'S1', network: 'S-Bahn München' } },
        {
          type: 'relation',
          id: 3,
          tags: { route: 'tracks', ref: 'S2', network: 'Verkehrsverbund Oberelbe' },
        },
        {
          type: 'relation',
          id: 4,
          tags: { route: 'train', ref: 'RE 50', network: 'Verkehrsverbund Oberelbe' },
        },
      ],
    });
    expect(rels).toEqual([{ id: 1, line: 'S1' }]);
    // Streckengleise (route=tracks) dienen als Ersatz für Lücken
    expect(
      findTrackRelations({
        elements: [
          { type: 'relation', id: 7, tags: { route: 'tracks', ref: '6258' } },
          { type: 'relation', id: 8, tags: { route: 'train', ref: 'RE 3' } },
        ],
      }),
    ).toEqual([7]);
  });

  it('übernimmt die Gleis-Ways und lässt Bahnsteige weg', () => {
    const f = parseRelationFull(
      {
        elements: [
          { type: 'node', id: 1, lon: 13.7, lat: 51.0 },
          { type: 'node', id: 2, lon: 13.71, lat: 51.0 },
          { type: 'node', id: 3, lon: 13.72, lat: 51.01 },
          { type: 'way', id: 10, nodes: [1, 2] },
          { type: 'way', id: 11, nodes: [2, 3] },
          { type: 'way', id: 12, nodes: [1, 3] },
          {
            type: 'relation',
            id: 99,
            members: [
              { type: 'node', ref: 1, role: 'stop' },
              { type: 'way', ref: 10, role: '' },
              { type: 'way', ref: 11, role: '' },
              { type: 'way', ref: 12, role: 'platform' },
            ],
          },
        ],
      },
      99,
      'S2',
    );
    expect(f?.line).toBe('S2');
    expect(f?.parts).toEqual([
      [
        [13.7, 51.0],
        [13.71, 51.0],
      ],
      [
        [13.71, 51.0],
        [13.72, 51.01],
      ],
    ]);
  });
});
