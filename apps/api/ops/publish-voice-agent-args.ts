import { parseArgs } from 'node:util';
import { z } from 'zod';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm voice:publish-agent` (Muster `voice:register-agent`). Rein und ohne Datenbank. Unbekannte
// Schalter, doppelte Angaben und Reste werden abgelehnt statt ignoriert.

export type ParsedPublishVoiceAgentArgs =
  | { readonly ok: true; readonly tenantId: string; readonly replaceRestored: boolean }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' }
  | {
      readonly ok: false;
      readonly error: 'invalid_input';
      // Welche Schalter ungueltig sind, nie ihre Werte.
      readonly fields: readonly 'tenant'[];
    };

export const PUBLISH_VOICE_AGENT_USAGE = [
  'Aufruf: pnpm voice:publish-agent --tenant <Tenant-ID> [--replace-restored]',
  '  veröffentlicht den abgeglichenen Entwurf der Telefon-KI dieses Restaurants bei Retell; ab dann nehmen Anrufe ihn',
  '  --replace-restored: auch dann, wenn beim Bestell-Agenten eine mit voice:restore-agent wiederhergestellte Fassung gilt',
].join('\n');

const TenantIdSchema = z.uuid();

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { tenant: { type: 'string' }, 'replace-restored': { type: 'boolean' } },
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

export function parsePublishVoiceAgentArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedPublishVoiceAgentArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };

  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };

  const { tenant } = read.values;
  if (tenant === undefined) return { ok: false, error: 'usage' };

  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };

  const tenantId = TenantIdSchema.safeParse(tenant);
  if (!tenantId.success) return { ok: false, error: 'invalid_input', fields: ['tenant'] };
  return {
    ok: true,
    tenantId: tenantId.data,
    replaceRestored: read.values['replace-restored'] === true,
  };
}

// Der Rückweg (`voice:restore-agent`) nimmt dieselben Angaben, aber nicht den Schalter zum Ersetzen.
export function parseRestoreVoiceAgentArgs(
  ...input: Parameters<typeof parsePublishVoiceAgentArgs>
): ParsedPublishVoiceAgentArgs {
  const parsed = parsePublishVoiceAgentArgs(...input);
  return parsed.ok && parsed.replaceRestored ? { ok: false, error: 'usage' } : parsed;
}
