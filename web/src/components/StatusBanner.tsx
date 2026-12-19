import type { LiveStatus } from '@dl/shared';
import type { ConnectionState } from '../live/store';
import { ago } from '../format';

interface Props {
  connection: ConnectionState;
  status: LiveStatus | null;
  lastSnapshot: number | null;
  error?: string;
  mapError: boolean;
  now: number;
}

/**
 * Zeigt ehrlich an, wenn Daten fehlen oder veraltet sind. Pro Zustand eine
 * kurze, verständliche Meldung – die wichtigste zuerst.
 */
export function StatusBanner({ connection, status, lastSnapshot, error, mapError, now }: Props) {
  const msgs: { tone: 'warn' | 'error' | 'info'; text: string }[] = [];
  if (connection === 'lost' && error) {
    msgs.push({ tone: 'error', text: `${error} Neuer Versuch läuft …` });
  } else if (connection === 'lost') {
    msgs.push({
      tone: 'error',
      text: `Verbindung unterbrochen – Fahrzeuge zuletzt ${ago(lastSnapshot, now)} aktualisiert. Neuer Versuch läuft …`,
    });
  } else if (status && !status.schedule.ok) {
    msgs.push({
      tone: 'error',
      text: status.schedule.message ?? 'Fahrplan nicht verfügbar – keine Fahrzeuge.',
    });
  } else if (status?.realtime.unsupported) {
    msgs.push({
      tone: 'info',
      text: 'Positionen nach Fahrplan. Echtzeit gibt es in der Android-App.',
    });
  } else if (status && !status.realtime.ok) {
    msgs.push({
      tone: 'warn',
      text: 'Keine aktuellen Echtzeitdaten – alle Positionen nur nach Fahrplan.',
    });
  }
  if (status?.tlms.enabled && !status.tlms.ok && connection !== 'lost') {
    msgs.push({
      tone: 'info',
      text: `TLMS nicht verfügbar (${status.tlms.message ?? 'keine Daten'}) – es wird ohne TLMS weitergerechnet.`,
    });
  }
  if (mapError) msgs.push({ tone: 'info', text: 'Kartenhintergrund lädt nicht vollständig.' });
  if (!msgs.length) return null;
  return (
    <div className="banners" role="status" aria-live="polite">
      {msgs.map((m) => (
        <div key={m.text} className={`banner ${m.tone}`}>
          {m.text}
        </div>
      ))}
    </div>
  );
}
