import { safeFailureSummary } from '@fluvo/db/maintenance';
import type {
  CreateVoiceAgentResult,
  SyncVoiceAgentResult,
  VoiceAgentOrphans,
  VoiceAgentRole,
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

// Der Satzkern spec_invalid beim Anlegen des Bestell-Agenten, genau einmal; rollenlos mit `Abbruch (…): `, mit Rolle mit
// `<Agent>: spec_invalid: ` davor (siehe createRoleBody).
const CREATE_SPEC_INVALID_CORE =
  'Aus Profil und Karte lässt sich keine gültige Einrichtung bauen, etwa wegen eines Namens mit Zeilenumbruch, eines zu langen oder eines doppelten Namens auf der Karte. Nichts angelegt; Namen korrigieren, dann erneut mit --create.';

// Ohne `orphaned` hat ein Abbruch beim Anlegen nichts bei Retell hinterlassen.
const CREATE_REFUSALS: Readonly<Record<Refusal, string>> = {
  tenant_not_found:
    'Abbruch (tenant_not_found): Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts angelegt.',
  agent_exists:
    'Abbruch (agent_exists): Das Restaurant hat schon einen aktiven Bestell-Agenten. Nichts angelegt; abgleichen ohne --create.',
  agent_taken:
    'Abbruch (agent_taken): Die Agent-ID von Retell ist hier schon vergeben. Nichts eingetragen.',
  spec_invalid: `Abbruch (spec_invalid): ${CREATE_SPEC_INVALID_CORE}`,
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

// Der Satzkern eines Anbieter-Fehlers beim Anlegen, genau einmal; Rahmen (`Abbruch (…): ` bzw. `<Agent>: …: `) und ein
// etwaiges Verwaistes kommen beim Ausgeben dazu.
function createProviderCore(failure: ProviderFailure): string {
  if (failure.code === 'setup_rejected') {
    return 'Die Einrichtung besteht die Prüfliste nicht; nichts an Retell gesendet, nichts angelegt.';
  }
  if (failure.uncertain === true) {
    return 'Die Antwort von Retell fehlt oder ist unklar; unklar, ob angelegt. Nichts eingetragen.';
  }
  return 'Retell hat das Anlegen abgelehnt. Nichts eingetragen.';
}

const providerCreateText = (result: ProviderFailure): string =>
  `Abbruch (provider_error ${result.code}${httpOf(result)}): ${createProviderCore(result)}`;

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

// Die KI arbeitet dann wie ohne Namensliste; der Server findet Gerichte weiter, die KI fragt nur öfter nach.
const MENU_NAMES_LEFT_OUT_HINT =
  'Die Karte ist zu groß für die Anweisungen der KI: Die Namensliste fehlt dort ganz. Wie viel zu groß, sagt pnpm voice:measure-menu.';

// Nennt ein Ergebnis die Rolle oder trägt es einen zweiten (`fallback`), gleicht der Befehl beide Agenten ab und sagt je
// Zeile, welcher gemeint ist. Ohne beides geben die Texte von oben aus (Bestandsverhalten).
const AGENT_LABEL: Readonly<Record<VoiceAgentRole, string>> = {
  order: 'Bestell-Agent',
  fallback: 'Notfall-Agent',
};

type SyncFailure = Extract<SyncVoiceAgentResult, { ok: false }>;
type SyncProviderFailure = Extract<SyncFailure, { error: 'provider_error' }>;
type SyncRefusal = Exclude<
  Extract<SyncVoiceAgentForTenantResult, { ok: false }>['error'],
  'provider_error'
>;
type SyncRoleOk = NonNullable<Extract<SyncVoiceAgentResult, { ok: true }>['fallback']>;

// Der Agentname im Satz: ohne Rolle „Agent", sonst der Rollenname.
const agentWord = (role?: VoiceAgentRole): string =>
  role === undefined ? 'Agent' : AGENT_LABEL[role];

// Der Satzkern eines Abgleich-Fehlers je Code, genau einmal; der Rahmen (ohne Rolle `Abbruch (code): `, mit Rolle
// `<Agent>: code: `) kommt beim Ausgeben davor. Der Bestell-Agent gleicht dem rollenlosen Satz, der Notfall-Agent weicht
// bei no_agent und spec_invalid ab. Nennt nie die zweite Nummer eines konkreten Restaurants.
function syncRefusalCore(code: SyncRefusal, role?: VoiceAgentRole): string {
  switch (code) {
    case 'tenant_not_found':
      return 'Unter der Tenant-ID aus --tenant gibt es kein Restaurant.';
    case 'no_agent':
      return role === 'fallback'
        ? 'Das Restaurant hat noch keinen Notfall-Agenten; mit pnpm voice:sync-agent --create anlegen.'
        : 'Das Restaurant hat keinen aktiven Bestell-Agenten.';
    case 'not_managed':
      return `Der ${agentWord(role)} ist von Hand eingetragen und hat keinen Abgleich-Stand.`;
    case 'busy':
      return 'Ein anderer Abgleich läuft gerade. Später erneut versuchen.';
    case 'lease_lost':
      return `Der Abgleich wurde abgelöst oder der ${agentWord(role)} widerrufen; nichts gebucht.`;
    case 'failed':
      return 'Der Abgleich ist aufgegeben.';
    case 'spec_invalid':
      return role === 'fallback'
        ? 'Die zweite Nummer fehlt oder ist nicht erlaubt, oder der Restaurantname taugt nicht. Abgleich aufgegeben, nichts an Retell gesendet. Korrigieren, dann erneut.'
        : 'Aus Profil und Karte lässt sich keine gültige Einrichtung bauen, etwa wegen eines Namens mit Zeilenumbruch, eines zu langen oder eines doppelten Namens auf der Karte. Abgleich aufgegeben, nichts an Retell gesendet. Namen korrigieren, dann erneut.';
  }
}

function syncProviderCore(failure: SyncProviderFailure): string {
  if (failure.step === 'publish') {
    const unclear = failure.uncertain === true ? ' Unklar, ob veröffentlicht.' : '';
    return `Der Entwurf ist abgeglichen, das Veröffentlichen scheiterte.${unclear} Stand ${failure.status}.`;
  }
  if (failure.step === 'read_back') {
    return `Die Gegenprobe vor dem Veröffentlichen ist gescheitert; nichts veröffentlicht. Stand ${failure.status}.`;
  }
  return `Der Abgleich mit Retell ist gescheitert; Stand ${failure.status}.`;
}

// Rollenloser Rahmen (`Abbruch (…): `), für Ergebnisse ohne Rolle und zweiten Agenten.
const syncRefusalLineRoleless = (code: SyncRefusal): string =>
  `Abbruch (${code}): ${syncRefusalCore(code)}`;
const syncProviderLineRoleless = (failure: SyncProviderFailure): string =>
  `Abbruch (provider_error ${failure.code}${httpOf(failure)}): ${syncProviderCore(failure)}`;

// Rollen-Rahmen (`<Agent>: code: `), für den Fehler einer bestimmten Rolle.
function syncRoleLine(role: VoiceAgentRole, failure: SyncFailure): string {
  if (failure.error === 'provider_error') {
    return `${AGENT_LABEL[role]}: provider_error ${failure.code}${httpOf(failure)}: ${syncProviderCore(failure)}`;
  }
  return `${AGENT_LABEL[role]}: ${failure.error}: ${syncRefusalCore(failure.error, role)}`;
}

// Der Notfall-Agent eines gelungenen Abgleichs als Zeilen; ein geschriebener, nicht veröffentlichter Entwurf weist auf
// das Veröffentlichen hin (der Notfall-Agent geht nie von selbst live).
function fallbackSyncOkLines(f: SyncRoleOk): readonly string[] {
  if (f.outcome === 'unchanged') {
    return [
      f.publish_pending === true
        ? 'Notfall-Agent: unchanged — Entwurf aktuell, Live-Fassung veraltet: pnpm voice:publish-agent'
        : 'Notfall-Agent: unchanged — die Einrichtung bei Retell ist aktuell.',
    ];
  }
  if (f.outcome === 'published') {
    return [
      `Notfall-Agent: published — Version ${f.published_version} nachträglich veröffentlicht.`,
    ];
  }
  return [
    `Notfall-Agent: written — Stand ${f.status}.`,
    f.published
      ? 'Notfall-Agent: veröffentlicht ja.'
      : 'Notfall-Agent: nur Entwurf, nicht veröffentlicht. Live schalten mit pnpm voice:publish-agent.',
    // Wie beim Bestell-Agenten: Kam während des Schreibens eine neue Änderung, bleibt der Stand offen.
    ...(f.status === 'pending' ? [PENDING_HINT] : []),
  ];
}

const isRoleAwareSyncFailure = (result: SyncFailure): boolean =>
  result.role !== undefined || result.fallback !== undefined;

// Ein Abgleich-Fehler mit Rolle: je Zeile die Rolle. Scheitert nur der Notfall-Agent, ist der Bestell-Agent schon
// abgeglichen. Scheitert der Bestell-Agent, steht sein Fehler, und daneben immer der Notfall-Agent: seine Erfolgszeilen,
// wenn er abgeglichen wurde, sonst sein Fehler als eigene Zeile.
function reportRoleAwareSyncFailure(result: SyncFailure, io: SyncVoiceAgentIo): number {
  if (result.role === 'fallback') {
    io.out('Bestell-Agent: abgeglichen.');
    io.err(syncRoleLine('fallback', result));
    return 1;
  }
  io.err(syncRoleLine('order', result));
  if (result.fallback !== undefined) {
    if (result.fallback.ok) for (const line of fallbackSyncOkLines(result.fallback)) io.out(line);
    else io.err(syncRoleLine('fallback', result.fallback));
  }
  return 1;
}

// Anlegen beider Agenten: Fehler mit Rolle, je Zeile. Der Code steht im Satz; nie die zweite Nummer. Den Anbieter-Fehler
// gibt es nur einmal (createProviderCore); hier kommen Rollen-Rahmen und Verwaistes davor bzw. dahinter.
const createProviderBody = (failure: ProviderFailure): string =>
  `provider_error ${failure.code}${httpOf(failure)}: ${createProviderCore(failure)}${failure.orphaned === undefined ? '' : orphansText(failure.orphaned)}`;

const FALLBACK_CREATE_SPEC_INVALID =
  'spec_invalid: Vom Notfall-Agenten ist nichts angelegt; die zweite Nummer fehlt oder ist nicht erlaubt, oder der Restaurantname taugt nicht. Korrigieren, dann erneut mit --create.';

function createRoleBody(role: VoiceAgentRole, failure: CreateFailure): string {
  if (failure.error === 'provider_error') return createProviderBody(failure);
  if (failure.error === 'not_registered') return notRegisteredText(failure);
  if (failure.error === 'spec_invalid') {
    return role === 'fallback'
      ? FALLBACK_CREATE_SPEC_INVALID
      : `spec_invalid: ${CREATE_SPEC_INVALID_CORE}`;
  }
  // agent_taken (und, theoretisch, die rollenlosen Fälle): knapp mit Code und Verwaistem.
  const orphan = failure.orphaned === undefined ? '' : orphansText(failure.orphaned);
  return `${failure.error}: Nichts eingetragen.${orphan}`;
}

const isRoleAwareCreateFailure = (result: CreateFailure): boolean => result.role !== undefined;

function reportRoleAwareCreateFailure(result: CreateFailure, io: SyncVoiceAgentIo): number {
  if (result.role === 'fallback') {
    // Vom Notfall-Agenten ist nichts angelegt; ein schon vorhandener Bestell-Agent bleibt unverändert. Nur wenn der
    // Notfall-Agent erst beim Anbieter scheiterte, war der Bestell-Agent vorher wirklich angelegt oder schon da.
    io.out(
      result.error === 'spec_invalid'
        ? 'Bestell-Agent: unverändert.'
        : 'Bestell-Agent: angelegt oder schon da.',
    );
    // Wurde der Bestell-Agent gerade neu angelegt und scheiterte seine Gegenprobe, trägt das Ergebnis das mit: der
    // Befehl gibt die Warnung aus, auch wenn danach der Notfall-Agent scheiterte.
    if (result.order_read_back_error !== undefined) {
      const http =
        result.order_read_back_http_status === undefined
          ? ''
          : `, HTTP ${result.order_read_back_http_status}`;
      io.err(
        `Bestell-Agent: Gegenprobe bei Retell gescheitert (read_back_error ${result.order_read_back_error}${http}); der Entwurf ist nicht bestätigt. pnpm voice:sync-agent ohne --create erneut starten.`,
      );
    }
    io.err(`Notfall-Agent: ${createRoleBody('fallback', result)}`);
    return 1;
  }
  io.err(`Bestell-Agent: ${createRoleBody('order', result)}`);
  return 1;
}

// Eine Zusammenfassung eines angelegten Agenten: Kennungen und Stand in den Ausgabestrom, eine gescheiterte Gegenprobe
// oder ein aufgegebener Stand als Warnung in den Fehlerstrom. Gibt zurück, ob eine Warnung kam (dann Exit 1).
type CreatedSummary = NonNullable<Extract<CreateVoiceAgentResult, { ok: true }>['fallback']>;

function warnOnCreatedAgent(
  role: VoiceAgentRole,
  summary: CreatedSummary,
  io: SyncVoiceAgentIo,
): boolean {
  if (summary.read_back_error !== undefined) {
    const http =
      summary.read_back_http_status === undefined ? '' : `, HTTP ${summary.read_back_http_status}`;
    io.err(
      `${AGENT_LABEL[role]}: Gegenprobe bei Retell gescheitert (read_back_error ${summary.read_back_error}${http}); der Entwurf ist nicht bestätigt. pnpm voice:sync-agent ohne --create erneut starten.`,
    );
    return true;
  }
  if (summary.status === 'failed') {
    io.err(`${AGENT_LABEL[role]}: Stand failed, pnpm voice:sync-agent holt ihn zurück.`);
    return true;
  }
  return false;
}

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
    if (isRoleAwareCreateFailure(result)) return reportRoleAwareCreateFailure(result, io);
    io.err(createFailureText(result));
    return 1;
  }
  if (result.fallback !== undefined) return reportCreatedBoth(tenantId, result, io);
  io.out(`Agent angelegt für Restaurant ${tenantId} (Entwurf, nicht veröffentlicht)`);
  io.out(`Agent-ID bei Retell  ${result.provider_agent_id}`);
  io.out(`Abgleich-Stand       ${result.status}`);
  if (result.menu_names_left_out === true) io.out(MENU_NAMES_LEFT_OUT_HINT);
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

// Beide Agenten angelegt: je eine Zeile mit Kennung und Stand in den Ausgabestrom, Warnungen in den Fehlerstrom. Eine
// gescheiterte Gegenprobe oder ein aufgegebener Stand (bei einem der beiden) bedeutet Exit 1; ein offener Stand (pending)
// nur den Hinweis, erneut abzugleichen.
function reportCreatedBoth(
  tenantId: string,
  result: Extract<CreateVoiceAgentResult, { ok: true }>,
  io: SyncVoiceAgentIo,
): number {
  const f = result.fallback;
  if (f === undefined) return 0;
  io.out(`Agenten angelegt für Restaurant ${tenantId} (Entwurf, nicht veröffentlicht)`);
  io.out(`Bestell-Agent: Agent-ID bei Retell ${result.provider_agent_id}, Stand ${result.status}`);
  io.out(`Notfall-Agent: Agent-ID bei Retell ${f.provider_agent_id}, Stand ${f.status}`);
  if (result.menu_names_left_out === true) io.out(MENU_NAMES_LEFT_OUT_HINT);
  const warned = [
    warnOnCreatedAgent('order', result, io),
    warnOnCreatedAgent('fallback', f, io),
  ].some(Boolean);
  if (warned) return 1;
  if (result.status === 'pending' || f.status === 'pending') io.out(PENDING_HINT);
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
    if (result.error !== 'tenant_not_found' && isRoleAwareSyncFailure(result)) {
      return reportRoleAwareSyncFailure(result, io);
    }
    io.err(
      result.error === 'provider_error'
        ? syncProviderLineRoleless(result)
        : syncRefusalLineRoleless(result.error),
    );
    return 1;
  }
  if (result.outcome === 'unchanged') {
    io.out(
      result.publish_pending === true
        ? `Restaurant ${tenantId}: unchanged — Entwurf aktuell, Live-Fassung veraltet: pnpm voice:publish-agent`
        : `Restaurant ${tenantId}: unchanged — die Einrichtung bei Retell ist aktuell.`,
    );
  } else if (result.outcome === 'published') {
    io.out(
      `Restaurant ${tenantId}: published — Version ${result.published_version} nachträglich veröffentlicht.`,
    );
  } else {
    io.out(`Restaurant ${tenantId}: written — Entwurf bei Retell geschrieben und zurückgelesen.`);
    io.out(`Abgleich-Stand       ${result.status}`);
    if (result.published) {
      io.out('Veröffentlicht       ja');
    } else {
      // Der Befehl veröffentlicht nie: Anrufe nehmen weiter die veröffentlichte Version.
      io.out('Nur Entwurf, nicht veröffentlicht. Live schalten mit pnpm voice:publish-agent.');
    }
    if (result.status === 'pending') io.out(PENDING_HINT);
  }
  if (result.menu_names_left_out === true) io.out(MENU_NAMES_LEFT_OUT_HINT);
  // Gelingt auch der Notfall-Agent, folgt sein Stand als eigene Zeile(n).
  if (result.fallback !== undefined) {
    for (const line of fallbackSyncOkLines(result.fallback)) io.out(line);
  }
  return 0;
}
