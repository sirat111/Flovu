import { businessDateFor } from '@fluvo/core/business-date';
import type { PriceListStatus, PriceListVersion, StoredPriceListVersion } from '@fluvo/schemas';

// Reine Regeln der Preisliste. Tage sind `YYYY-MM-DD`; als Text verglichen ergeben sie die Reihenfolge der Tage.

// Der Kalendertag in Deutschland: ein Geschäftstag, der um Mitternacht beginnt.
export function berlinDate(now: Date): string {
  return businessDateFor(now, 'Europe/Berlin', '00:00');
}

// Zustand jeder Fassung am Tag `today`. `versions` steht in der Reihenfolge von `listPriceListVersions`: spätestes Datum
// zuerst, bei gleichem Datum die zuletzt angelegte. Die erste Fassung eines Datums ist deshalb die gültige dieses
// Datums, jede weitere ist durch sie berichtigt; und die erste bis heute ist die, die auch `findPriceListVersionOn`
// findet.
export function withPriceListStatus(
  versions: readonly StoredPriceListVersion[],
  today: string,
): PriceListVersion[] {
  const current = versions.find((version) => version.valid_from <= today);
  const statusOf = (version: StoredPriceListVersion, index: number): PriceListStatus => {
    if (versions[index - 1]?.valid_from === version.valid_from) return 'superseded';
    if (version === current) return 'current';
    return version.valid_from > today ? 'upcoming' : 'past';
  };
  return versions.map((version, index) => ({ ...version, status: statusOf(version, index) }));
}
