import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import type { SiteHost } from '@fluvo/schemas/site';
import { fetchPublicMenu, type MenuFetchResult } from '../lib/menu-client.js';
import type { SiteLogEntry } from '../lib/page.js';
import { parseRuntimeSettings } from '../lib/settings.js';

// Laufzeit der Website: Einstellungen einmal beim Laden prüfen, die Karte über das eingebaute `fetch` holen und
// Störungen als feste Zeile ohne Rechnernamen melden. Ungültige Einstellungen brechen ab; die Meldung nennt nur
// Feldnamen.

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const settings = parseRuntimeSettings(process.env);
if (!settings.ok) {
  throw new Error(`Website: Einstellungen ungültig: ${settings.fields.join(', ')}`);
}
const { apiBaseUrl } = settings.settings;

// Länger wartet kein Gast gern auf eine Seite; danach kommt die neutrale Fehlseite mit 504.
const MENU_TIMEOUT_MS = 5_000;

export function fetchMenu(host: SiteHost): Promise<MenuFetchResult> {
  return fetchPublicMenu(host, { fetch, apiBaseUrl, timeoutMs: MENU_TIMEOUT_MS });
}

// Eine JSON-Zeile auf stderr: nur Ereignis und Grund, nie Adresse, Antwort oder Fehlertext.
export function log(entry: SiteLogEntry): void {
  process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'site', ...entry })}\n`);
}
