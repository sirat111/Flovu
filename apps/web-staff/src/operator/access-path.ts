import { STAFF_ACCESS_PAGE_PATHS } from '@fluvo/schemas';

// Seiten rund um den Betreiber-Zugriff (ADR 0075) unter `/zugriff/`. Scheitert das Einlösen des Tickets, leitet der
// Server auf eine der drei ersten um; ihre Pfade teilt er mit der App. Die beiden letzten setzt die App selbst, wenn
// der Zugriff endet, damit ein Neuladen dieselbe Seite zeigt statt der Einrichtung eines Restaurant-Geräts. Keine
// dieser Seiten fragt eine Sitzung ab. Ein unbekannter Pfad unter `/zugriff` gilt als Abweisung, damit nie eine leere
// Seite erscheint.

export type AccessPage = 'rejected' | 'too_many' | 'disruption' | 'ended' | 'expired';

const ACCESS_ROOT = '/zugriff';

const ACCESS_PATH: Readonly<Record<AccessPage, string>> = {
  rejected: STAFF_ACCESS_PAGE_PATHS.rejected,
  too_many: STAFF_ACCESS_PAGE_PATHS.throttled,
  disruption: STAFF_ACCESS_PAGE_PATHS.failed,
  ended: `${ACCESS_ROOT}/beendet`,
  expired: `${ACCESS_ROOT}/abgelaufen`,
};

const PAGES: readonly AccessPage[] = ['rejected', 'too_many', 'disruption', 'ended', 'expired'];

export function accessPageOf(pathname: string): AccessPage | null {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (path !== ACCESS_ROOT && !path.startsWith(`${ACCESS_ROOT}/`)) return null;
  return PAGES.find((page) => ACCESS_PATH[page] === path) ?? 'rejected';
}

export function pathForAccessPage(page: AccessPage): string {
  return ACCESS_PATH[page];
}
