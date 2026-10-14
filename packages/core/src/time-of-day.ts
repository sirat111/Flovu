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
