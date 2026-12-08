import { safeFailureSummary } from '@fluvo/db/maintenance';
import { TRANSIENT_READ_ERRORS } from '@fluvo/module-voice';
import type { PublishVoiceAgentResult } from '@fluvo/schemas';
import type { VoiceAdminConfig } from '../src/voice-env.js';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import {
  parsePublishVoiceAgentArgs,
  PUBLISH_VOICE_AGENT_USAGE,
} from './publish-voice-agent-args.js';
import { voiceAdminConfigOf } from './voice-admin-config.js';

// Ablauf von `pnpm voice:publish-agent` (Muster `voice:register-agent`), ohne Prozess-Seiteneffekte. Veröffentlicht wird
// nur ein abgeglichener Entwurf. Ausgegeben werden nur Codes und Kennungen, nie der Schlüssel.

type Env = Readonly<Record<string, string | undefined>>;

export type PublishVoiceAgentForTenantResult =
  PublishVoiceAgentResult | { readonly ok: false; readonly error: 'tenant_not_found' };

export interface PublishVoiceAgentPorts {
  assertRuntimeEnv(env: Env): void;
  pingRuntime(): Promise<void>;
  publish(tenantId: string, config: VoiceAdminConfig): Promise<PublishVoiceAgentForTenantResult>;
}

export interface PublishVoiceAgentIo {
  out(text: string): void;
  err(text: string): void;
}

function rejectArgs(
  args: Exclude<ReturnType<typeof parsePublishVoiceAgentArgs>, { ok: true }>,
  io: PublishVoiceAgentIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(PUBLISH_VOICE_AGENT_USAGE);
  return 2;
}

const PUBLISH_REFUSALS: Readonly<
  Record<
    Exclude<Extract<PublishVoiceAgentForTenantResult, { ok: false }>['error'], 'provider_error'>,
    string
  >
> = {
  tenant_not_found:
    'Abbruch (tenant_not_found): Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts veröffentlicht.',
  no_agent:
    'Abbruch (no_agent): Das Restaurant hat keinen aktiven Bestell-Agenten. Nichts veröffentlicht.',
  not_managed:
    'Abbruch (not_managed): Der Agent ist von Hand eingetragen und hat keinen Abgleich-Stand. Nichts veröffentlicht.',
  not_synced:
    'Abbruch (not_synced): Der Entwurf ist nicht abgeglichen. Erst pnpm voice:sync-agent, dann erneut. Nichts veröffentlicht.',
  busy: 'Abbruch (busy): Ein Abgleich läuft gerade. Später erneut versuchen. Nichts veröffentlicht.',
  lease_lost:
    'Abbruch (lease_lost): Bei Retell veröffentlicht, aber hier nicht gebucht: Der Lauf wurde abgelöst oder der Agent widerrufen. Ist der Agent noch aktiv, den Befehl erneut aufrufen; er bucht es.',
  spec_invalid:
    'Abbruch (spec_invalid): Aus Profil und Karte lässt sich keine gültige Einrichtung bauen, etwa wegen eines Namens mit Zeilenumbruch, eines zu langen oder eines doppelten Namens auf der Karte. Abgleich aufgegeben, nichts veröffentlicht. Namen korrigieren, dann pnpm voice:sync-agent.',
};

// Auf diese Fehler hin kann Retell trotzdem veröffentlicht haben: Die Antwort fehlte oder war ein Serverfehler.
const UNCLEAR_CODES: ReadonlySet<string> = new Set(['timeout', 'network', 'server_error']);

function providerText(
  result: Extract<PublishVoiceAgentForTenantResult, { error: 'provider_error' }>,
): string {
  const http = result.http_status === undefined ? '' : `, HTTP ${result.http_status}`;
  const head = `Abbruch (provider_error ${result.code}${http}):`;
  if (result.step === 'read_back') {
    // Gegenprobe: Diese Fehler sagen nichts über den Entwurf; die anderen heißen, er weicht ab oder fehlt.
    return TRANSIENT_READ_ERRORS.has(result.code)
      ? `${head} Die Gegenprobe vor dem Veröffentlichen kam nicht durch; nichts an Retell gesendet, nichts veröffentlicht. Später erneut versuchen.`
      : `${head} Entwurf bei Retell weicht ab oder fehlt. Nichts veröffentlicht; zuerst pnpm voice:sync-agent, dann erneut.`;
  }
  if (result.uncertain === true || UNCLEAR_CODES.has(result.code)) {
    return `${head} unklar, ob veröffentlicht. Bitte im Dashboard von Retell prüfen und den Befehl erneut aufrufen; er bucht, was schon live ist.`;
  }
  return `${head} Retell hat das Veröffentlichen abgelehnt. Nichts veröffentlicht.`;
}

export async function runPublishVoiceAgent(
  argv: readonly string[],
  env: Env,
  ports: PublishVoiceAgentPorts,
  io: PublishVoiceAgentIo,
): Promise<number> {
  const args = parsePublishVoiceAgentArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) return rejectArgs(args, io);

  if (isTestEnvironment(env)) {
    io.err(
      'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — der Befehl liefe gegen die Test-Datenbank. Ohne diese Variablen erneut starten.',
    );
    return 1;
  }
  const admin = voiceAdminConfigOf(env);
  if (!admin.ok) {
    io.err(admin.message);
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

  let result: PublishVoiceAgentForTenantResult;
  try {
    result = await ports.publish(args.tenantId, admin.config);
  } catch (error) {
    // Riss die Verbindung erst beim Buchen, kann Retell trotzdem veröffentlicht haben; ein zweiter Lauf sagt es.
    io.err(
      `Abbruch: ${safeFailureSummary(error)} – unklar, ob veröffentlicht. Der Befehl kann wiederholt werden.`,
    );
    return 1;
  }
  if (!result.ok) {
    io.err(
      result.error === 'provider_error' ? providerText(result) : PUBLISH_REFUSALS[result.error],
    );
    return 1;
  }
  if (result.status === 'already_published') {
    io.out(
      `Restaurant ${args.tenantId}: already_published — Version ${result.published_version} ist schon live; nichts geändert.`,
    );
    return 0;
  }
  io.out(`Restaurant ${args.tenantId}: published — Version ${result.published_version} ist live.`);
  io.out('Anrufe an diesen Agenten nehmen ab jetzt die neue Einrichtung.');
  return 0;
}
