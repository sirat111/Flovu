import { safeFailureSummary } from '@fluvo/db/maintenance';
import type {
  CreateVoiceAgentResult,
  SyncVoiceAgentResult,
  VoiceAgentOrphans,
} from '@fluvo/schemas';
import type { VoiceAdminConfig } from '../src/voice-env.js';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import { parseSyncVoiceAgentArgs, SYNC_VOICE_AGENT_USAGE } from './sync-voice-agent-args.js';
import { voiceAdminConfigOf } from './voice-admin-config.js';

// Ablauf von `pnpm voice:sync-agent` (Muster `voice:register-agent`), ohne Prozess-Seiteneffekte: Umgebung, Verbindung,
// Anlegen und Abgleich kommen als Ports herein. Ausgegeben werden nur Codes und Kennungen, nie der Schlüssel und nie
// der Name des Restaurants.

type Env = Readonly<Record<string, string | undefined>>;

export type SyncVoiceAgentForTenantResult =
  SyncVoiceAgentResult | { readonly ok: false; readonly error: 'tenant_not_found' };

export interface SyncVoiceAgentPorts {
  assertRuntimeEnv(env: Env): void;
  pingRuntime(): Promise<void>;
  create(tenantId: string, config: VoiceAdminConfig): Promise<CreateVoiceAgentResult>;
  sync(tenantId: string, config: VoiceAdminConfig): Promise<SyncVoiceAgentForTenantResult>;
}

export interface SyncVoiceAgentIo {
  out(text: string): void;
  err(text: string): void;
}

function rejectArgs(
  args: Exclude<ReturnType<typeof parseSyncVoiceAgentArgs>, { ok: true }>,
  io: SyncVoiceAgentIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(SYNC_VOICE_AGENT_USAGE);
  return 2;
}

type CreateFailure = Extract<CreateVoiceAgentResult, { ok: false }>;
type ProviderFailure = Extract<CreateFailure, { error: 'provider_error' }>;

type Refusal = Exclude<CreateFailure['error'], 'provider_error' | 'not_registered'>;

// Ohne `orphaned` hat ein Abbruch beim Anlegen nichts bei Retell hinterlassen.
const CREATE_REFUSALS: Readonly<Record<Refusal, string>> = {
  tenant_not_found:
    'Abbruch (tenant_not_found): Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts angelegt.',
  agent_exists:
    'Abbruch (agent_exists): Das Restaurant hat schon einen aktiven Bestell-Agenten. Nichts angelegt; abgleichen ohne --create.',
  agent_taken:
    'Abbruch (agent_taken): Die Agent-ID von Retell ist hier schon vergeben. Nichts eingetragen.',
  spec_invalid:
    'Abbruch (spec_invalid): Aus Profil und Karte lässt sich keine gültige Einrichtung bauen, etwa wegen eines Namens mit Zeilenumbruch, eines zu langen oder eines doppelten Namens auf der Karte. Nichts angelegt; Namen korrigieren, dann erneut mit --create.',
};

// Mit `orphaned` liegt bei Retell etwas ohne Eintrag hier; die Kennungen sind keine Personendaten.
const CREATE_ORPHANED: Readonly<Record<Refusal, string>> = {
  tenant_not_found:
    'Abbruch (tenant_not_found): Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts eingetragen.',
  agent_exists:
    'Abbruch (agent_exists): Ein gleichzeitiger Lauf hat den Bestell-Agenten schon eingetragen. Das hier Angelegte ist nicht eingetragen.',
  agent_taken:
    'Abbruch (agent_taken): Die Agent-ID von Retell ist hier schon vergeben. Das hier Angelegte ist nicht eingetragen.',
  spec_invalid:
    'Abbruch (spec_invalid): Aus Profil und Karte lässt sich keine gültige Einrichtung bauen, etwa wegen eines Namens mit Zeilenumbruch, eines zu langen oder eines doppelten Namens auf der Karte. Das hier Angelegte ist nicht eingetragen.',
};

function httpOf(result: { readonly http_status?: number | undefined }): string {
  return result.http_status === undefined ? '' : `, HTTP ${result.http_status}`;
}

function orphanIds(orphans: VoiceAgentOrphans): string {
  const ids = [
    ...('provider_flow_id' in orphans ? [`Ablauf ${orphans.provider_flow_id}`] : []),
    ...(orphans.provider_agent_id === undefined ? [] : [`Agent ${orphans.provider_agent_id}`]),
  ];
  return ids.join(', ');
}

function orphansText(orphans: VoiceAgentOrphans): string {
  return ` Verwaist: ${orphanIds(orphans)} – bei Retell von Hand löschen.`;
}

// Bei Retell angelegt, hier nicht eingetragen. Ist offen, ob der Eintrag doch gelang, darf nichts gelöscht werden, bevor
// ein Abgleich es klärt. Vom Fehler nur Klasse und SQLSTATE, nie sein Text.
function notRegisteredText(result: Extract<CreateFailure, { error: 'not_registered' }>): string {
  const ids = orphanIds(result.orphaned);
  const cause = ` Fehlerklasse ${result.error_class}${result.sqlstate === undefined ? '' : ` ${result.sqlstate}`}.`;
  if (result.uncertain === true) {
    return `Abbruch (not_registered): Bei Retell angelegt (${ids}); unklar, ob eingetragen. Erst pnpm voice:sync-agent ohne --create; meldet es no_agent, bei Retell von Hand löschen, dann erneut mit --create.${cause}`;
  }
  return `Abbruch (not_registered): Bei Retell angelegt, hier nicht eingetragen: ${ids} – bei Retell von Hand löschen, dann erneut mit --create.${cause}`;
}

function providerCreateText(result: ProviderFailure): string {
  const head = `Abbruch (provider_error ${result.code}${httpOf(result)}):`;
  if (result.code === 'setup_rejected') {
    return `${head} Die Einrichtung besteht die Prüfliste nicht; nichts an Retell gesendet, nichts angelegt.`;
  }
  if (result.uncertain === true) {
    return `${head} Die Antwort von Retell fehlt oder ist unklar; unklar, ob bei Retell etwas angelegt ist. Nichts eingetragen.`;
  }
  return `${head} Retell hat das Anlegen abgelehnt. Nichts eingetragen.`;
}

function createFailureText(result: CreateFailure): string {
  if (result.error === 'not_registered') return notRegisteredText(result);
  const text =
    result.error === 'provider_error'
      ? providerCreateText(result)
      : (result.orphaned === undefined ? CREATE_REFUSALS : CREATE_ORPHANED)[result.error];
  return result.orphaned === undefined ? text : text + orphansText(result.orphaned);
}

// Während des Laufs kam eine Änderung: Der Stand bleibt offen, bis ein weiterer Lauf sie schreibt.
const PENDING_HINT =
  'Stand pending: noch nicht abgeglichen, pnpm voice:sync-agent erneut aufrufen.';

const SYNC_REFUSALS: Readonly<
  Record<
    Exclude<Extract<SyncVoiceAgentForTenantResult, { ok: false }>['error'], 'provider_error'>,
    string
  >
> = {
  tenant_not_found:
    'Abbruch (tenant_not_found): Unter der Tenant-ID aus --tenant gibt es kein Restaurant.',
  no_agent: 'Abbruch (no_agent): Das Restaurant hat keinen aktiven Bestell-Agenten.',
  not_managed:
    'Abbruch (not_managed): Der Agent ist von Hand eingetragen und hat keinen Abgleich-Stand.',
  busy: 'Abbruch (busy): Ein anderer Abgleich läuft gerade. Später erneut versuchen.',
  lease_lost:
    'Abbruch (lease_lost): Der Abgleich wurde abgelöst oder der Agent widerrufen; nichts gebucht.',
  failed: 'Abbruch (failed): Der Abgleich ist aufgegeben.',
  spec_invalid:
    'Abbruch (spec_invalid): Aus Profil und Karte lässt sich keine gültige Einrichtung bauen, etwa wegen eines Namens mit Zeilenumbruch, eines zu langen oder eines doppelten Namens auf der Karte. Abgleich aufgegeben, nichts an Retell gesendet. Namen korrigieren, dann erneut.',
};

export async function runSyncVoiceAgent(
  argv: readonly string[],
  env: Env,
  ports: SyncVoiceAgentPorts,
  io: SyncVoiceAgentIo,
): Promise<number> {
  const args = parseSyncVoiceAgentArgs(argv, {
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

  return args.create
    ? create(args.tenantId, admin.config, ports, io)
    : sync(args.tenantId, admin.config, ports, io);
}

async function create(
  tenantId: string,
  config: VoiceAdminConfig,
  ports: SyncVoiceAgentPorts,
  io: SyncVoiceAgentIo,
): Promise<number> {
  let result: CreateVoiceAgentResult;
  try {
    result = await ports.create(tenantId, config);
  } catch (error) {
    // Riss die Verbindung erst beim Buchen, kann der Agent bei Retell trotzdem angelegt sein; ein zweiter Lauf sagt es.
    io.err(
      `Abbruch: ${safeFailureSummary(error)} – unklar, ob angelegt. Erneut mit --create; „agent_exists“ heißt dann angelegt.`,
    );
    return 1;
  }
  if (!result.ok) {
    io.err(createFailureText(result));
    return 1;
  }
  io.out(`Agent angelegt für Restaurant ${tenantId} (Entwurf, nicht veröffentlicht)`);
  io.out(`Agent-ID bei Retell  ${result.provider_agent_id}`);
  io.out(`Abgleich-Stand       ${result.status}`);
  if (result.read_back_error !== undefined) {
    // Angelegt und eingetragen, aber nicht bestätigt: Der nächste Abgleich schreibt den Entwurf neu.
    const http =
      result.read_back_http_status === undefined ? '' : `, HTTP ${result.read_back_http_status}`;
    io.err(
      `Warnung (read_back_error ${result.read_back_error}${http}): Die Gegenprobe bei Retell ist gescheitert; der Entwurf ist nicht bestätigt. pnpm voice:sync-agent ohne --create erneut starten.`,
    );
    return 1;
  }
  if (result.status === 'pending') io.out(PENDING_HINT);
  return 0;
}

async function sync(
  tenantId: string,
  config: VoiceAdminConfig,
  ports: SyncVoiceAgentPorts,
  io: SyncVoiceAgentIo,
): Promise<number> {
  let result: SyncVoiceAgentForTenantResult;
  try {
    result = await ports.sync(tenantId, config);
  } catch (error) {
    io.err(`Abbruch: ${safeFailureSummary(error)} – unklar, ob abgeglichen. Erneut starten.`);
    return 1;
  }
  if (!result.ok) {
    io.err(
      result.error === 'provider_error' ? syncProviderText(result) : SYNC_REFUSALS[result.error],
    );
    return 1;
  }
  if (result.outcome === 'unchanged') {
    io.out(
      result.publish_pending === true
        ? `Restaurant ${tenantId}: unchanged — Entwurf aktuell, Live-Fassung veraltet: pnpm voice:publish-agent`
        : `Restaurant ${tenantId}: unchanged — die Einrichtung bei Retell ist aktuell.`,
    );
    return 0;
  }
  if (result.outcome === 'published') {
    io.out(
      `Restaurant ${tenantId}: published — Version ${result.published_version} nachträglich veröffentlicht.`,
    );
    return 0;
  }
  io.out(`Restaurant ${tenantId}: written — Entwurf bei Retell geschrieben und zurückgelesen.`);
  io.out(`Abgleich-Stand       ${result.status}`);
  if (result.published) {
    io.out('Veröffentlicht       ja');
  } else {
    // Der Befehl veröffentlicht nie: Anrufe nehmen weiter die veröffentlichte Version.
    io.out('Nur Entwurf, nicht veröffentlicht. Live schalten mit pnpm voice:publish-agent.');
  }
  if (result.status === 'pending') io.out(PENDING_HINT);
  return 0;
}

function syncProviderText(
  result: Extract<SyncVoiceAgentForTenantResult, { error: 'provider_error' }>,
): string {
  const head = `Abbruch (provider_error ${result.code}${httpOf(result)}):`;
  if (result.step === 'publish') {
    const unclear = result.uncertain === true ? ' Unklar, ob veröffentlicht.' : '';
    return `${head} Der Entwurf ist abgeglichen, das Veröffentlichen scheiterte.${unclear} Stand ${result.status}.`;
  }
  if (result.step === 'read_back') {
    return `${head} Die Gegenprobe vor dem Veröffentlichen ist gescheitert; nichts veröffentlicht. Stand ${result.status}.`;
  }
  return `${head} Der Abgleich mit Retell ist gescheitert; Stand ${result.status}.`;
}
