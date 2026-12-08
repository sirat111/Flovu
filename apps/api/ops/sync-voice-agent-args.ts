import { parseArgs } from 'node:util';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm voice:sync-agent` (Muster `voice:register-agent`). Rein und ohne Datenbank. Unbekannte Schalter,
// doppelte Angaben und Reste werden abgelehnt statt ignoriert.

export type ParsedSyncVoiceAgentArgs =
  | { readonly ok: true; readonly tenantId: string; readonly create: boolean }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  | {
      readonly ok: false;
      readonly error: 'invalid_input';
      // Welche Schalter ungueltig sind, nie ihre Werte.
      readonly fields: readonly 'tenant'[];
    };

export const SYNC_VOICE_AGENT_USAGE = [
  'Aufruf: pnpm voice:sync-agent --tenant <Tenant-ID> [--create]',
  '  gleicht die Einrichtung der Telefon-KI dieses Restaurants mit Retell ab (nur als Entwurf, nichts wird veröffentlicht)',
  '  --create  legt Ablauf und Bestell-Agenten bei Retell erst an und trägt ihn beim Restaurant ein',
].join('\n');

const TenantIdSchema = z.uuid();

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { tenant: { type: 'string' }, create: { type: 'boolean' } },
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

export function parseSyncVoiceAgentArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedSyncVoiceAgentArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { tenant, create } = read.values;
  if (tenant === undefined) return { ok: false, error: 'usage' };

  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  const tenantId = TenantIdSchema.safeParse(tenant);
  if (!tenantId.success) return { ok: false, error: 'invalid_input', fields: ['tenant'] };
  return { ok: true, tenantId: tenantId.data, create: create === true };
}
