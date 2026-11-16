import { parseArgs } from 'node:util';
import { RequeueFailedDispatchInputSchema } from '@fluvo/schemas';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm dispatch:requeue` (ADR 0056 Punkt 8, Muster ADR 0026). Rein und ohne Datenbank:
// erst wenn diese Pruefung durch ist, verbindet sich das Skript. Unbekannte Schalter, doppelte Angaben und
// Reste werden abgelehnt statt ignoriert; ein Tippfehler soll nie die Zustellungen einer anderen
// Bestellung wieder anstossen.

type RequeueDispatchSwitch = 'tenant' | 'order';

export type ParsedRequeueDispatchArgs =
  | { readonly ok: true; readonly tenantId: string; readonly orderId: string }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  | {
      readonly ok: false;
      readonly error: 'invalid_input';
      // Welche Schalter ungueltig sind, nie ihre Werte.
      readonly fields: readonly RequeueDispatchSwitch[];
    };

export const REQUEUE_DISPATCH_USAGE =
  'Aufruf: pnpm dispatch:requeue --tenant <Tenant-ID> --order <Bestell-ID>';

const TenantIdSchema = z.uuid();

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { tenant: { type: 'string' }, order: { type: 'string' } },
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

export function parseRequeueDispatchArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLUVO_OPS_CONTEXT?: string | undefined },
): ParsedRequeueDispatchArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { tenant, order } = read.values;
  if (tenant === undefined || order === undefined) return { ok: false, error: 'usage' };

  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  const tenantId = TenantIdSchema.safeParse(tenant);
  const input = RequeueFailedDispatchInputSchema.safeParse({ order_id: order });
  if (!tenantId.success || !input.success) {
    const fields: RequeueDispatchSwitch[] = [];
    if (!tenantId.success) fields.push('tenant');
    if (!input.success) fields.push('order');
    return { ok: false, error: 'invalid_input', fields };
  }
  return { ok: true, tenantId: tenantId.data, orderId: input.data.order_id };
}
