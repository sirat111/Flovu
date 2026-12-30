import type { Place, ZoneProblem } from '@fluvo/schemas';
import { either, fitting } from './format.js';

// Nach dem Ortsteil fragen, fuer Adresse und Angebot gleich. Gleiche Ortsteilnamen unterscheidet erst die PLZ. Nannte der
// Gast schon einen, den die PLZ nicht kennt, sagt der Satz das: Sonst klaenge es, als haette niemand zugehoert.
export function speakDistrictChoice({
  candidates,
  reason,
}: {
  readonly candidates: readonly Place[];
  readonly reason?: Extract<ZoneProblem, 'district_unknown'> | undefined;
}): string {
  const names = candidates.map((c) => c.city_district);
  const choices =
    new Set(names).size === names.length
      ? names
      : candidates.map((c) => `${c.city_district} mit Postleitzahl ${c.postal_code}`);
  const lead = reason === undefined ? '' : 'Den Ortsteil kenne ich so nicht. ';
  return fitting(
    `${lead}Welcher Ortsteil ist es: ${either(choices)}?`,
    `${lead}Welcher Ortsteil ist es genau?`,
  );
}
