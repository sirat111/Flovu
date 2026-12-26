import type { ContractVersion } from '@fluvo/schemas/operator-contract';

// Reine Regeln über die Fassungen, die der Server samt ihrem Zustand am heutigen Tag liefert. Tage sind `YYYY-MM-DD`;
// als Text verglichen ergeben sie die Reihenfolge der Tage.

export function currentOf(versions: readonly ContractVersion[]): ContractVersion | null {
  return versions.find((version) => version.state === 'current') ?? null;
}

// Die nächste Fassung, die noch kommt. Eine künftige ist nie ersetzt: Die ersetzte trüge den Zustand `superseded`.
export function nextUpcoming(versions: readonly ContractVersion[]): ContractVersion | null {
  return versions.reduce<ContractVersion | null>(
    (next, version) =>
      version.state === 'upcoming' &&
      (next === null || version.terms.valid_from < next.terms.valid_from)
        ? version
        : next,
    null,
  );
}

// Auf der Zeitachse zählen nur nicht ersetzte Fassungen; je Tag gibt es davon höchstens eine.
function onTimeLine(versions: readonly ContractVersion[]): ContractVersion[] {
  return versions.filter((version) => version.state !== 'superseded');
}

// Die Fassung, die an einem Tag gilt: die zuletzt begonnene bis einschließlich dieses Tages.
export function versionOn(
  versions: readonly ContractVersion[],
  day: string,
): ContractVersion | null {
  return onTimeLine(versions).reduce<ContractVersion | null>(
    (found, version) =>
      version.terms.valid_from <= day &&
      (found === null || version.terms.valid_from > found.terms.valid_from)
        ? version
        : found,
    null,
  );
}

// Die erste Fassung auf der Zeitachse.
export function firstVersion(versions: readonly ContractVersion[]): ContractVersion | null {
  return onTimeLine(versions).reduce<ContractVersion | null>(
    (found, version) =>
      found === null || version.terms.valid_from < found.terms.valid_from ? version : found,
    null,
  );
}

// Die nächste Fassung, die nach einem Tag beginnt.
export function nextAfter(
  versions: readonly ContractVersion[],
  day: string,
): ContractVersion | null {
  return onTimeLine(versions).reduce<ContractVersion | null>(
    (found, version) =>
      version.terms.valid_from > day &&
      (found === null || version.terms.valid_from < found.terms.valid_from)
        ? version
        : found,
    null,
  );
}

// Was nach einem Tag beginnt und nicht gekündigt ist, frühester zuerst: Eine Kündigung zu diesem Tag muss es mit
// kündigen, sonst gälte der Vertrag von selbst wieder.
export function livingAfter(versions: readonly ContractVersion[], day: string): ContractVersion[] {
  return onTimeLine(versions)
    .filter(({ terms }) => terms.valid_from > day && terms.status !== 'cancelled')
    .sort((a, b) => (a.terms.valid_from < b.terms.valid_from ? -1 : 1));
}

// Erster Tag der zusammenhängenden Kündigung, die heute gilt; sonst `null`. Auf der Zeitachse zählen nur nicht
// ersetzte Fassungen, und je Tag gibt es davon höchstens eine.
export function cancelledSince(versions: readonly ContractVersion[]): string | null {
  const current = currentOf(versions);
  if (current === null || current.terms.status !== 'cancelled') return null;
  const before = versions
    .filter(
      (version) =>
        version.state !== 'superseded' && version.terms.valid_from <= current.terms.valid_from,
    )
    .sort((a, b) => (a.terms.valid_from < b.terms.valid_from ? 1 : -1));
  let since = current.terms.valid_from;
  for (const version of before) {
    if (version.terms.status !== 'cancelled') break;
    since = version.terms.valid_from;
  }
  return since;
}
