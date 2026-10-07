import { TIME_OF_DAY_PATTERN } from '@fluvo/schemas';

// Uhrzeit als Minuten seit Mitternacht (AP-019 Tagesgrenze, AP-020 Oeffnungsfenster). Die Formatregel
// (`HH:MM`, tolerant `HH:MM:SS[.fff]` aus einer PostgreSQL-`time`-Spalte) ist DIE EINE Konstante
// `TIME_OF_DAY_PATTERN` aus @fluvo/schemas — hier wird nur noch gerechnet, nicht erneut definiert.
// Sekunden spielen fuer Tagesgrenze und Fenster keine Rolle.
export function minutesOfDay(time: string): number {
  const match = TIME_OF_DAY_PATTERN.exec(time);
  const hours = match?.[1];
  const minutes = match?.[2];
  if (hours === undefined || minutes === undefined) {
    throw new RangeError('time must be HH:MM');
  }
  return Number(hours) * 60 + Number(minutes);
}
