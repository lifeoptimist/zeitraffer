import type { Meta, StopDepartures, VehicleDetail } from '@dl/shared';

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

export const api = {
  meta: (signal?: AbortSignal) => get<Meta>('/api/meta', signal),
  network: (signal?: AbortSignal) => get<GeoJSON.FeatureCollection>('/api/network', signal),
  vehicle: (id: string, signal?: AbortSignal) =>
    get<VehicleDetail>(`/api/vehicles/${encodeURIComponent(id)}`, signal),
  departures: (stopId: string, signal?: AbortSignal) =>
    get<StopDepartures>(`/api/stops/${encodeURIComponent(stopId)}/departures`, signal),
};
