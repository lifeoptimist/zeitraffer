/** Nachrichten zwischen App und Fahrplan-Worker (Handy-Version ohne Server). */
import type {
  LineSchema,
  LiveSnapshot,
  ReachResult,
  StopDepartures,
  VehicleDetail,
} from '@dl/shared';
import type { FeatureCollection } from 'geojson';

export type WorkerRequest =
  | { type: 'init'; modelUrl: string; version: string; realtime: boolean }
  | { type: 'rtUnchanged'; fetchedAt: number }
  | { type: 'rt'; buf: ArrayBuffer; fetchedAt: number }
  | { type: 'rtError'; message: string }
  | { type: 'tlms'; on: boolean; url: string }
  | { type: 'call'; id: number; method: 'snapshot'; now: number }
  | { type: 'call'; id: number; method: 'vehicle'; now: number; vehicleId: string }
  | { type: 'call'; id: number; method: 'departures'; now: number; stopId: string }
  | { type: 'call'; id: number; method: 'schema'; now: number; lineId: string }
  | {
      type: 'call';
      id: number;
      method: 'reach';
      now: number;
      origin: [number, number];
      maxMin: number;
    };

export type WorkerResponse =
  | { type: 'ready'; trips: number; ms: number; tripIds: string }
  | { type: 'initError'; message: string }
  /** Liniennetz der Stadt angewendet: neue Netzlinien für die Karte */
  | { type: 'network'; network: FeatureCollection; info: string }
  | {
      type: 'result';
      id: number;
      value: LiveSnapshot | VehicleDetail | StopDepartures | LineSchema | ReachResult | null;
    };
