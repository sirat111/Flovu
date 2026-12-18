import { parseArgs } from 'node:util';
import { CreateTenantInputSchema } from '@fluvo/schemas';
import type { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm tenant:create` (ADR 0026 Teilentscheidung 6-A). Rein und ohne Datenbank: erst wenn
// diese Pruefung durch ist, verbindet sich das Skript. Unbekannte Schalter, doppelte Angaben und Reste
// werden abgelehnt statt ignoriert; ein Tippfehler soll nie still ein halbes Restaurant anlegen. Die zweite Nummer zum
// Durchstellen (Nachtrag ADR 0013) ist kein Schalter: Sie kann ein privates Handy sein und stuende sonst im
// Shell-Verlauf und in der Prozessliste. Sie kommt als Zeile von stdin (`run-create-tenant.ts`).

// Was die Schalter beschreiben: alles zum Anlegen ausser der zweiten Nummer.
const SwitchInputSchema = CreateTenantInputSchema.omit({ transfer_phone: true });
export type CreateTenantSwitchInput = z.output<typeof SwitchInputSchema>;

export type ParsedCreateTenantArgs =
  | { readonly ok: true; readonly input: CreateTenantSwitchInput; readonly invite: boolean }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  | {
      readonly ok: false;
      readonly error: 'invalid_input';
      // Welche Schalter ungueltig sind, nie ihre Werte.
      readonly fields: readonly CreateTenantSwitch[];
    };

type CreateTenantSwitch = 'name' | 'timezone' | 'cutoff' | 'test';

const SWITCH_OF_FIELD: Readonly<Record<keyof CreateTenantSwitchInput, CreateTenantSwitch>> = {
  name: 'name',
  timezone: 'timezone',
  business_day_cutoff: 'cutoff',
  is_test: 'test',
};

export const CREATE_TENANT_USAGE =
  'Aufruf: pnpm tenant:create --name "<Name>" --timezone <IANA-Zone, z. B. Europe/Berlin> --cutoff <HH:MM> [--invite] [--test]\n' +
  '  Die zweite Nummer zum Durchstellen (Pflicht) als eine Zeile auf stdin, nie als Schalter; am Terminal fragt der Befehl.\n' +
  '  --invite  stellt die erste Inhaber-Einladung aus\n' +
  '  --test    legt ein Test-Restaurant an (Testmarke; seine Bestellungen zaehlen als Test)';

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        name: { type: 'string' },
        timezone: { type: 'string' },
        cutoff: { type: 'string' },
        invite: { type: 'boolean' },
        test: { type: 'boolean' },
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

export function parseCreateTenantArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedCreateTenantArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { name, timezone, cutoff, invite, test } = read.values;
  if (name === undefined || timezone === undefined || cutoff === undefined) {
    return { ok: false, error: 'usage' };
  }

  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  const parsed = SwitchInputSchema.safeParse({
    name,
    timezone,
    business_day_cutoff: cutoff,
    // Ohne `--test` bleibt die Marke weg: ein echtes Restaurant wie bisher.
    ...(test === true ? { is_test: true } : {}),
  });
  if (!parsed.success) {
    const fields = new Set<CreateTenantSwitch>();
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (
        key === 'name' ||
        key === 'timezone' ||
        key === 'business_day_cutoff' ||
        key === 'is_test'
      ) {
        fields.add(SWITCH_OF_FIELD[key]);
      }
    }
    return {
      ok: false,
      error: 'invalid_input',
      fields: (['name', 'timezone', 'cutoff', 'test'] as const).filter((f) => fields.has(f)),
    };
  }
  return { ok: true, input: parsed.data, invite: invite === true };
}
