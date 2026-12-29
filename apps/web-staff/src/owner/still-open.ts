import { formatClock } from '../orders/format';

// Bis wann laut Öffnungszeiten noch geöffnet ist, zum Zeitpunkt `at`. Die Uhrzeit stammt vom Laden der Seite; steht die
// Seite seither lange offen, kann sie vorbei sein, dann `null`. Beide Zeiten kommen von derselben Uhr des Geräts: Geht
// sie falsch, stimmt der Abstand trotzdem.

const MINUTES_PER_DAY = 24 * 60;
const MS_PER_MINUTE = 60_000;

function minutesOf(clock: string): number {
  const [hours = 0, minutes = 0] = clock.split(':').map(Number);
  return hours * 60 + minutes;
}

export function stillOpenUntil(
  openUntil: string | null,
  loadedAt: Date,
  at: Date,
  timezone: string,
): string | null {
  if (openUntil === null) return null;
  const loaded = minutesOf(formatClock(loadedAt.toISOString(), timezone));
  const left = (minutesOf(openUntil) - loaded + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return at.getTime() - loadedAt.getTime() < left * MS_PER_MINUTE ? openUntil : null;
}
