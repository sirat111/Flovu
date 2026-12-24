import { parseArgs } from 'node:util';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm onboard`. Rein, ohne Datenbank und ohne Dateisystem: erst wenn diese Pruefung durch ist,
// liest das Skript den Kunden-Ordner. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt statt
// ignoriert; ein Tippfehler soll nie still ein Restaurant anlegen.

// Woher der Kunden-Ordner kommt: von der Platte, oder bei `--stdin` als Zeile von `pnpm onboard:pack`, damit auf dem
// Server nie eine Datei liegt (ADR 0057).
export type OnboardSource = { readonly dir: string } | { readonly stdin: true };

export type ParsedOnboardArgs =
  | (OnboardSource & {
      readonly ok: true;
      // false: Es wird nichts angelegt und nichts importiert. Ohne `invite` ist das der Probelauf.
      readonly apply: boolean;
      readonly invite: boolean;
      // Gesetzt: kein neues Restaurant, die Karte geht in dieses schon angelegte.
      readonly tenantId?: string;
      // Gesetzt: nur ein neuer Link für den schon vorhandenen Inhaber dieses Restaurants (ADR 0026).
      readonly ownerReset?: true;
    })
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  // Welcher Schalter ungueltig ist, nie sein Wert.
  | { readonly ok: false; readonly error: 'invalid_input'; readonly fields: readonly ['tenant'] };

// `--silent`: Sonst schreibt pnpm die ganze Befehlszeile samt Ordnerpfad auf den Bildschirm, und der Pfad kann den
// Namen des Kunden tragen.
export const ONBOARD_COMMAND = 'pnpm --silent onboard';

export const ONBOARD_USAGE = [
  `Aufruf: ${ONBOARD_COMMAND} (--dir <Kunden-Ordner> | --stdin) [--apply] [--invite] [--tenant <Tenant-ID>]`,
  `   oder: ${ONBOARD_COMMAND} (--dir <Kunden-Ordner> | --stdin) --tenant <Tenant-ID> --owner-reset`,
  '  (ohne --apply und ohne --invite: Probelauf, prüft nur die Dateien, schreibt nichts)',
  '  --stdin        liest den Ordner statt von der Platte als eine Zeile von stdin, erzeugt mit',
  '                 pnpm --silent onboard:pack --dir <Kunden-Ordner> und per Pipe übergeben',
  '  --apply        legt das Restaurant an und importiert die Karte; setzt Adresse und Telefon,',
  '                 soweit restaurant.csv sie nennt (leere Angaben leeren nichts)',
  '  --invite       stellt die Einladung für den Inhaber aus: mit --apply nach dem Import,',
  '                 ohne --apply nur zusammen mit --tenant für ein schon eingerichtetes Restaurant',
  '                 (seine Karte muss gefüllt sein)',
  '  --tenant <id>  legt kein Restaurant an, sondern arbeitet mit diesem schon angelegten;',
  '                 restaurant.csv muss zu ihm passen (Name, Zeitzone)',
  '  --owner-reset  stellt dem schon vorhandenen Inhaber einen neuen Link aus (Code vergessen,',
  '                 Gerät verloren, erster Link nie angekommen); nur mit --tenant, nie mit',
  '                 --apply oder --invite; ändert sonst nichts am Restaurant',
  `  Im Betreiber-Container gibt es kein pnpm: statt ${ONBOARD_COMMAND} dort`,
  '  node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/onboard.ts mit denselben Schaltern',
  '  (vollständiger Aufruf mit ssh und docker compose siehe docs/entwicklung.md)',
].join('\n');

const TenantIdSchema = z.uuid();

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        dir: { type: 'string' },
        stdin: { type: 'boolean' },
        tenant: { type: 'string' },
        apply: { type: 'boolean' },
        invite: { type: 'boolean' },
        'owner-reset': { type: 'boolean' },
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
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedOnboardArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { dir, stdin, tenant, apply, invite } = read.values;
  const ownerReset = read.values['owner-reset'] === true ? true : undefined;
  // Genau eine Quelle: Mit beiden bliebe offen, welcher Ordner gemeint ist.
  if (stdin === true ? dir !== undefined : dir === undefined || dir === '') {
    return { ok: false, error: 'usage' };
  }
  const source: OnboardSource = dir === undefined ? { stdin: true } : { dir };
  // Eine Einladung gibt es im selben Lauf wie der Import, oder nachträglich für ein schon angelegtes Restaurant.
  if (invite === true && apply !== true && tenant === undefined) {
    return { ok: false, error: 'usage' };
  }

  // Ein neuer Link für den Inhaber steht für sich: genau ein genanntes Restaurant, kein Anlegen, kein Import.
  if (ownerReset === true && (tenant === undefined || apply === true || invite === true)) {
    return { ok: false, error: 'usage' };
  }

  // Auch der Probelauf, der keine Datenbank beruehrt: So gilt fuer den Befehl eine einzige Regel.
  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  if (tenant === undefined)
    return { ok: true, ...source, apply: apply === true, invite: invite === true };
  const tenantId = TenantIdSchema.safeParse(tenant);
  if (!tenantId.success) return { ok: false, error: 'invalid_input', fields: ['tenant'] };
  return {
    ok: true,
    ...source,
    apply: apply === true,
    invite: invite === true,
    ...(ownerReset === undefined ? {} : { ownerReset }),
    tenantId: tenantId.data,
  };
}
