import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Mode } from '@dl/shared';

/** Persistente Einstellungen im localStorage (robust gegen gesperrten Speicher). */
function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* privat/gesperrt: dann eben nicht gespeichert */
  }
}

export function usePersistent<T>(key: string, fallback: T): [T, (v: T | ((p: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => read(key, fallback));
  useEffect(() => write(key, value), [key, value]);
  return [value, setValue];
}

export interface Filters {
  modes: Record<Mode, boolean>;
  /** ausgeblendete Linien (route_id) */
  hidden: string[];
  onlyFavorites: boolean;
}

export const DEFAULT_FILTERS: Filters = {
  modes: { tram: true, bus: true, sbahn: true },
  hidden: [],
  onlyFavorites: false,
};

export function useFilters() {
  const [f, setF] = usePersistent<Filters>('dl.filters.v1', DEFAULT_FILTERS);
  // Gespeicherte Filter älterer Versionen kennen neue Verkehrsmittel (S-Bahn) noch nicht
  const merged = useMemo(
    () => ({ ...DEFAULT_FILTERS, ...f, modes: { ...DEFAULT_FILTERS.modes, ...f.modes } }),
    [f],
  );
  return [merged, setF] as const;
}

export function useFavorites() {
  const [favs, setFavs] = usePersistent<string[]>('dl.favorites.v1', []);
  const toggle = useCallback(
    (id: string) => setFavs((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id])),
    [setFavs],
  );
  return [favs, toggle] as const;
}

function mediaStore(query: string) {
  return {
    subscribe(cb: () => void) {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    get: () => window.matchMedia(query).matches,
  };
}

const darkStore = mediaStore('(prefers-color-scheme: dark)');
const motionStore = mediaStore('(prefers-reduced-motion: reduce)');
const wideStore = mediaStore('(min-width: 900px)');

export function useDarkMode(): boolean {
  return useSyncExternalStore(darkStore.subscribe, darkStore.get, () => false);
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(motionStore.subscribe, motionStore.get, () => false);
}

export function useWide(): boolean {
  return useSyncExternalStore(wideStore.subscribe, wideStore.get, () => false);
}

/** Sekündlich aktualisierte Uhr für Countdown-Anzeigen */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
