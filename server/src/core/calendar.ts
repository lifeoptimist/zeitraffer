/** Betriebstage nach calendar.txt und calendar_dates.txt */
import { type ServiceDate, weekdayOf } from './time.js';

export interface CalendarRow {
  days: string; // "1111100" Mo–So
  start: number;
  end: number;
}

export class ServiceCalendar {
  private cache = new Map<ServiceDate, Set<string>>();

  constructor(
    private readonly calendar: Map<string, CalendarRow>,
    /** service_id → (Datum → 1 hinzugefügt | 2 entfernt) */
    private readonly exceptions: Map<string, Map<number, number>>,
  ) {}

  isActive(serviceId: string, date: ServiceDate): boolean {
    const ex = this.exceptions.get(serviceId)?.get(date);
    if (ex === 1) return true;
    if (ex === 2) return false;
    const c = this.calendar.get(serviceId);
    if (!c || date < c.start || date > c.end) return false;
    return c.days[weekdayOf(date)] === '1';
  }

  activeServices(date: ServiceDate): Set<string> {
    let s = this.cache.get(date);
    if (!s) {
      s = new Set<string>();
      const ids = new Set([...this.calendar.keys(), ...this.exceptions.keys()]);
      for (const id of ids) if (this.isActive(id, date)) s.add(id);
      if (this.cache.size > 10) this.cache.clear();
      this.cache.set(date, s);
    }
    return s;
  }

  /** Rohdaten (für den statischen Export) */
  rows(): Map<string, CalendarRow> {
    return this.calendar;
  }
  exceptionRows(): Map<string, Map<number, number>> {
    return this.exceptions;
  }

  /** Letzter Tag, an dem überhaupt ein Dienst verkehrt */
  lastServiceDate(): number {
    let max = 0;
    for (const c of this.calendar.values()) max = Math.max(max, c.end);
    for (const m of this.exceptions.values())
      for (const [d, t] of m) if (t === 1) max = Math.max(max, d);
    return max;
  }
}
