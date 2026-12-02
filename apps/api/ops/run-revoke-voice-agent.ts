import { safeFailureSummary } from '@fluvo/db/maintenance';
import type { RevokeVoiceAgentResult } from '@fluvo/schemas';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import { parseRevokeVoiceAgentArgs, REVOKE_VOICE_AGENT_USAGE } from './revoke-voice-agent-args.js';

// Ablauf von `pnpm voice:revoke-agent` (Muster `voice:register-agent`), ohne Prozess-Seiteneffekte: Umgebung,
// Verbindung und Widerruf kommen als Ports herein. Der Befehl laeuft als Laufzeitrolle unter dem Tenant (RLS greift).
// Ein zweiter Widerruf ist kein Fehler: Der Agent ist widerrufen, das war das Ziel. Ueber Fehler gehen nur Klasse und
// SQLSTATE hinaus; ob ein anderes Restaurant den Agenten hat, sagt der Befehl nie.

type Env = Readonly<Record<string, string | undefined>>;

export type RevokeVoiceAgentForTenantResult =
  RevokeVoiceAgentResult | { readonly ok: false; readonly error: 'tenant_not_found' };

export interface RevokeVoiceAgentPorts {
  // Prueft die Umgebung der Laufzeitrolle. Nur der Text eines `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Meldet sich einmal als Laufzeitrolle an: falsche Zugangsdaten fallen so vor dem Widerruf auf.
  pingRuntime(): Promise<void>;
  // Widerruft den Agenten beim Restaurant unter dieser ID; gehoert er einem anderen, aendert sich nichts.
  revoke(tenantId: string, agentId: string): Promise<RevokeVoiceAgentForTenantResult>;
}

export interface RevokeVoiceAgentIo {
  out(text: string): void;
  err(text: string): void;
}

const REVOKE_REFUSALS: Readonly<
  Record<Extract<RevokeVoiceAgentForTenantResult, { ok: false }>['error'], string>
> = {
  tenant_not_found:
    'Abbruch: Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts widerrufen.',
  not_found:
    'Abbruch: Dieses Restaurant hat keinen Agenten mit der ID aus --agent. Nichts widerrufen.',
  invalid_agent_id:
    'Abbruch: Die Agent-ID aus --agent ist keine Kennung von Retell. Nichts widerrufen.',
};

function rejectArgs(
  args: Exclude<ReturnType<typeof parseRevokeVoiceAgentArgs>, { ok: true }>,
  io: RevokeVoiceAgentIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(REVOKE_VOICE_AGENT_USAGE);
  return 2;
}

export async function runRevokeVoiceAgent(
  argv: readonly string[],
  env: Env,
  ports: RevokeVoiceAgentPorts,
  io: RevokeVoiceAgentIo,
): Promise<number> {
  const args = parseRevokeVoiceAgentArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) return rejectArgs(args, io);

  // Unter einer Testkennung nimmt der Laufzeit-Pool Test-Defaults und traefe womoeglich eine andere
  // Datenbank als die gemeinte.
  if (isTestEnvironment(env)) {
    io.err(
      'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — der Befehl liefe gegen die Test-Datenbank. Ohne diese Variablen erneut starten.',
    );
    return 1;
  }
  try {
    ports.assertRuntimeEnv(env);
  } catch (error) {
    io.err(`Abbruch: ${safeFailureSummary(error)}`);
    return 1;
  }
  try {
    await ports.pingRuntime();
  } catch (error) {
    io.err(`Abbruch: Laufzeitrolle erreicht die Datenbank nicht (${safeFailureSummary(error)}).`);
    return 1;
  }

  let result: RevokeVoiceAgentForTenantResult;
  try {
    result = await ports.revoke(args.tenantId, args.agentId);
  } catch (error) {
    // Riss die Verbindung erst beim Abschluss, kann der Agent trotzdem widerrufen sein; ein zweiter Lauf sagt es.
    io.err(
      `Abbruch: ${safeFailureSummary(error)} – unklar, ob widerrufen. Der Befehl kann wiederholt werden; „schon widerrufen“ heißt dann widerrufen.`,
    );
    return 1;
  }
  if (!result.ok) {
    io.err(REVOKE_REFUSALS[result.error]);
    return 1;
  }
  if (result.status === 'already_revoked') {
    io.out(
      `Agent ${args.agentId} beim Restaurant ${args.tenantId} war schon widerrufen; nichts geändert.`,
    );
    return 0;
  }
  io.out(`Agent widerrufen für Restaurant ${args.tenantId}`);
  io.out(`Agent-ID bei Retell  ${args.agentId}`);
  io.out(
    'Anrufe dieses Agenten werden ab jetzt abgewiesen, Funktionsaufrufe an einen Menschen übergeben.',
  );
  return 0;
}
