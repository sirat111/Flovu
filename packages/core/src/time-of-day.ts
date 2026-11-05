import { TIME_OF_DAY_PATTERN } from '@fluvo/schemas';

// Die Formatregel liegt nur in `TIME_OF_DAY_PATTERN` (@fluvo/schemas); sie toleriert `HH:MM:SS[.fff]`
// aus einer PostgreSQL-`time`-Spalte. Sekunden spielen fuer Tagesgrenze und Fenster keine Rolle.
export function minutesOfDay(time: string): number {
  const match = TIME_OF_DAY_PATTERN.exec(time);
  const hours = match?.[1];
  const minutes = match?.[2];
  if (hours === undefined || minutes === undefined) {
    throw new RangeError('time must be HH:MM');
  }
  return Number(hours) * 60 + Number(minutes);
}

// Minute des Tages als `HH:MM`.
export function clockOfMinutes(minutes: number): string {
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  return `${hours}:${String(minutes % 60).padStart(2, '0')}`;
}
