import { parseArgs } from 'node:util';
import { AreaCodeSchema } from '@fluvo/schemas';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm tenant:area-code` (Muster ADR 0026). Rein und ohne Datenbank: erst wenn diese Pruefung durch ist,
// verbindet sich das Skript. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt statt ignoriert; ein
// Tippfehler soll nie die Schluessel des falschen Restaurants umstellen.

type SetAreaCodeSwitch = 'tenant' | 'area-code';

// `none` nimmt die Vorwahl zurueck.
const NONE = 'none';

export type ParsedSetAreaCodeArgs =
  | { readonly ok: true; readonly tenantId: string; readonly areaCode: string | null }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  | {
      readonly ok: false;
      readonly error: 'invalid_input';
      // Welche Schalter ungueltig sind, nie ihre Werte.
      readonly fields: readonly SetAreaCodeSwitch[];
    };

export const SET_AREA_CODE_USAGE = [
  'Aufruf: pnpm tenant:area-code --tenant <Tenant-ID> --area-code <Vorwahl ohne 0 | none>',
  '  --area-code  Ortsvorwahl des Restaurants ohne führende Null, etwa 30 für 030; none nimmt sie zurück',
].join('\n');

const TenantIdSchema = z.uuid();
const AreaCodeArgSchema = z.union([z.literal(NONE).transform(() => null), AreaCodeSchema]);

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { tenant: { type: 'string' }, 'area-code': { type: 'string' } },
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

export function parseSetAreaCodeArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedSetAreaCodeArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { tenant } = read.values;
  const areaCode = read.values['area-code'];
  if (tenant === undefined || areaCode === undefined) return { ok: false, error: 'usage' };

  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  const tenantId = TenantIdSchema.safeParse(tenant);
  const checkedAreaCode = AreaCodeArgSchema.safeParse(areaCode);
  if (!tenantId.success || !checkedAreaCode.success) {
    const fields: SetAreaCodeSwitch[] = [];
    if (!tenantId.success) fields.push('tenant');
    if (!checkedAreaCode.success) fields.push('area-code');
    return { ok: false, error: 'invalid_input', fields };
  }
  return { ok: true, tenantId: tenantId.data, areaCode: checkedAreaCode.data };
}
