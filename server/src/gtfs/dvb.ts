/**
 * Auswahl der DVB-Linien aus dem deutschlandweiten Feed und ihre Farben.
 *
 * Der freie Feed von gtfs.de enthält keine eigene DVB-Agency: Alle Linien im
 * VVO-Gebiet hängen an "Verkehrsverbund Oberelbe". Deshalb wählen wir über
 * Agency, Verkehrsmittel und Liniennummer aus (siehe docs/datenquellen.md).
 *
 * route_color fehlt im Feed. Die Farben hier sind an die DVB-Liniennetzpläne
 * angelehnt, aber keine offiziellen Werte. Anpassen ist ausdrücklich erlaubt.
 */
import type { Mode } from '@dl/shared';

export const VVO_AGENCY_NAME = 'Verkehrsverbund Oberelbe';

export interface RouteRow {
  route_id: string;
  agency_id: string;
  route_short_name: string;
  route_type: string;
}

const TRAM_RE = /^([1-9]|1[0-3])$/;
const BUS_RE = /^(6[1-9]|[7-9]\d|98[ABC])$/;

/** Gibt das Verkehrsmittel zurück, falls die Route eine DVB-Linie ist. */
export function dvbMode(r: RouteRow, vvoAgencyIds: Set<string>): Mode | null {
  if (!vvoAgencyIds.has(r.agency_id)) return null;
  const name = r.route_short_name.trim();
  if (r.route_type === '0' || r.route_type === '900') return TRAM_RE.test(name) ? 'tram' : null;
  if (r.route_type === '3' || r.route_type === '700') return BUS_RE.test(name) ? 'bus' : null;
  return null;
}

const TRAM_COLORS: Record<string, string> = {
  '1': '#D4202C',
  '2': '#F08A00',
  '3': '#A8287F',
  '4': '#3C8D2F',
  '6': '#F3C400',
  '7': '#8B5A2B',
  '8': '#1A7BC5',
  '9': '#0E9384',
  '10': '#6F4E9E',
  '11': '#7AB929',
  '12': '#2F4BA0',
  '13': '#C8336B',
};

const BUS_PALETTE = [
  '#1F6FB2',
  '#7C3F98',
  '#0B8A6F',
  '#B0452A',
  '#3E5C9A',
  '#8A6D1F',
  '#AF2E5E',
  '#2B7A8C',
];

/** S-Bahn: einheitlich grün mit weißem „S“, wie an den Bahnhöfen */
export const SBAHN_COLOR = '#00843D';

export function lineColor(name: string, mode: Mode): string {
  if (mode === 'sbahn') return SBAHN_COLOR;
  if (mode === 'tram') return TRAM_COLORS[name] ?? '#5B6770';
  const n = parseInt(name, 10);
  const idx = Number.isFinite(n) ? n % BUS_PALETTE.length : name.length % BUS_PALETTE.length;
  return BUS_PALETTE[idx]!;
}

/** Relative Leuchtdichte nach WCAG */
function luminance(hex: string): number {
  const c = hex.replace('#', '');
  const ch = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  const lin = ch.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Weiß oder fast Schwarz, je nachdem was besser lesbar ist. */
export function textColorFor(bg: string): string {
  return contrastRatio(bg, '#FFFFFF') >= contrastRatio(bg, '#111418') ? '#FFFFFF' : '#111418';
}

export function lineSort(name: string, mode: Mode): number {
  const n = parseInt(name, 10);
  const base = Number.isFinite(n) ? n : 999;
  const suffix = name.replace(/^\d+/, '').charCodeAt(0) || 0;
  if (mode === 'sbahn') return 2000 + (parseInt(name.replace(/^S/, ''), 10) || 0);
  return (mode === 'tram' ? 0 : 1000) + base + suffix / 1000;
}

/** Anzeigename einer Haltestelle: "Dresden Postplatz" → "Postplatz" */
export function displayStopName(name: string): string {
  return name.replace(/^(Dresden|DD)\s+/, '').trim();
}
