/**
 * Brücke zur Android-App (WebView). Im Browser ist sie nicht vorhanden.
 */
interface NativeBridge {
  getServer(): string;
  changeServer(): void;
  /** Liefert Positionen über window.dlNativeLocation */
  startLocation?(): void;
  /** true: die App reicht den GTFS-RT-Feed mit CORS durch (Handy-Version) */
  hasRealtimeProxy?(): boolean;
  /** Fahrt-IDs (Zeilenumbruch) → die App filtert den Feed nativ (ab 2.1) */
  setRealtimeTrips?(ids: string): void;
  /** kurzes haptisches Feedback (ab 2.1) */
  vibrate?(ms: number): void;
  /** versionCode der App (ab 2.1) */
  appVersion?(): number;
  /** Adresse im Browser öffnen (ab 2.1) */
  openExternal?(url: string): void;
}

export const nativeApp: NativeBridge | undefined = (
  window as unknown as { DresdenLiveApp?: NativeBridge }
).DresdenLiveApp;

declare global {
  interface Window {
    /** Von der Android-App bei „Zurück“ aufgerufen; true = in der App behandelt */
    dlHandleBack?: () => boolean;
    dlNativeLocation?: (lon: number, lat: number, accuracy: number) => void;
    dlNativeLocationError?: (code: 'denied' | 'off' | 'unavailable') => void;
  }
}

/** Kurzes haptisches Feedback: in der App nativ, im Browser über die Vibration-API */
export function haptic(ms = 10): void {
  try {
    if (nativeApp?.vibrate) nativeApp.vibrate(ms);
    else navigator.vibrate?.(ms);
  } catch {
    /* nicht unterstützt */
  }
}
