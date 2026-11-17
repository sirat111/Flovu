import { parseArgs } from 'node:util';
import { RegisterPrinterInputSchema } from '@fluvo/schemas';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm printer:register` (Muster ADR 0026). Rein und ohne Datenbank: erst wenn diese Pruefung durch
// ist, verbindet sich das Skript. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt statt ignoriert;
// ein Tippfehler soll nie einen Drucker beim falschen Restaurant anlegen.

type RegisterPrinterSwitch = 'tenant' | 'label';

export type ParsedRegisterPrinterArgs =
  | { readonly ok: true; readonly tenantId: string; readonly label?: string }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  | {
      readonly ok: false;
      readonly error: 'invalid_input';
      // Welche Schalter ungueltig sind, nie ihre Werte.
      readonly fields: readonly RegisterPrinterSwitch[];
    };

export const REGISTER_PRINTER_USAGE = [
  'Aufruf: pnpm printer:register --tenant <Tenant-ID> [--label <Etikett>]',
  '  --label  Etikett zur Wiedererkennung am Tresen (1 bis 100 Zeichen, ohne Personenbezug)',
].join('\n');

const TenantIdSchema = z.uuid();
// Dieselbe Regel wie im Kern, damit ein zu langes Etikett schon hier mit Namen des Schalters scheitert.
const LabelSchema = RegisterPrinterInputSchema.shape.label;

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { tenant: { type: 'string' }, label: { type: 'string' } },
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

export function parseRegisterPrinterArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedRegisterPrinterArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { tenant, label } = read.values;
  if (tenant === undefined) return { ok: false, error: 'usage' };

  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  const tenantId = TenantIdSchema.safeParse(tenant);
  const checkedLabel = LabelSchema.safeParse(label);
  if (!tenantId.success || !checkedLabel.success) {
    const fields: RegisterPrinterSwitch[] = [];
    if (!tenantId.success) fields.push('tenant');
    if (!checkedLabel.success) fields.push('label');
    return { ok: false, error: 'invalid_input', fields };
  }
  return checkedLabel.data === undefined
    ? { ok: true, tenantId: tenantId.data }
    : { ok: true, tenantId: tenantId.data, label: checkedLabel.data };
}
