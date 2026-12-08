import { safeFailureSummary } from '@fluvo/db/maintenance';
import type { RegisterVoiceAgentResult } from '@fluvo/schemas';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import {
  parseRegisterVoiceAgentArgs,
  REGISTER_VOICE_AGENT_USAGE,
} from './register-voice-agent-args.js';

// Ablauf von `pnpm voice:register-agent` (Muster `printer:register`), ohne Prozess-Seiteneffekte: Umgebung, Verbindung
// und Eintragen kommen als Ports herein. Der Befehl laeuft als Laufzeitrolle unter dem Tenant (RLS greift), nie als
// Eigentuemer. Die Agent-ID ist weder Geheimnis noch Personendatum; ueber Fehler gehen nur Klasse und SQLSTATE
// hinaus.

type Env = Readonly<Record<string, string | undefined>>;

export type RegisterVoiceAgentForTenantResult =
  RegisterVoiceAgentResult | { readonly ok: false; readonly error: 'tenant_not_found' };

export interface RegisterVoiceAgentPorts {
  // Prueft die Umgebung der Laufzeitrolle. Nur der Text eines `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Meldet sich einmal als Laufzeitrolle an: falsche Zugangsdaten fallen so vor dem Eintragen auf.
  pingRuntime(): Promise<void>;
  // Traegt den Agenten beim Restaurant unter dieser ID ein; gibt es dort keines, entsteht nichts.
  register(tenantId: string, agentId: string): Promise<RegisterVoiceAgentForTenantResult>;
}

export interface RegisterVoiceAgentIo {
  out(text: string): void;
  err(text: string): void;
}

function rejectArgs(
  args: Exclude<ReturnType<typeof parseRegisterVoiceAgentArgs>, { ok: true }>,
  io: RegisterVoiceAgentIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(REGISTER_VOICE_AGENT_USAGE);
  return 2;
}

const REGISTER_REFUSALS: Readonly<
  Record<Extract<RegisterVoiceAgentForTenantResult, { ok: false }>['error'], string>
> = {
  tenant_not_found:
    'Abbruch: Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts eingetragen.',
  agent_taken:
    'Abbruch: Die Agent-ID aus --agent ist schon vergeben, bei diesem oder einem anderen Restaurant, auch widerrufen. Nichts eingetragen.',
  agent_exists:
    'Abbruch: Dieses Restaurant hat schon einen aktiven Bestell-Agenten. Erst den alten mit pnpm voice:revoke-agent widerrufen. Nichts eingetragen.',
  invalid_agent_id:
    'Abbruch: Die Agent-ID aus --agent ist keine Kennung von Retell. Nichts eingetragen.',
};

export async function runRegisterVoiceAgent(
  argv: readonly string[],
  env: Env,
  ports: RegisterVoiceAgentPorts,
  io: RegisterVoiceAgentIo,
): Promise<number> {
  const args = parseRegisterVoiceAgentArgs(argv, {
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

  let result: RegisterVoiceAgentForTenantResult;
  try {
    result = await ports.register(args.tenantId, args.agentId);
  } catch (error) {
    // Riss die Verbindung erst beim Abschluss, kann der Agent trotzdem eingetragen sein; ein zweiter Lauf sagt es.
    io.err(
      `Abbruch: ${safeFailureSummary(error)} – unklar, ob eingetragen. Der Befehl kann wiederholt werden; „schon vergeben“ heißt dann eingetragen.`,
    );
    return 1;
  }
  if (!result.ok) {
    io.err(REGISTER_REFUSALS[result.error]);
    return 1;
  }

  io.out(`Agent eingetragen für Restaurant ${args.tenantId}`);
  io.out(`Agent-ID bei Retell  ${args.agentId}`);
  io.out('Anrufe und Funktionsaufrufe dieses Agenten landen ab jetzt bei diesem Restaurant.');
  return 0;
}
