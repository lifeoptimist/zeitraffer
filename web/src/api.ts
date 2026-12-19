import type { LineSchema, Meta, ReachResult, StopDepartures, VehicleDetail } from '@dl/shared';
import { LOCAL, dataUrl, localEngine } from './local/engine';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { accept: 'application/json' } });
  if (!res.ok) {
    let msg = `Fehler ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      /* ignorieren */
    }
    throw new ApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

function orNotFound<T>(p: Promise<T | null>, what: string): Promise<T> {
  return p.then((v) => {
    if (v === null) throw new ApiError(`${what} nicht gefunden`, 404);
    return v;
  });
}

/** Handy-Version: statische Dateien + Fahrplan-Worker statt Server */
const localApi = {
  meta: async (signal?: AbortSignal) => get<Meta>(await dataUrl('meta.json'), signal),
  network: async (signal?: AbortSignal) =>
    get<GeoJSON.FeatureCollection>(await dataUrl('network.json'), signal).then(
      (n) => localEngine.currentNetwork() ?? n,
    ),
  vehicle: (id: string, _signal?: AbortSignal) => orNotFound(localEngine.vehicle(id), 'Fahrzeug'),
  departures: (stopId: string, _signal?: AbortSignal) =>
    orNotFound(localEngine.departures(stopId), 'Haltestelle'),
  lineSchema: (lineId: string, _signal?: AbortSignal) =>
    orNotFound(localEngine.schema(lineId), 'Linie'),
  reach: (origin: [number, number], maxMin: number, _signal?: AbortSignal) =>
    orNotFound(localEngine.reach(origin, maxMin), 'Fahrplan'),
};

const remoteApi = {
  meta: (signal?: AbortSignal) => get<Meta>('/api/meta', signal),
  network: (signal?: AbortSignal) => get<GeoJSON.FeatureCollection>('/api/network', signal),
  vehicle: (id: string, signal?: AbortSignal) =>
    get<VehicleDetail>(`/api/vehicles/${encodeURIComponent(id)}`, signal),
  departures: (stopId: string, signal?: AbortSignal) =>
    get<StopDepartures>(`/api/stops/${encodeURIComponent(stopId)}/departures`, signal),
  lineSchema: (lineId: string, signal?: AbortSignal) =>
    get<LineSchema>(`/api/lines/${encodeURIComponent(lineId)}/schema`, signal),
  reach: (origin: [number, number], maxMin: number, signal?: AbortSignal) =>
    get<ReachResult>(`/api/reach?lon=${origin[0]}&lat=${origin[1]}&min=${maxMin}`, signal),
};

export const api = LOCAL ? localApi : remoteApi;
