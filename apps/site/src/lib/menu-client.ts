import { PublicMenuSchema, type PublicMenu, type SiteHost } from '@fluvo/schemas/site';

// Holt die Karte vom öffentlichen Leseweg der API (ADR 0078 Punkte 2 und 5): `GET /api/public/menu?host=<Name>`. Der
// Name geht ausdrücklich als Parameter mit, weil der Aufruf an die API ihren eigenen Namen trägt. Der Antwort wird erst
// nach `PublicMenuSchema` geglaubt. Jede Störung wird ein fester Befund ohne Teile der Antwort, damit nichts aus einer
// fehlerhaften Antwort auf eine Seite oder ins Log gelangt.
//
// Nichts wird zwischengespeichert: Eine Preisänderung ist nach dem Neuladen sichtbar. Weiterleitungen werden nicht
// verfolgt; die API leitet nie weiter, und eine Weiterleitung führte die Anfrage an einen anderen Server.

export type MenuUnavailableReason =
  'upstream_status' | 'network' | 'timeout' | 'invalid_body' | 'invalid_menu';

export type MenuFetchResult =
  | { readonly kind: 'menu'; readonly menu: PublicMenu }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'unavailable'; readonly reason: MenuUnavailableReason };

export interface MenuClientDeps {
  readonly fetch: typeof fetch;
  // Nur der Ursprung zählt (Schema, Name, Port); die Einstellungen prüfen ihn beim Start.
  readonly apiBaseUrl: URL;
  readonly timeoutMs: number;
  // Zum Ersetzen im Test; sonst `AbortSignal.timeout`.
  readonly createTimeoutSignal?: (ms: number) => AbortSignal;
}

const PUBLIC_MENU_PATH = '/api/public/menu';
// Weit über jeder echten Karte; begrenzt nur, wie viel eine gestörte Gegenstelle in den Speicher schieben kann.
export const MAX_MENU_BODY_BYTES = 2_000_000;

const unavailable = (reason: MenuUnavailableReason): MenuFetchResult => ({
  kind: 'unavailable',
  reason,
});

function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'TimeoutError';
}

// Liest den Inhalt höchstens bis zur Grenze; darüber wird der Rest verworfen, statt ihn ganz zu laden.
async function readLimited(response: Response): Promise<string | null> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_MENU_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  // Ungültiges UTF-8 wird zum Ersatzzeichen; was dann nicht zum Schema passt, fällt dort durch.
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

function parseJson(text: string): { readonly ok: true; readonly value: unknown } | null {
  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch {
    // Kaputtes JSON ist ein erwartbarer Befund, kein Absturz; der Inhalt bleibt draußen.
    return null;
  }
}

export async function fetchPublicMenu(
  host: SiteHost,
  deps: MenuClientDeps,
): Promise<MenuFetchResult> {
  const url = new URL(PUBLIC_MENU_PATH, deps.apiBaseUrl.origin);
  url.searchParams.set('host', host);
  const signal = (deps.createTimeoutSignal ?? AbortSignal.timeout)(deps.timeoutMs);

  let text: string | null;
  try {
    const response = await deps.fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      signal,
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return { kind: 'not_found' };
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      return unavailable('upstream_status');
    }
    text = await readLimited(response);
  } catch (error) {
    // Ein Abbruch durch die Zeitgrenze kann auch erst beim Lesen des Inhalts kommen.
    return unavailable(isTimeout(error) || isTimeout(signal.reason) ? 'timeout' : 'network');
  }

  if (text === null) return unavailable('invalid_body');
  const body = parseJson(text);
  if (body === null) return unavailable('invalid_body');
  const menu = PublicMenuSchema.safeParse(body.value);
  if (!menu.success) return unavailable('invalid_menu');
  return { kind: 'menu', menu: menu.data };
}
