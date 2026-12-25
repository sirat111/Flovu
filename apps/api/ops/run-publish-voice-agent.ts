import { safeFailureSummary } from '@fluvo/db/maintenance';
import { TRANSIENT_READ_ERRORS, type PublishVoiceAgentOptions } from '@fluvo/module-voice';
import type { PublishVoiceAgentResult, VoiceAgentRole } from '@fluvo/schemas';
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
  publish(
    tenantId: string,
    config: VoiceAdminConfig,
    options: PublishVoiceAgentOptions,
  ): Promise<PublishVoiceAgentForTenantResult>;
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

// Auf diese Fehler hin kann Retell trotzdem veröffentlicht haben: Die Antwort fehlte oder war ein Serverfehler.
const UNCLEAR_CODES: ReadonlySet<string> = new Set(['timeout', 'network', 'server_error']);

type PublishFailure = Extract<PublishVoiceAgentResult, { ok: false }>;
type PublishRefusal = Exclude<
  Extract<PublishVoiceAgentForTenantResult, { ok: false }>['error'],
  'provider_error'
>;
type PublishProviderFailure = Extract<PublishFailure, { error: 'provider_error' }>;

const AGENT_LABEL: Readonly<Record<VoiceAgentRole, string>> = {
  order: 'Bestell-Agent',
  fallback: 'Notfall-Agent',
};

// Nennt ein Ergebnis die Rolle oder trägt es einen zweiten (`fallback`), sagt der Befehl je Zeile, welcher Agent gemeint
// ist: Zeilen beginnen mit `Bestell-Agent: ` oder `Notfall-Agent: `. Ohne Rolle lautet der Rahmen `Abbruch (…): `. Der
// Satzkern steht je Code genau einmal (unten); der Rahmen kommt beim Ausgeben davor. „nichts veröffentlicht" nennt beim
// Notfall-Agenten ihn, damit die Zeile dem schon veröffentlichten Bestell-Agenten nicht widerspricht; der Agentname im
// Satz ist ohne Rolle „Agent", sonst der Rollenname.
const nothingPublished = (role?: VoiceAgentRole): string =>
  role === 'fallback' ? 'Vom Notfall-Agenten nichts veröffentlicht.' : 'Nichts veröffentlicht.';
const agentWord = (role?: VoiceAgentRole): string =>
  role === undefined ? 'Agent' : AGENT_LABEL[role];
const httpSuffix = (result: { readonly http_status?: number | undefined }): string =>
  result.http_status === undefined ? '' : `, HTTP ${result.http_status}`;

function publishRefusalCore(code: PublishRefusal, role?: VoiceAgentRole): string {
  const nothing = nothingPublished(role);
  switch (code) {
    case 'tenant_not_found':
      return `Unter der Tenant-ID aus --tenant gibt es kein Restaurant. ${nothing}`;
    case 'no_agent':
      return role === 'fallback'
        ? `Das Restaurant hat noch keinen Notfall-Agenten; mit pnpm voice:sync-agent --create anlegen. ${nothing}`
        : `Das Restaurant hat keinen aktiven Bestell-Agenten. ${nothing}`;
    case 'not_managed':
      return `Der ${agentWord(role)} ist von Hand eingetragen und hat keinen Abgleich-Stand. ${nothing}`;
    case 'not_synced':
      return `Der Entwurf ist nicht abgeglichen. Erst pnpm voice:sync-agent, dann erneut. ${nothing}`;
    case 'restored_in_force':
      return `Es gilt eine mit pnpm voice:restore-agent wiederhergestellte frühere Fassung. ${nothing} Soll der Entwurf sie ersetzen, den Befehl mit --replace-restored aufrufen.`;
    case 'busy':
      return `Ein Abgleich läuft gerade. Später erneut versuchen. ${nothing}`;
    case 'lease_lost':
      return `Bei Retell veröffentlicht, aber hier nicht gebucht: Der Lauf wurde abgelöst oder der ${agentWord(role)} widerrufen. Ist er noch aktiv, den Befehl erneut aufrufen; er bucht es.`;
    case 'spec_invalid':
      return role === 'fallback'
        ? `Die zweite Nummer fehlt oder ist nicht erlaubt, oder der Restaurantname taugt nicht. Abgleich aufgegeben. ${nothing} Korrigieren, dann pnpm voice:sync-agent.`
        : 'Aus Profil und Karte lässt sich keine gültige Einrichtung bauen, etwa wegen eines Namens mit Zeilenumbruch, eines zu langen oder eines doppelten Namens auf der Karte. Abgleich aufgegeben, nichts veröffentlicht. Namen korrigieren, dann pnpm voice:sync-agent.';
  }
}

function publishProviderCore(result: PublishProviderFailure, role?: VoiceAgentRole): string {
  const nothing = nothingPublished(role);
  if (result.step === 'read_back') {
    // Gegenprobe: Diese Fehler sagen nichts über den Entwurf; die anderen heißen, er weicht ab oder fehlt.
    return TRANSIENT_READ_ERRORS.has(result.code)
      ? `Die Gegenprobe vor dem Veröffentlichen kam nicht durch; nichts an Retell gesendet. ${nothing} Später erneut versuchen.`
      : `Entwurf bei Retell weicht ab oder fehlt. ${nothing} Zuerst pnpm voice:sync-agent, dann erneut.`;
  }
  if (result.uncertain === true || UNCLEAR_CODES.has(result.code)) {
    return 'unklar, ob veröffentlicht. Im Dashboard von Retell prüfen und den Befehl erneut aufrufen; er bucht, was schon live ist.';
  }
  return `Retell hat das Veröffentlichen abgelehnt. ${nothing}`;
}

// Rollenloser Rahmen (`Abbruch (…): `), für Ergebnisse ohne Rolle und zweiten Agenten.
const refusalLineRoleless = (code: PublishRefusal): string =>
  `Abbruch (${code}): ${publishRefusalCore(code)}`;
const providerLineRoleless = (result: PublishProviderFailure): string =>
  `Abbruch (provider_error ${result.code}${httpSuffix(result)}): ${publishProviderCore(result)}`;

// Rollen-Rahmen (`<Agent>: code: `), für den Fehler einer bestimmten Rolle.
function roleLine(role: VoiceAgentRole, result: PublishFailure): string {
  if (result.error === 'provider_error') {
    return `${AGENT_LABEL[role]}: provider_error ${result.code}${httpSuffix(result)}: ${publishProviderCore(result, role)}`;
  }
  return `${AGENT_LABEL[role]}: ${result.error}: ${publishRefusalCore(result.error, role)}`;
}

// Die Zeile für einen live geschalteten Notfall-Agenten mit Stand und Version.
const fallbackPublishOkLine = (f: Extract<PublishVoiceAgentResult, { ok: true }>): string =>
  f.status === 'already_published'
    ? `Notfall-Agent: already_published — Version ${f.published_version} ist schon live.`
    : `Notfall-Agent: published — Version ${f.published_version} ist live.`;

// Ein Ergebnis mit Rolle oder zweitem Agenten: je Zeile die Rolle. Scheitert nur der Notfall-Agent (`role: 'fallback'`),
// ist der Bestell-Agent schon veröffentlicht; das steht als eigene Zeile, der Fehler des Notfall-Agenten darunter.
// Scheitert der Bestell-Agent (`role: 'order'`), steht sein Fehler, und daneben immer der Notfall-Agent: seine Zeile mit
// Stand und Version, wenn er live geschaltet wurde, sonst sein Fehler.
function reportRoleAwareFailure(result: PublishFailure, io: PublishVoiceAgentIo): number {
  if (result.role === 'fallback') {
    io.out('Bestell-Agent: veröffentlicht (oder schon live).');
    io.err(roleLine('fallback', result));
    return 1;
  }
  io.err(roleLine('order', result));
  if (result.fallback !== undefined) {
    if (result.fallback.ok) io.out(fallbackPublishOkLine(result.fallback));
    else io.err(roleLine('fallback', result.fallback));
  }
  return 1;
}

const isRoleAwareFailure = (result: PublishFailure): boolean =>
  result.role !== undefined || result.fallback !== undefined;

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
    result = await ports.publish(args.tenantId, admin.config, {
      replaceRestored: args.replaceRestored,
    });
  } catch (error) {
    // Riss die Verbindung erst beim Buchen, kann Retell trotzdem veröffentlicht haben; ein zweiter Lauf sagt es.
    io.err(
      `Abbruch: ${safeFailureSummary(error)} – unklar, ob veröffentlicht. Der Befehl kann wiederholt werden.`,
    );
    return 1;
  }
  if (!result.ok) {
    if (result.error !== 'tenant_not_found' && isRoleAwareFailure(result)) {
      return reportRoleAwareFailure(result, io);
    }
    io.err(
      result.error === 'provider_error'
        ? providerLineRoleless(result)
        : refusalLineRoleless(result.error),
    );
    return 1;
  }
  if (result.status === 'already_published') {
    io.out(
      `Restaurant ${args.tenantId}: already_published — Version ${result.published_version} ist schon live; nichts geändert.`,
    );
  } else {
    io.out(
      `Restaurant ${args.tenantId}: published — Version ${result.published_version} ist live.`,
    );
    io.out('Anrufe an diesen Agenten nehmen ab jetzt die neue Einrichtung.');
  }
  // Gelingen beide, steht auch für den Notfall-Agenten eine Zeile mit seinem Stand und seiner Version.
  if (result.fallback !== undefined) io.out(fallbackPublishOkLine(result.fallback));
  return 0;
}
