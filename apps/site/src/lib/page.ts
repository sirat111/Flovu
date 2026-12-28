import type { SiteHost } from '@fluvo/schemas/site';
import type { Auftritt, AuftrittRegistry } from './auftritt.js';
import { siteHostFromHeader } from './host.js';
import type { MenuFetchResult, MenuUnavailableReason } from './menu-client.js';
import { toMenuView, type MenuView } from './menu-view.js';

// Aus der rohen `Host`-Kopfzeile wird die Seite eines Auftritts oder die neutrale Fehlseite (ADR 0078 Punkte 2 und 6).
// Unbekannte, ungültige und von der API nicht gekannte Adressen bekommen dieselbe Antwort 404, ohne Auskunft, ob es
// das Restaurant gibt. Eine gestörte API wird 502, eine abgelaufene Zeitgrenze 504. Eine Adresse, die kein Auftritt
// nennt, erreicht die API gar nicht. Geloggt wird nur der Grund einer Störung, nie der Rechnername.

export type NeutralStatus = 404 | 502 | 504;
export type SiteLogEntry = {
  readonly event: 'menu_unavailable';
  readonly reason: MenuUnavailableReason;
};

export type StartPage<C> =
  | { readonly kind: 'menu'; readonly auftritt: Auftritt<C>; readonly view: MenuView }
  | { readonly kind: 'neutral'; readonly status: NeutralStatus };

export type AuftrittPage<C> =
  | { readonly kind: 'auftritt'; readonly auftritt: Auftritt<C> }
  | { readonly kind: 'neutral'; readonly status: 404 };

export interface StartPageDeps<C> {
  readonly registry: AuftrittRegistry<C>;
  readonly fetchMenu: (host: SiteHost) => Promise<MenuFetchResult>;
  readonly log: (entry: SiteLogEntry) => void;
}

const NOT_FOUND = { kind: 'neutral', status: 404 } as const;

function findAuftritt<C>(
  hostHeader: string | null | undefined,
  registry: AuftrittRegistry<C>,
): { readonly host: SiteHost; readonly auftritt: Auftritt<C> } | null {
  const host = siteHostFromHeader(hostHeader);
  if (host === null) return null;
  const auftritt = registry.select(host);
  return auftritt === null ? null : { host, auftritt };
}

export async function resolveStartPage<C>(
  hostHeader: string | null | undefined,
  deps: StartPageDeps<C>,
): Promise<StartPage<C>> {
  const found = findAuftritt(hostHeader, deps.registry);
  if (found === null) return NOT_FOUND;
  const result = await deps.fetchMenu(found.host);
  if (result.kind === 'not_found') return NOT_FOUND;
  if (result.kind === 'unavailable') {
    deps.log({ event: 'menu_unavailable', reason: result.reason });
    return { kind: 'neutral', status: result.reason === 'timeout' ? 504 : 502 };
  }
  return { kind: 'menu', auftritt: found.auftritt, view: toMenuView(result.menu) };
}

// Impressum und Datenschutz brauchen keine Karte; sie erscheinen nur unter der Adresse eines Auftritts.
export function resolveAuftrittPage<C>(
  hostHeader: string | null | undefined,
  registry: AuftrittRegistry<C>,
): AuftrittPage<C> {
  const found = findAuftritt(hostHeader, registry);
  return found === null ? NOT_FOUND : { kind: 'auftritt', auftritt: found.auftritt };
}
