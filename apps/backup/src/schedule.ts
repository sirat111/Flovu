// Zeitplan als festes Raster: 1970-01-01T00:00Z + Uhrzeit + k · Abstand (k ganzzahlig). Ein Lauf ist
// fällig, sobald der erste Rasterpunkt nach dem letzten Erfolg erreicht ist. Nach einem langen
// Stillstand ist das genau ein Nachhol-Lauf: danach liegt der letzte Erfolg hinter allen versäumten
// Punkten (ADR 0062 D5).

export type ScheduleSettings = { intervalSeconds: number; anchorSecondsOfDay: number };

export function firstSlotAfter(t: Date, s: ScheduleSettings): Date {
  const intervalMs = s.intervalSeconds * 1000;
  const anchorMs = s.anchorSecondsOfDay * 1000;
  const steps = Math.floor((t.getTime() - anchorMs) / intervalMs) + 1;
  return new Date(anchorMs + steps * intervalMs);
}

/** Nächster geplanter Lauf; ohne bisherigen Erfolg `undefined` — dann sofort. */
export function nextRunAt(lastSuccess: Date | undefined, s: ScheduleSettings): Date | undefined {
  return lastSuccess === undefined ? undefined : firstSlotAfter(lastSuccess, s);
}

export function isDue(lastSuccess: Date | undefined, now: Date, s: ScheduleSettings): boolean {
  const next = nextRunAt(lastSuccess, s);
  return next === undefined || next.getTime() <= now.getTime();
}
