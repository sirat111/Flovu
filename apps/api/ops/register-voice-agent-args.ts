import { parseArgs } from 'node:util';
import { ProviderAgentIdSchema } from '@fluvo/schemas';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm voice:register-agent` (Muster `printer:register`). Rein und ohne Datenbank: erst wenn diese
// Pruefung durch ist, verbindet sich das Skript. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt statt
// ignoriert; ein Tippfehler soll nie einen Agenten beim falschen Restaurant eintragen.

type RegisterVoiceAgentSwitch = 'tenant' | 'agent';

export type ParsedRegisterVoiceAgentArgs =
  | { readonly ok: true; readonly tenantId: string; readonly agentId: string }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  | {
      readonly ok: false;
      readonly error: 'invalid_input';
      // Welche Schalter ungueltig sind, nie ihre Werte.
      readonly fields: readonly RegisterVoiceAgentSwitch[];
    };

export const REGISTER_VOICE_AGENT_USAGE = [
  'Aufruf: pnpm voice:register-agent --tenant <Tenant-ID> --agent <Agent-ID bei Retell>',
  '  --agent  die Agent-ID aus dem Retell-Dashboard (Buchstaben, Ziffern, _ und -, höchstens 128 Zeichen)',
].join('\n');

const TenantIdSchema = z.uuid();

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { tenant: { type: 'string' }, agent: { type: 'string' } },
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

export function parseRegisterVoiceAgentArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedRegisterVoiceAgentArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { tenant, agent } = read.values;
  if (tenant === undefined || agent === undefined) return { ok: false, error: 'usage' };

  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  const tenantId = TenantIdSchema.safeParse(tenant);
  const agentId = ProviderAgentIdSchema.safeParse(agent);
  if (!tenantId.success || !agentId.success) {
    const fields: RegisterVoiceAgentSwitch[] = [];
    if (!tenantId.success) fields.push('tenant');
    if (!agentId.success) fields.push('agent');
    return { ok: false, error: 'invalid_input', fields };
  }
  return { ok: true, tenantId: tenantId.data, agentId: agentId.data };
}
