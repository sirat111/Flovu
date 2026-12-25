import type { TenantScope, TimerTenantResult } from '@fluvo/core';
import { sql, type Tx } from '@fluvo/db';
import type {
  AgentSpec,
  AgentSpecFingerprint,
  FallbackAgentSpec,
  VoiceAgentAdminError,
  VoiceAgentRole,
  VoiceAgentSyncError,
  VoiceAgentSyncStatus,
  VoiceAutoPublish,
} from '@fluvo/schemas';
import type {
  VoiceAgentAdmin,
  VoiceAgentAdminFailure,
  VoiceAgentRef,
  VoiceFallbackAgentAdmin,
} from './agent-admin.js';
import {
  AgentSpecInvalidError,
  agentSpecFingerprint,
  agentSpecFrameFingerprint,
  readAgentSpec,
} from './agent-spec.js';
import {
  fallbackAgentSpecFingerprint,
  fallbackAgentSpecFrameFingerprint,
  readFallbackAgentSpec,
  type ReadTransferNumber,
} from './fallback-agent-spec.js';
import { keepBookedVersion, ROLLED_BACK } from './publications.js';

// Abgleich der Einrichtung eines Restaurants mit dem Anbieter (ADR 0068): Soll aus Karte und Profil, Ist im
// Abgleich-Stand `voice_agent_syncs`. Der Anbieter wird nie innerhalb einer Datenbank-Transaktion gerufen. Uhr und
// Zufall kommen herein. Hier steht, was Anlegen, Abgleich und Veröffentlichen teilen: Stand lesen und sperren, die
// Sperre zurückholen, Fehler und Veröffentlichtes buchen.
//
// Jeder Abgleich hat drei Teile: (1) eine Transaktion liest den Stand, vergleicht den Fingerabdruck und nimmt eine
// Sperre mit Ablauf; ab hier gilt der Entwurf beim Anbieter als unbekannt (`synced_fingerprint` leer), bis (3) ihn
// bucht. (2) Ohne Transaktion schreibt der Adapter den vollständigen Stand und liest ihn zurück. (3) Eine zweite
// Transaktion bucht das Ergebnis, aber nur, solange die Sperre noch diesem Lauf gehört. Kam während (2) eine Änderung,
// bleibt der Stand `pending` und der nächste Lauf schreibt sie.
//
// Die Sperre hält 5 Minuten; Teil (2) hat 2 Minuten und schreibt nach Ablauf dieser Frist nichts mehr. Eine schon
// laufende Anfrage endet spätestens mit ihrer eigenen Frist. Steht der Prozess länger still als die Sperre hält, kann ein
// zweiter Lauf übernehmen und ebenfalls schreiben; buchen kann dann nur er, und weil jeder Lauf den vollständigen Stand
// schreibt und zurückliest, gilt am Ende der zuletzt geprüfte. Wirft Teil (2), gibt der Lauf seine Sperre frei.
//
// Jede abschließende Buchung eines Laufs setzt `hold_count` zurück: Der Rückzug nach Läufen, die nichts buchen konnten,
// beginnt danach wieder bei einer Minute. Gibt ein Befehl den Abgleich auf, bucht er die Meldung gleich mit
// (`reported_at`), denn er gibt den Fehler selbst aus; ein vom Takt aufgegebener Abgleich wartet auf dessen Meldung.

export interface VoiceAgentSyncDeps {
  readonly admin: VoiceAgentAdmin;
  // Ursprung des Servers, den die KI für Funktionen und Ereignisse ruft.
  readonly serverBaseUrl: string;
  readonly autoPublish: VoiceAutoPublish;
  readonly now: () => Date;
  // Zufälliges Token der Sperre.
  readonly newLeaseToken: () => string;
  // Der Notfall-Agent je Restaurant: eigener Port beim Anbieter und die zweite Nummer des Restaurants. Ohne diesen Teil
  // gibt es nur den Bestell-Agenten.
  readonly fallback?: VoiceFallbackSyncDeps;
}

export interface VoiceFallbackSyncDeps {
  readonly admin: VoiceFallbackAgentAdmin;
  readonly readTransferNumber: ReadTransferNumber;
}

export interface SyncVoiceAgentOptions {
  // `command`: von Hand angestoßen; holt einen aufgegebenen Abgleich zurück und veröffentlicht nie. `automatic`: vom Takt.
  readonly trigger: SyncTrigger;
}

export type SyncTrigger = 'command' | 'automatic';

// Bauwerte (änderbar): Sperre 5 min, Frist zum Schreiben 2 min, Rückzug 1/2/4/8/16 min, nach 6 Versuchen aufgegeben.
const LEASE_SECONDS = 300;
const WRITE_DEADLINE_SECONDS = 120;
const MAX_ATTEMPTS = 6;
const FIRST_DELAY_SECONDS = 60;

// Fehler, die Warten nicht behebt: Der Abgleich gibt sofort auf, bis ein Mensch nachsieht und der Befehl ihn zurückholt.
// `not_found`: Agent oder Ablauf sind beim Anbieter nicht mehr da.
const FINAL_ERRORS: ReadonlySet<VoiceAgentSyncError> = new Set([
  'setup_rejected',
  'unauthorized',
  'invalid_request',
  'live_flow_shared',
  'not_found',
]);

// Fehler einer Gegenprobe, die nichts über den Entwurf sagen: Er bleibt, wie er gebucht ist. Gilt für das
// Veröffentlichen per Befehl und für das nachgeholte automatische gleich.
export const TRANSIENT_READ_ERRORS: ReadonlySet<VoiceAgentAdminError> = new Set([
  'timeout',
  'network',
  'rate_limited',
  'server_error',
]);

export const TENANT = sql`current_setting('app.tenant_id')::uuid`;

export const at = (date: Date) => sql`${date.toISOString()}::timestamptz`;

// Nur die Abgleich-Stände der Agenten einer Rolle: Jede Rolle hat ihren eigenen Takt und bucht nur ihren Stand, nie den
// der anderen (ADR 0068). Der Agent kann widerrufen sein; sein Stand gehört trotzdem noch seiner Rolle.
export const rowsOfRole = (role: VoiceAgentRole) =>
  sql`voice_agent_id in (select id from voice_agents where tenant_id = ${TENANT} and role = ${role})`;

// Der Meldecode einer Rolle: Der Bestell-Agent meldet unverändert, der Notfall-Agent mit dem Präfix `fallback_`.
export type RoleCode = (name: string) => string;

export const roleCode =
  (role: VoiceAgentRole): RoleCode =>
  (name) =>
    role === 'fallback' ? `fallback_${name}` : name;

// Was eine Rolle für den Abgleich ausmacht (ADR 0068): der Agent beim Anbieter, wie seine Spezifikation gelesen wird
// und wie ihr Fingerabdruck entsteht. Anlegen, Abgleich, Veröffentlichen und Drift laufen über diese Bindung; so gleichen
// sie jede Rolle gleich und doch unabhängig ab. `S` ist die Beschreibung des Agenten (`AgentSpec` bzw.
// `FallbackAgentSpec`).
export interface AgentRoleBinding<S = AgentSpec> {
  readonly role: VoiceAgentRole;
  readonly admin: VoiceAgentAdmin<S>;
  // Die Spezifikation von jetzt, oder `spec_invalid`, wenn sie sich aus Profil und Kontext nicht bauen lässt.
  readSpecOrInvalid(tx: Tx): Promise<S | 'spec_invalid'>;
  fingerprint(spec: S): AgentSpecFingerprint;
  frameFingerprint(spec: S): AgentSpecFingerprint;
}

// Das Feld eines gelungenen Ergebnisses, wenn die Namen der Karte nicht in die Anweisungen passen; sonst nichts.
export const menuNamesLeftOutOf = <S>(
  binding: AgentRoleBinding<S>,
  spec: S,
): { readonly menu_names_left_out?: true } =>
  binding.admin.menuNamesLeftOut(spec) ? { menu_names_left_out: true } : {};

// Fängt eine ungültige Spezifikation als Ergebnis ab; jeder andere Fehler bleibt ein Wurf.
async function readSpecOrInvalid<S>(read: () => Promise<S>): Promise<S | 'spec_invalid'> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AgentSpecInvalidError) return 'spec_invalid';
    throw error;
  }
}

// Die Bindung des Bestell-Agenten aus den Abhängigkeiten.
export function orderBinding(deps: VoiceAgentSyncDeps): AgentRoleBinding<AgentSpec> {
  return {
    role: 'order',
    admin: deps.admin,
    readSpecOrInvalid: (tx) =>
      readSpecOrInvalid(() =>
        readAgentSpec(tx, {
          role: 'order',
          templateVersion: deps.admin.templateVersion,
          serverBaseUrl: deps.serverBaseUrl,
        }),
      ),
    fingerprint: agentSpecFingerprint,
    frameFingerprint: agentSpecFrameFingerprint,
  };
}

// Die Bindung des Notfall-Agenten; `undefined`, solange die Abhängigkeiten keinen Notfall-Teil tragen.
export function fallbackBinding(
  deps: VoiceAgentSyncDeps,
): AgentRoleBinding<FallbackAgentSpec> | undefined {
  const fallback = deps.fallback;
  if (fallback === undefined) return undefined;
  return {
    role: 'fallback',
    admin: fallback.admin,
    readSpecOrInvalid: (tx) =>
      readSpecOrInvalid(() =>
        readFallbackAgentSpec(tx, {
          templateVersion: fallback.admin.templateVersion,
          serverBaseUrl: deps.serverBaseUrl,
          readTransferNumber: fallback.readTransferNumber,
        }),
      ),
    fingerprint: fallbackAgentSpecFingerprint,
    frameFingerprint: fallbackAgentSpecFrameFingerprint,
  };
}

export interface ActiveAgent {
  readonly id: string;
  readonly provider_agent_id: string;
}

export type SyncRow = {
  readonly id: string;
  readonly provider_flow_id: string;
  readonly draft_version: number;
  readonly template_version: number;
  readonly desired_fingerprint: string;
  readonly synced_fingerprint: string | null;
  readonly published_version: number | null;
  readonly published_fingerprint: string | null;
  readonly published_template_version: number | null;
  readonly published_frame_fingerprint: string | null;
  // Es gilt eine per Befehl wiederhergestellte frühere Fassung (`restoreVoiceAgent`).
  readonly rolled_back: boolean;
  readonly status: VoiceAgentSyncStatus;
  readonly change_seq: string;
  readonly attempts: number;
  readonly leased: boolean;
};

const SYNC_COLUMNS = sql`id, provider_flow_id, draft_version, template_version, desired_fingerprint,
  synced_fingerprint, published_version, published_fingerprint, published_template_version,
  published_frame_fingerprint, ${ROLLED_BACK} as rolled_back, status, change_seq::text as change_seq, attempts`;

// Die Spezifikation von jetzt, oder `spec_invalid`, wenn sie sich aus Profil und Kontext nicht bauen lässt.
export function specOrInvalid<S>(
  tx: Tx,
  binding: AgentRoleBinding<S>,
): Promise<S | 'spec_invalid'> {
  return binding.readSpecOrInvalid(tx);
}

// Der Fingerabdruck der Einrichtung von jetzt; `undefined`, wenn sie sich aus Profil und Kontext nicht bauen lässt.
export async function currentFingerprint<S>(
  tx: Tx,
  binding: AgentRoleBinding<S>,
): Promise<string | undefined> {
  const spec = await specOrInvalid(tx, binding);
  return spec === 'spec_invalid' ? undefined : binding.fingerprint(spec);
}

// Wann ein Übergang nach `failed` als gemeldet gilt: Der Befehl gibt den Fehler selbst aus, also jetzt; im Takt erst,
// wenn dessen Meldung übergeben ist.
export const reportedAtOnFailure = (trigger: SyncTrigger, now: Date) =>
  trigger === 'command' ? at(now) : sql`null`;

// Aus Profil und Karte lässt sich keine Einrichtung bauen: sofort aufgegeben, ohne den Anbieter. Warten behebt das nicht;
// erst eine Korrektur und der Befehl holen den Abgleich zurück. Der Entwurf beim Anbieter bleibt, wie er gebucht ist.
export async function bookSpecInvalid(
  tx: Tx,
  rowId: string,
  trigger: SyncTrigger,
  now: Date,
): Promise<void> {
  await tx.execute(
    sql`update voice_agent_syncs
           set status = 'failed', last_error_code = 'spec_invalid', next_attempt_at = null,
               reported_at = ${reportedAtOnFailure(trigger, now)}, lease_until = null, lease_token = null,
               hold_count = 0, updated_at = ${at(now)}
         where tenant_id = ${TENANT} and id = ${rowId}`,
  );
}

export async function activeAgent(
  tx: Tx,
  binding: AgentRoleBinding<unknown>,
): Promise<ActiveAgent | undefined> {
  const res = await tx.execute<{ id: string; provider_agent_id: string }>(
    sql`select id, provider_agent_id from voice_agents
         where tenant_id = ${TENANT} and provider = ${binding.admin.provider} and role = ${binding.role}
           and revoked_at is null`,
  );
  return res.rows[0];
}

type Locked =
  | { readonly kind: 'locked'; readonly agent: ActiveAgent; readonly row: SyncRow }
  | { readonly kind: 'refused'; readonly error: 'no_agent' | 'not_managed' | 'busy' };

// Teil 1, Anfang: der Stand des aktiven Agenten, gesperrt für diese Transaktion. Hält eine andere Transaktion ihn
// gerade oder gehört die Sperre mit Ablauf einem anderen Lauf, ist das `busy`; gewartet wird nie.
export async function lockSyncRow(
  tx: Tx,
  binding: AgentRoleBinding<unknown>,
  now: Date,
): Promise<Locked> {
  const agent = await activeAgent(tx, binding);
  if (agent === undefined) return { kind: 'refused', error: 'no_agent' };
  const res = await tx.execute<SyncRow>(
    sql`select ${SYNC_COLUMNS}, (lease_token is not null and lease_until > ${at(now)}) as leased
          from voice_agent_syncs
         where tenant_id = ${TENANT} and voice_agent_id = ${agent.id}
         for update skip locked`,
  );
  const row = res.rows[0];
  if (row === undefined) {
    const exists = await tx.execute(
      sql`select 1 from voice_agent_syncs where tenant_id = ${TENANT} and voice_agent_id = ${agent.id}`,
    );
    return { kind: 'refused', error: exists.rows.length > 0 ? 'busy' : 'not_managed' };
  }
  if (row.leased) return { kind: 'refused', error: 'busy' };
  // Erst unter der Sperre lesen: Die sperrende Abfrage sieht die andere Tabelle noch so, wie sie vor einem Rückweg war,
  // der gerade eben abschloss, und der Takt schaltete die zurückgenommene Fassung wieder live.
  const fresh = await tx.execute<{ rolled_back: boolean }>(
    sql`select ${ROLLED_BACK} as rolled_back from voice_agent_syncs
         where tenant_id = ${TENANT} and id = ${row.id}`,
  );
  return {
    kind: 'locked',
    agent,
    row: { ...row, rolled_back: fresh.rows[0]?.rolled_back ?? row.rolled_back },
  };
}

export async function takeLease(tx: Tx, rowId: string, token: string, now: Date): Promise<void> {
  await tx.execute(
    sql`update voice_agent_syncs
           set lease_token = ${token}, lease_until = ${at(new Date(now.getTime() + LEASE_SECONDS * 1000))},
               updated_at = ${at(now)}
         where tenant_id = ${TENANT} and id = ${rowId}`,
  );
}

// Teil 3, Anfang: der Stand nur, wenn die Sperre noch diesem Lauf gehört.
export async function reclaim(tx: Tx, rowId: string, token: string): Promise<SyncRow | undefined> {
  const res = await tx.execute<SyncRow>(
    sql`select ${SYNC_COLUMNS}, true as leased from voice_agent_syncs
         where tenant_id = ${TENANT} and id = ${rowId} and lease_token = ${token}
         for update`,
  );
  return res.rows[0];
}

// Sperre freigeben, sonst nichts: nach einem Fehler, der nichts über den Entwurf sagt.
export async function releaseLease(tx: Tx, rowId: string, token: string, now: Date): Promise<void> {
  await tx.execute(
    sql`update voice_agent_syncs set lease_until = null, lease_token = null, updated_at = ${at(now)}
         where tenant_id = ${TENANT} and id = ${rowId} and lease_token = ${token}`,
  );
}

export const refOf = (agent: ActiveAgent, row: SyncRow): VoiceAgentRef => ({
  agentId: agent.provider_agent_id,
  flowId: row.provider_flow_id,
});

export type SyncBackoff =
  { readonly next: 'retry'; readonly delaySeconds: number } | { readonly next: 'failed' };

// Nach dem wievielten gescheiterten Versuch in Folge es weitergeht: erneut nach einer Wartezeit in Sekunden, oder
// aufgegeben.
export function syncBackoff(attempts: number): SyncBackoff {
  if (attempts >= MAX_ATTEMPTS) return { next: 'failed' };
  return { next: 'retry', delaySeconds: FIRST_DELAY_SECONDS * 2 ** (Math.max(attempts, 1) - 1) };
}

// Wie `syncBackoff`, aber nach einem Fehler, den Warten nicht behebt, sofort aufgegeben.
export function syncBackoffAfter(attempts: number, code: VoiceAgentSyncError): SyncBackoff {
  return FINAL_ERRORS.has(code) ? { next: 'failed' } : syncBackoff(attempts);
}

// Ein Fehler des Anbieters nach außen: Code, HTTP-Status und ob er die Änderung trotzdem ausgeführt haben kann.
export function providerError(failure: VoiceAgentAdminFailure) {
  return {
    ok: false,
    error: 'provider_error',
    code: failure.error,
    ...(failure.httpStatus === undefined ? {} : { http_status: failure.httpStatus }),
  } as const;
}

export const uncertainOf = (failure: VoiceAgentAdminFailure) =>
  failure.uncertain === true ? { uncertain: true as const } : {};

interface FailureBooking {
  readonly attempts: number;
  readonly failed: boolean;
  readonly nextAttempt: Date | null;
}

// Ein gescheiterter Versuch nach `attempts` früheren: zählen und Rückzug setzen oder aufgeben.
export function failureBooking(
  attempts: number,
  code: VoiceAgentSyncError,
  now: Date,
): FailureBooking {
  const counted = attempts + 1;
  const backoff = syncBackoffAfter(counted, code);
  return {
    attempts: counted,
    failed: backoff.next === 'failed',
    nextAttempt:
      backoff.next === 'retry' ? new Date(now.getTime() + backoff.delaySeconds * 1000) : null,
  };
}

// Ein Fehler des Anbieters und wann er kam; ab dann zählt der Rückzug.
export interface ProviderFailureAt {
  readonly code: VoiceAgentAdminError;
  readonly at: Date;
}

// Fehler beim Schreiben buchen: Der Entwurf beim Anbieter bleibt unbekannt, der Versuch zählt, die Sperre fällt. `now`
// ist die Zeit des Laufs, mit der er bucht.
export async function bookWriteFailure(
  tx: Tx,
  row: SyncRow,
  failure: ProviderFailureAt,
  trigger: SyncTrigger,
  now: Date,
): Promise<'pending' | 'failed'> {
  const { code } = failure;
  const booking = failureBooking(row.attempts, code, failure.at);
  const status = booking.failed ? 'failed' : 'pending';
  await tx.execute(
    sql`update voice_agent_syncs
           set synced_fingerprint = null, attempts = ${booking.attempts}, last_error_code = ${code},
               next_attempt_at = ${booking.nextAttempt?.toISOString() ?? null}::timestamptz,
               status = ${status},
               pending_since = coalesce(pending_since, ${at(now)}),
               reported_at = ${booking.failed ? reportedAtOnFailure(trigger, now) : sql`reported_at`},
               lease_until = null, lease_token = null, hold_count = 0, updated_at = ${at(now)}
         where tenant_id = ${TENANT} and id = ${row.id}`,
  );
  return status;
}

// Veröffentlicht buchen: Version, Fingerabdruck, Vorlage und Rahmen des abgeglichenen Entwurfs; Versuche und Fehler
// zurück, Sperre frei. `settle`: Der Abgleich legt dazu den Status fest — `synced`, oder `pending`, wenn während des
// Veröffentlichens eine Änderung kam. Ohne `settle` bleibt der Status, wie er ist.
export async function bookPublished(
  tx: Tx,
  row: SyncRow,
  frameFingerprint: string,
  now: Date,
  settle?: 'synced' | 'pending',
): Promise<void> {
  const state =
    settle === undefined
      ? sql``
      : settle === 'synced'
        ? sql`, status = 'synced', checked_at = ${at(now)}, pending_since = null`
        : sql`, status = 'pending', checked_at = ${at(now)},
              pending_since = coalesce(pending_since, ${at(now)})`;
  await keepBookedVersion(tx, row.id);
  await tx.execute(
    sql`update voice_agent_syncs
           set published_version = ${row.draft_version}, published_fingerprint = ${row.synced_fingerprint},
               published_template_version = ${row.template_version},
               published_frame_fingerprint = ${frameFingerprint}, published_at = ${at(now)},
               live_pending_since = null,
               attempts = 0, last_error_code = null, next_attempt_at = null,
               lease_until = null, lease_token = null, hold_count = 0, updated_at = ${at(now)}
               ${state}
         where tenant_id = ${TENANT} and id = ${row.id}`,
  );
  await keepBookedVersion(tx, row.id);
}

export const deadlineOf = (start: Date): number => start.getTime() + WRITE_DEADLINE_SECONDS * 1000;

// Veröffentlichen, aber nur vor Ablauf der Frist.
export async function publishBefore<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  ref: VoiceAgentRef,
  version: number,
  deadlineMs: number,
): ReturnType<VoiceAgentAdmin<S>['publish']> {
  if (deps.now().getTime() >= deadlineMs) return { ok: false, error: 'timeout' };
  return binding.admin.publish(ref, version);
}

// Wirft der Anbieter-Teil, gibt der Lauf seine Sperre frei, statt sie bis zum Ablauf zu halten: So hält der Takt das
// Restaurant mit seinem Rückzug zurück. Scheitert auch die Freigabe, bleibt der ursprüngliche Fehler der geworfene; die
// Sperre läuft dann von selbst ab.
export async function releasedOnThrow<T>(
  scope: TenantScope,
  rowId: string,
  token: string,
  now: Date,
  call: () => Promise<T>,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    try {
      await scope.transaction((tx) => releaseLease(tx, rowId, token, now));
    } catch {
      // Der Fehler der Freigabe stammt fast immer von derselben Ursache; er verdrängt den ursprünglichen nicht.
      throw error;
    }
    throw error;
  }
}

// Was der Takt bucht, wenn ein Lauf nichts abgleicht: Rückzug, Versuch ohne Agent, Erinnerung und Meldung.

// Code einer Erinnerung an einen aufgegebenen Abgleich, für den kein Fehler gebucht ist.
const FAILED_WITHOUT_CODE = 'failed_without_code';

// Rückzug für einen Lauf, der nichts gebucht hat: 1, 2, 4, 8, 16 Minuten und dann je 16, gezählt in `hold_count`, das
// jede Buchung eines Laufs zurücksetzt; ein Versuch zählt nicht. `now` ist die Zeit, zu der der Lauf scheiterte; die
// letzte Buchung rückt dabei nie zurück. Eine Zeile, die gerade eine Transaktion hält oder deren Sperre ein anderer Lauf
// noch hält, bleibt unberührt.
export async function holdBack(tx: Tx, now: Date, role: VoiceAgentRole): Promise<void> {
  await tx.execute(
    sql`update voice_agent_syncs
           set next_attempt_at = ${at(now)} + '1 minute'::interval * power(2, least(hold_count, 4)),
               hold_count = hold_count + 1,
               updated_at = greatest(updated_at, ${at(now)})
         where tenant_id = ${TENANT}
           and id in (select id from voice_agent_syncs
                       where tenant_id = ${TENANT} and status in ('pending', 'synced', 'failed')
                         and ${rowsOfRole(role)}
                         and (lease_until is null or lease_until <= ${at(now)})
                         for update skip locked)`,
  );
}

// Kein aktiver Agent, oder einer ohne Abgleich-Stand: Das behebt nur ein Mensch. Es zählt wie ein gescheiterter Versuch
// an jedem offenen Stand des Restaurants, mit demselben Rückzug, und gibt nach dem sechsten mit diesem Code auf; eine
// abgelaufene Sperre fällt dabei. Ist kein Stand mehr offen, aber einer aufgegeben, ist das die tägliche Erinnerung;
// bucht der Lauf sonst nichts, hält er das Restaurant zurück.
export async function countSetupAttempt(
  scope: TenantScope,
  error: 'no_agent' | 'not_managed',
  now: Date,
  role: VoiceAgentRole,
  code: RoleCode,
): Promise<TimerTenantResult> {
  const counted = await scope.transaction(async (tx) => {
    const res = await tx.execute<{ id: string; attempts: number }>(
      sql`select id, attempts from voice_agent_syncs
           where tenant_id = ${TENANT} and status in ('pending', 'synced') and ${rowsOfRole(role)}
             and (lease_until is null or lease_until <= ${at(now)})
             for update skip locked`,
    );
    let gaveUp = false;
    for (const row of res.rows) {
      const booking = failureBooking(row.attempts, error, now);
      gaveUp ||= booking.failed;
      await tx.execute(
        sql`update voice_agent_syncs
               set attempts = ${booking.attempts}, last_error_code = ${error},
                   next_attempt_at = ${booking.nextAttempt?.toISOString() ?? null}::timestamptz,
                   status = ${booking.failed ? 'failed' : sql`status`},
                   lease_until = null, lease_token = null,
                   reported_at = null, hold_count = 0, updated_at = ${at(now)}
             where tenant_id = ${TENANT} and id = ${row.id}`,
      );
    }
    const failed = await tx.execute(
      sql`select 1 from voice_agent_syncs
           where tenant_id = ${TENANT} and status = 'failed' and ${rowsOfRole(role)}`,
    );
    return { rows: res.rows.length, gaveUp, failed: failed.rows.length > 0 };
  });
  if (counted.gaveUp) {
    return { notices: [{ code: code(error) }], afterNotices: () => bookReported(scope, now, role) };
  }
  if (counted.rows > 0) return { logs: [{ level: 'warn', code: code(error) }] };
  if (counted.failed) return remindFailed(scope, now, role, code);
  await scope.transaction((tx) => holdBack(tx, now, role));
  return { logs: [{ level: 'warn', code: code(error) }] };
}

// Nur, was dieser Lauf aufgegeben oder erinnert hat: Hat inzwischen ein Befehl den Stand zurückgeholt und erneut
// aufgegeben, ist dessen Fehler neuer als der Lauf und gilt nicht als von ihm gemeldet. Die Meldung ist eine Buchung des
// Laufs; ein Rückzug davor zählt danach nicht weiter.
export async function bookReported(
  scope: TenantScope,
  now: Date,
  role: VoiceAgentRole,
): Promise<void> {
  await scope.transaction((tx) =>
    tx.execute(
      sql`update voice_agent_syncs set reported_at = ${at(now)}, hold_count = 0
           where tenant_id = ${TENANT} and status = 'failed' and ${rowsOfRole(role)}
             and updated_at <= ${at(now)}`,
    ),
  );
}

// Erinnerung an einen aufgegebenen Abgleich, ohne den Anbieter zu rufen: der zuletzt gebuchte Code, sonst ein fester.
export async function remindFailed(
  scope: TenantScope,
  now: Date,
  role: VoiceAgentRole,
  code: RoleCode,
): Promise<TimerTenantResult> {
  const rows = await scope.transaction(async (tx) => {
    const res = await tx.execute<{ last_error_code: string | null }>(
      sql`select last_error_code from voice_agent_syncs
           where tenant_id = ${TENANT} and status = 'failed' and ${rowsOfRole(role)}`,
    );
    return res.rows;
  });
  return {
    notices: rows.map((row) => ({ code: code(row.last_error_code ?? FAILED_WITHOUT_CODE) })),
    afterNotices: () => bookReported(scope, now, role),
  };
}
