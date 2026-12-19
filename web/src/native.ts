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
