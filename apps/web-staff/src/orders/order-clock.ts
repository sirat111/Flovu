import { useEffect, useState } from 'react';

// Die Fälligkeit rechnet der Server (`due_at`). Hier wird sie nur an seiner Uhr gemessen, die mit jeder Liste
// kommt (`server_time`): Eine Bestellung bleibt so nicht „in 25 Min fällig“, bis jemand neu lädt, und die falsche
// Uhr eines Tablets ändert nichts, weil von ihr nur die vergangene Zeit seit der Antwort zählt.

export interface OrderClock {
  readonly nowMs: number;
  readonly highlightMinutes: number;
}

export interface TimeMarks {
  // Vorbestellung für einen späteren Geschäftstag.
  readonly later: boolean;
  // Minuten über der zugesagten Zeit; 0, solange sie nicht überschritten ist.
  readonly overdueMinutes: number;
  // Heute fällige Vorbestellung im Fenster vor der Wunschzeit: Minuten bis dahin, sonst `null` (FA-05-T19).
  readonly soonMinutes: number | null;
}

const MS_PER_MINUTE = 60_000;

export function timeMarksOf(
  order: {
    readonly due_at: string | null;
    readonly is_preorder: boolean;
    readonly business_date: string;
  },
  clock: OrderClock | undefined,
  businessDay: string,
): TimeMarks {
  // ISO-Daten lassen sich als Zeichenkette vergleichen.
  const later = order.is_preorder && order.business_date > businessDay;
  if (order.due_at === null || clock === undefined) {
    return { later, overdueMinutes: 0, soonMinutes: null };
  }
  const left = Date.parse(order.due_at) - clock.nowMs;
  if (left < 0) {
    return { later, overdueMinutes: Math.floor(-left / MS_PER_MINUTE), soonMinutes: null };
  }
  const minutes = Math.ceil(left / MS_PER_MINUTE);
  const soon = order.is_preorder && !later && minutes <= clock.highlightMinutes;
  return { later, overdueMinutes: 0, soonMinutes: soon ? minutes : null };
}

export function dueSoonText(minutes: number): string {
  return minutes > 0 ? `in ${minutes} Min fällig` : 'jetzt fällig';
}

const TICK_MS = 30_000;

// Die Uhr des Servers, weitergezählt seit der letzten Antwort. `active`: Gibt es nichts zu messen, läuft kein Takt.
export function useServerClock(
  serverTime: string | null,
  highlightMinutes: number,
  active: boolean,
  nowMs: () => number = Date.now,
): OrderClock | undefined {
  const [anchor, setAnchor] = useState<{
    readonly serverTime: string | null;
    readonly atMs: number;
  }>(() => ({ serverTime, atMs: nowMs() }));
  if (anchor.serverTime !== serverTime) setAnchor({ serverTime, atMs: nowMs() });
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), TICK_MS);
    return () => clearInterval(timer);
  }, [active]);
  if (serverTime === null) return undefined;
  return { nowMs: Date.parse(serverTime) + (nowMs() - anchor.atMs), highlightMinutes };
}
