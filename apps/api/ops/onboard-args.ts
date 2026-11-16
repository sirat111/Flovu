import { parseArgs } from 'node:util';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm onboard`. Rein, ohne Datenbank und ohne Dateisystem: erst wenn diese Pruefung durch ist,
// liest das Skript den Kunden-Ordner. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt statt
// ignoriert; ein Tippfehler soll nie still ein Restaurant anlegen.

export type ParsedOnboardArgs =
  | {
      readonly ok: true;
      readonly dir: string;
      // false: Es wird nichts angelegt und nichts importiert. Ohne `invite` ist das der Probelauf.
      readonly apply: boolean;
      readonly invite: boolean;
      // Gesetzt: kein neues Restaurant, die Karte geht in dieses schon angelegte.
      readonly tenantId?: string;
    }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  // Welcher Schalter ungueltig ist, nie sein Wert.
  | { readonly ok: false; readonly error: 'invalid_input'; readonly fields: readonly ['tenant'] };

// `--silent`: Sonst schreibt pnpm die ganze Befehlszeile samt Ordnerpfad auf den Bildschirm, und der Pfad kann den
// Namen des Kunden tragen.
export const ONBOARD_COMMAND = 'pnpm --silent onboard';

export const ONBOARD_USAGE = [
  `Aufruf: ${ONBOARD_COMMAND} --dir <Kunden-Ordner> [--apply] [--invite] [--tenant <Tenant-ID>]`,
  '  (ohne --apply und ohne --invite: Probelauf, prüft nur die Dateien, schreibt nichts)',
  '  --apply        legt das Restaurant an und importiert die Karte; setzt Adresse und Telefon,',
  '                 soweit restaurant.csv sie nennt (leere Angaben leeren nichts)',
  '  --invite       stellt die Einladung für den Inhaber aus: mit --apply nach dem Import,',
  '                 ohne --apply nur zusammen mit --tenant für ein schon eingerichtetes Restaurant',
  '                 (seine Karte muss gefüllt sein)',
  '  --tenant <id>  legt kein Restaurant an, sondern arbeitet mit diesem schon angelegten;',
  '                 restaurant.csv muss zu ihm passen (Name, Zeitzone)',
].join('\n');

const TenantIdSchema = z.uuid();

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        dir: { type: 'string' },
        tenant: { type: 'string' },
        apply: { type: 'boolean' },
        invite: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
      tokens: true,
    });
  } catch (error) {
    // parseArgs meldet unbekannte Schalter und Reste als Fehler mit dem Argument im Text; der Text bleibt
    // deshalb hier, nach aussen geht nur „Aufruf falsch".
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

export function parseOnboardArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLUVO_OPS_CONTEXT?: string | undefined },
): ParsedOnboardArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { dir, tenant, apply, invite } = read.values;
  if (dir === undefined || dir === '') return { ok: false, error: 'usage' };
  // Eine Einladung gibt es im selben Lauf wie der Import, oder nachträglich für ein schon angelegtes Restaurant.
  if (invite === true && apply !== true && tenant === undefined) {
    return { ok: false, error: 'usage' };
  }

  // Auch der Probelauf, der keine Datenbank beruehrt: So gilt fuer den Befehl eine einzige Regel.
  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  if (tenant === undefined)
    return { ok: true, dir, apply: apply === true, invite: invite === true };
  const tenantId = TenantIdSchema.safeParse(tenant);
  if (!tenantId.success) return { ok: false, error: 'invalid_input', fields: ['tenant'] };
  return {
    ok: true,
    dir,
    apply: apply === true,
    invite: invite === true,
    tenantId: tenantId.data,
  };
}
