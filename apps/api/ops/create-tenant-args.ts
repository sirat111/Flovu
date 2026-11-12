import { parseArgs } from 'node:util';
import { CreateTenantInputSchema, type CreateTenantInput } from '@fluvo/schemas';

// Argumente von `pnpm tenant:create` (ADR 0026 Teilentscheidung 6-A). Rein und ohne Datenbank: erst wenn
// diese Pruefung durch ist, verbindet sich das Skript. Unbekannte Schalter, doppelte Angaben und Reste
// werden abgelehnt statt ignoriert; ein Tippfehler soll nie still ein halbes Restaurant anlegen.

export type ParsedCreateTenantArgs =
  | { readonly ok: true; readonly input: CreateTenantInput; readonly invite: boolean }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' }
  | {
      readonly ok: false;
      readonly error: 'invalid_input';
      // Welche Schalter ungueltig sind, nie ihre Werte.
      readonly fields: readonly CreateTenantSwitch[];
    };

type CreateTenantSwitch = 'name' | 'timezone' | 'cutoff';

// Das Skript arbeitet nur gegen eine Datenbank auf diesem Rechner (lokal oder per SSH-Tunnel), nie
// unmittelbar gegen einen entfernten Server.
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1'];

const SWITCH_OF_FIELD: Readonly<Record<keyof CreateTenantInput, CreateTenantSwitch>> = {
  name: 'name',
  timezone: 'timezone',
  business_day_cutoff: 'cutoff',
};

export const CREATE_TENANT_USAGE =
  'Aufruf: pnpm tenant:create --name "<Name>" --timezone <IANA-Zone, z. B. Europe/Berlin> --cutoff <HH:MM> [--invite]';

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        name: { type: 'string' },
        timezone: { type: 'string' },
        cutoff: { type: 'string' },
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

export function parseCreateTenantArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined },
): ParsedCreateTenantArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { name, timezone, cutoff, invite } = read.values;
  if (name === undefined || timezone === undefined || cutoff === undefined) {
    return { ok: false, error: 'usage' };
  }

  if (!LOCAL_HOSTS.includes(env.PGHOST ?? '')) return { ok: false, error: 'remote_host' };

  const parsed = CreateTenantInputSchema.safeParse({
    name,
    timezone,
    business_day_cutoff: cutoff,
  });
  if (!parsed.success) {
    const fields = new Set<CreateTenantSwitch>();
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (key === 'name' || key === 'timezone' || key === 'business_day_cutoff') {
        fields.add(SWITCH_OF_FIELD[key]);
      }
    }
    return {
      ok: false,
      error: 'invalid_input',
      fields: (['name', 'timezone', 'cutoff'] as const).filter((f) => fields.has(f)),
    };
  }
  return { ok: true, input: parsed.data, invite: invite === true };
}
