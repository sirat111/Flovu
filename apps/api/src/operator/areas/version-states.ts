import type { PriceListStatus } from '@fluvo/schemas';

// Zustand jeder Fassung an einem Tag, gemeinsam für Preisliste und Vertrag: Beide sind nur angefügte Fassungen mit
// „gültig ab“, und an einem Tag gilt immer die späteste bis zu diesem Tag. Tage sind `YYYY-MM-DD`; als Text verglichen
// ergeben sie die Reihenfolge der Tage.
//
// `versions` steht in Listen-Reihenfolge: spätestes Datum zuerst, bei gleichem Datum die zuletzt angelegte. Die erste
// Fassung eines Datums ist deshalb die gültige dieses Datums, jede weitere ist durch sie berichtigt.
export function mapVersionStates<T, R>(
  versions: readonly T[],
  validFromOf: (version: T) => string,
  today: string,
  withState: (version: T, state: PriceListStatus) => R,
): R[] {
  const current = versions.find((version) => validFromOf(version) <= today);
  return versions.map((version, index) => {
    const day = validFromOf(version);
    const previous = versions[index - 1];
    if (previous !== undefined && validFromOf(previous) === day) {
      return withState(version, 'superseded');
    }
    if (version === current) return withState(version, 'current');
    return withState(version, day > today ? 'upcoming' : 'past');
  });
}
