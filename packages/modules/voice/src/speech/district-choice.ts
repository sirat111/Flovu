import type { Place } from '@fluvo/schemas';
import { either, fitting } from './format.js';

// Nach dem Ortsteil fragen, fuer Adresse und Angebot gleich. Gleiche Ortsteilnamen unterscheidet erst die PLZ.
export function speakDistrictChoice(candidates: readonly Place[]): string {
  const names = candidates.map((c) => c.city_district);
  const choices =
    new Set(names).size === names.length
      ? names
      : candidates.map((c) => `${c.city_district} mit Postleitzahl ${c.postal_code}`);
  return fitting(`Welcher Ortsteil ist es: ${either(choices)}?`, 'Welcher Ortsteil ist es genau?');
}
