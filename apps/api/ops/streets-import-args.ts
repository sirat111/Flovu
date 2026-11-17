import { parseArgs } from 'node:util';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm streets:import` (Muster ADR 0026). Rein, ohne Datenbank und ohne Dateisystem: Erst wenn diese
// Pruefung durch ist, liest das Skript die Datei. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt
// statt ignoriert; ein Tippfehler soll nie still einspielen.

export type ParsedStreetsImportArgs =
  | {
      readonly ok: true;
      // Pfad der Strassen-CSV oder `-` fuer stdin.
      readonly file: string;
      // false: Probelauf, nur die Datei wird geprueft.
      readonly apply: boolean;
      // Gesetzt: Nach dem Einspielen nennt der Befehl die PLZ ohne Lieferzone dieses Restaurants.
      readonly tenantId?: string;
    }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  // Welcher Schalter ungueltig ist, nie sein Wert.
  | { readonly ok: false; readonly error: 'invalid_input'; readonly fields: readonly ['tenant'] };

export const STREETS_IMPORT_USAGE = [
  'Aufruf: pnpm streets:import --file <Straßen-CSV|-> [--apply] [--tenant <Tenant-ID>]',
  '  (ohne --apply: Probelauf, prüft nur die Datei, berührt die Datenbank nicht)',
  '  --file <Datei>  Straßen-CSV aus tools/osm-streets; - liest von stdin',
  '  --apply         spielt die Straßen ein, alles oder nichts; schon vorhandene werden übersprungen',
  '  --tenant <id>   nennt mit --apply die PLZ der Datei, für die dieses Restaurant keine Lieferzone hat',
  '  Mit „pnpm --silent streets:import …“ zeigt pnpm den Dateipfad nicht an.',
].join('\n');

const TenantIdSchema = z.uuid();

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        file: { type: 'string' },
        tenant: { type: 'string' },
        apply: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
      tokens: true,
    });
  } catch (error) {
    // parseArgs nennt das falsche Argument im Text; nach aussen geht nur „Aufruf falsch".
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

export function parseStreetsImportArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedStreetsImportArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { file, tenant, apply } = read.values;
  if (file === undefined || file === '') return { ok: false, error: 'usage' };

  // Auch der Probelauf, der keine Datenbank beruehrt: So gilt fuer alle Betreiber-Befehle eine einzige Regel.
  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  if (tenant === undefined) return { ok: true, file, apply: apply === true };
  const tenantId = TenantIdSchema.safeParse(tenant);
  if (!tenantId.success) return { ok: false, error: 'invalid_input', fields: ['tenant'] };
  return { ok: true, file, apply: apply === true, tenantId: tenantId.data };
}
