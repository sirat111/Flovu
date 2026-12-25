import type { ModuleTimer, TenantScope, TimerTenantResult } from '@fluvo/core';
import { listTenantsWithDueVoiceDrift, sql, type Tx } from '@fluvo/db';
import type { VoiceAgentAdminError, VoiceAgentRole } from '@fluvo/schemas';
import type { VoiceAgentRef } from './agent-admin.js';
import { reachedNewOverdueStep } from './overdue.js';
import { ROLLED_BACK } from './publications.js';
import {
  activeAgent,
  at,
  fallbackBinding,
  orderBinding,
  roleCode,
  rowsOfRole,
  specOrInvalid,
  TENANT,
  type AgentRoleBinding,
  type RoleCode,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Taeglicher Drift-Abgleich (ADR 0068): Ist beim Anbieter noch live, was fluvo veroeffentlicht hat? Handarbeit im
// Dashboard oder eine fremd veroeffentlichte Version faengt der Abgleich bei Kartenaenderung nicht, weil er nur den
// lokalen Fingerabdruck vergleicht. Je Restaurant: in einer Transaktion Stand und Soll-Stand lesen (wie der Abgleich ihn
// bildet), ausserhalb jeder Transaktion die veroeffentlichte Version beim Anbieter pruefen, dann buchen, wann geprueft
// wurde. Zurueckgelesen wird nur, wenn die veroeffentlichte Fassung der abgeglichenen und dem Soll von jetzt entspricht;
// sonst steht ein Veroeffentlichen oder ein Abgleich aus, und der Vergleich saehe eine Abweichung, die keine ist. Gilt
// eine per Befehl wiederhergestellte fruehere Fassung, weicht sie gewollt ab: Geprueft wird dann nur, ob der Anbieter sie
// noch als veroeffentlicht fuehrt.
// Eine Abweichung geht nur an den Meldeweg; repariert oder veroeffentlicht wird nichts (repariert wird per Befehl).
//
// Die Pruefung des Tages gilt als abgeschlossen (`live_checked_at`), wenn der Anbieter geantwortet hat, wenn ein
// Veroeffentlichen aussteht, wenn sich die Einrichtung nicht bauen laesst, wenn kein passender aktiver Agent da ist und
// nach einem Wurf: So belegt kein Restaurant dauerhaft einen Platz. Steht das Veroeffentlichen seit einem Tag aus
// (`live_pending_since`), meldet jeder Tageslauf `publish_pending_stale`; gilt so lange eine wiederhergestellte Fassung,
// `restored_version_stale`. Ein Fehler, den Warten behebt (auch
// Drosselung), haelt das Restaurant eine Stunde zurueck (`live_retry_at`), damit gestoerte Restaurants die uebrigen
// nicht verdraengen; ist die letzte abgeschlossene Pruefung (ohne eine: das Veroeffentlichen) 48 Stunden alt, meldet
// `drift_overdue`, danach je weiteren Tag einmal.

export const DRIFT_TIMER = 'voice_drift';
export const FALLBACK_DRIFT_TIMER = 'voice_fallback_drift';

// Bauwerte (aenderbar): alle 60 Sekunden hoechstens 3 Restaurants; je Restaurant einmal am Tag (Rundblick).
const DRIFT_INTERVAL_MS = 60_000;
const DRIFT_TENANTS_PER_PASS = 3;

// Fehler, die Warten behebt: nur im Log, nichts als geprueft gebucht, nach `RETRY_AFTER_MS` wieder dran; Drosselung
// beendet zudem den Durchlauf. Jeder andere Fehler und jede Abweichung geht an den Meldeweg und gilt als Pruefung des
// Tages.
const PASSING_ERRORS: ReadonlySet<VoiceAgentAdminError> = new Set([
  'timeout',
  'network',
  'server_error',
  'rate_limited',
]);
const RETRY_AFTER_MS = 3_600_000;
// Ab diesem Alter der letzten abgeschlossenen Pruefung meldet ein aufgehaltener Abgleich `drift_overdue`, danach je
// weiteres Intervall einmal.
const OVERDUE_AFTER_MS = 48 * 3_600_000;
const OVERDUE_EVERY_MS = 24 * 3_600_000;
// So lange darf ein Veroeffentlichen ausstehen, bevor der Tageslauf es meldet.
const PENDING_STALE_MS = 24 * 3_600_000;

// Restaurants mit faelligem Drift-Abgleich ihres Agenten der Rolle, hoechstens `limit`, das am laengsten faellige zuerst.
export type ListDueVoiceDriftTenants = (
  now: Date,
  role: VoiceAgentRole,
  limit: number,
) => Promise<readonly string[]>;

export interface VoiceDriftTimerOptions {
  readonly deps: VoiceAgentSyncDeps;
  // Vorgabe: `listTenantsWithDueVoiceDrift` aus `@fluvo/db`.
  readonly listDueTenants?: ListDueVoiceDriftTenants;
}

// Je Rolle ein eigener Drift-Takt (ADR 0068): Bestell-Agent `voice_drift`, Notfall-Agent `voice_fallback_drift`. Jeder
// fragt nur nach seiner Rolle, prueft nur sie und bucht nur ihren Stand; so beruehren Wurf, voruebergehender Fehler und
// Drosselung der einen Rolle die andere nicht. Der Notfall-Agent meldet mit dem Praefix `fallback_`.
export function driftTimer(options: VoiceDriftTimerOptions, role: VoiceAgentRole): ModuleTimer {
  const listDue = options.listDueTenants ?? listTenantsWithDueVoiceDrift;
  return {
    name: role === 'fallback' ? FALLBACK_DRIFT_TIMER : DRIFT_TIMER,
    intervalMs: DRIFT_INTERVAL_MS,
    listTenants: (now) => listDue(now, role, DRIFT_TENANTS_PER_PASS),
    runTenant: (scope, now) => checkDriftInScope(scope, options.deps, role, now),
    // Ein Wurf zaehlt als Pruefung des Tages, damit das Restaurant die uebrigen nicht verdraengt; gemeldet wird er vom
    // Durchlauf. Gebucht wird nur der Stand der eigenen Rolle.
    onRunFailed: async (scope, now) => {
      await scope.transaction((tx) =>
        bookLiveChecked(tx, undefined, undefined, now, undefined, role),
      );
    },
  };
}

type LiveRow = {
  readonly id: string;
  readonly provider_flow_id: string;
  readonly status: string;
  readonly published_version: number | null;
  readonly published_fingerprint: string | null;
  readonly synced_fingerprint: string | null;
  readonly rolled_back: boolean;
  // Als Millisekunden, nicht als Zeitstempel: Rohe Abfragen liefern Zeitstempel als Text.
  readonly last_checked_ms: number | null;
  readonly retry_ms: number | null;
  readonly pending_ms: number | null;
};

type Start<S> =
  | { readonly kind: 'none' }
  | { readonly kind: 'spec_invalid' }
  | {
      readonly kind: 'pending';
      readonly rowId: string;
      readonly version: number;
      readonly pendingSince: Date | null;
    }
  | {
      readonly kind: 'check';
      readonly rowId: string;
      readonly ref: VoiceAgentRef;
      readonly version: number;
      readonly spec: S;
      // Die letzte abgeschlossene Pruefung, ohne eine das Veroeffentlichen.
      readonly lastChecked: Date;
      // Der vorige Lauf nach einem Fehler, den Warten behebt.
      readonly lastRetry: Date | null;
      // Es gilt eine per Befehl wiederhergestellte Fassung: Sie weicht gewollt vom Soll ab; geprueft wird nur, ob der
      // Anbieter sie noch als veroeffentlicht fuehrt. `since`: seit dem Rueckweg.
      readonly restored: { readonly since: Date | null } | undefined;
    };

const dateOf = (ms: number | null): Date | null => (ms === null ? null : new Date(ms));

// Die Pruefung des Tages ist abgeschlossen: nur am Stand dieses Laufs und nur, solange dieselbe Version
// veroeffentlicht ist. Ohne Zeile (nach einem Wurf, ohne passenden Agenten) jeder offene Stand des Restaurants.
// `pending`: Ein Veroeffentlichen steht aus (seit dem ersten solchen Lauf), sonst nicht. `updated_at` bleibt: Er steuert
// den Abgleich.
async function bookLiveChecked(
  tx: Tx,
  rowId: string | undefined,
  version: number | undefined,
  now: Date,
  pending: boolean | undefined,
  role: VoiceAgentRole,
): Promise<void> {
  const which =
    rowId === undefined || version === undefined
      ? sql`status = 'synced' and ${rowsOfRole(role)}`
      : sql`id = ${rowId} and published_version = ${version}`;
  const pendingSince =
    pending === undefined
      ? sql`live_pending_since`
      : pending
        ? sql`coalesce(live_pending_since, ${at(now)})`
        : sql`null`;
  await tx.execute(
    sql`update voice_agent_syncs
           set live_checked_at = ${at(now)}, live_retry_at = null, live_pending_since = ${pendingSince}
         where tenant_id = ${TENANT} and ${which}`,
  );
}

// Nach einem Fehler, den Warten behebt: nichts als geprueft buchen, erst nach `RETRY_AFTER_MS` wieder dran. Der Stand
// gehoert ueber `id` und `published_version` schon genau einer Rolle.
async function holdBack(tx: Tx, rowId: string, version: number, now: Date): Promise<void> {
  const retryAt = new Date(now.getTime() + RETRY_AFTER_MS);
  await tx.execute(
    sql`update voice_agent_syncs set live_retry_at = ${at(retryAt)}
         where tenant_id = ${TENANT} and id = ${rowId} and published_version = ${version}`,
  );
}

async function readStart<S>(tx: Tx, binding: AgentRoleBinding<S>, now: Date): Promise<Start<S>> {
  const agent = await activeAgent(tx, binding);
  const res =
    agent === undefined
      ? undefined
      : await tx.execute<LiveRow>(
          sql`select id, provider_flow_id, status, published_version, published_fingerprint, synced_fingerprint,
                     ${ROLLED_BACK} as rolled_back,
                     (extract(epoch from coalesce(live_checked_at, published_at)) * 1000)::float8
                       as last_checked_ms,
                     (extract(epoch from live_retry_at) * 1000)::float8 as retry_ms,
                     (extract(epoch from live_pending_since) * 1000)::float8 as pending_ms
                from voice_agent_syncs where tenant_id = ${TENANT} and voice_agent_id = ${agent.id}`,
        );
  const row = res?.rows[0];
  if (
    agent === undefined ||
    row === undefined ||
    row.status !== 'synced' ||
    row.published_version === null
  ) {
    // Was der Rundblick fand, gehoert keinem aktiven Agenten dieser Rolle: Nur die Zeilen dieser Rolle gelten als
    // geprueft, damit sie keinen Platz belegen; der Stand der anderen Rolle bleibt unberuehrt.
    await bookLiveChecked(tx, undefined, undefined, now, undefined, binding.role);
    return { kind: 'none' };
  }
  const spec = await specOrInvalid(tx, binding);
  if (spec === 'spec_invalid') {
    // Das meldet der Abgleich; hier zaehlt es als Pruefung des Tages.
    await bookLiveChecked(tx, row.id, row.published_version, now, undefined, binding.role);
    return { kind: 'spec_invalid' };
  }
  const outOfDate =
    row.published_fingerprint !== row.synced_fingerprint ||
    binding.fingerprint(spec) !== row.published_fingerprint;
  if (outOfDate && !row.rolled_back) {
    return {
      kind: 'pending',
      rowId: row.id,
      version: row.published_version,
      pendingSince: dateOf(row.pending_ms),
    };
  }
  return {
    kind: 'check',
    rowId: row.id,
    ref: { agentId: agent.provider_agent_id, flowId: row.provider_flow_id },
    version: row.published_version,
    spec,
    lastChecked: dateOf(row.last_checked_ms) ?? now,
    lastRetry: row.retry_ms === null ? null : new Date(row.retry_ms - RETRY_AFTER_MS),
    restored: row.rolled_back ? { since: dateOf(row.pending_ms) } : undefined,
  };
}

const pendingForADay = (since: Date | null, now: Date): boolean =>
  since !== null && now.getTime() - since.getTime() >= PENDING_STALE_MS;

// Ein Veroeffentlichen steht aus: kein Anruf beim Anbieter. Steht es seit einem Tag aus, geht das an den Meldeweg; der
// Tageslauf meldet so einmal am Tag.
function pendingPublish(
  scope: TenantScope,
  start: Extract<Start<unknown>, { readonly kind: 'pending' }>,
  now: Date,
  role: VoiceAgentRole,
  code: RoleCode,
): TimerTenantResult {
  return {
    ...(pendingForADay(start.pendingSince, now)
      ? { notices: [{ code: code('publish_pending_stale') }] }
      : {}),
    logs: [{ level: 'info', code: code('drift_skipped_pending') }],
    afterNotices: async () => {
      await scope.transaction((tx) =>
        bookLiveChecked(tx, start.rowId, start.version, now, true, role),
      );
    },
  };
}

// Ein Restaurant im Takt der Rolle, mit der Zeit seines Laufs und ueber den Zugang des Durchlaufs. Geprueft und gebucht
// wird nur der Agent dieser Rolle; der Code traegt beim Notfall-Agenten das Praefix `fallback_`. An den Meldeweg gehen
// nur Code und HTTP-Status.
export function checkDriftInScope(
  scope: TenantScope,
  deps: VoiceAgentSyncDeps,
  role: VoiceAgentRole,
  now: Date,
): Promise<TimerTenantResult> {
  if (role === 'order') return checkDriftForRole(scope, deps, orderBinding(deps), now);
  const fallback = fallbackBinding(deps);
  if (fallback === undefined) {
    throw new Error('checkDriftInScope: fallback role without fallback deps');
  }
  return checkDriftForRole(scope, deps, fallback, now);
}

// Der Drift-Abgleich einer Rolle. Der Meldecode folgt der Rolle: der Bestell-Agent meldet unveraendert, der
// Notfall-Agent mit dem Praefix `fallback_`.
async function checkDriftForRole<S>(
  scope: TenantScope,
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  now: Date,
): Promise<TimerTenantResult> {
  const code = roleCode(binding.role);
  const start = await scope.transaction((tx) => readStart(tx, binding, now));
  if (start.kind === 'none') return { logs: [{ level: 'info', code: code('drift_no_agent') }] };
  if (start.kind === 'spec_invalid')
    return { logs: [{ level: 'info', code: code('spec_invalid') }] };
  if (start.kind === 'pending') return pendingPublish(scope, start, now, binding.role, code);

  const { restored } = start;
  const checked =
    restored === undefined
      ? await binding.admin.checkLive(start.ref, start.version, start.spec)
      : await binding.admin.checkPublished(start.ref, start.version);
  const status =
    !checked.ok && 'httpStatus' in checked && checked.httpStatus !== undefined
      ? { httpStatus: checked.httpStatus }
      : {};
  if (!checked.ok && checked.error !== 'foreign_publish' && PASSING_ERRORS.has(checked.error)) {
    const overdue = reachedNewOverdueStep(
      start.lastChecked,
      start.lastRetry,
      now,
      OVERDUE_AFTER_MS,
      OVERDUE_EVERY_MS,
    );
    return {
      ...(overdue ? { notices: [{ code: code('drift_overdue') }] } : {}),
      logs: [{ level: 'warn', code: code(checked.error), ...status }],
      afterNotices: async () => {
        await scope.transaction((tx) => holdBack(tx, start.rowId, start.version, now));
      },
      ...(checked.error === 'rate_limited' ? { stopPass: true } : {}),
    };
  }

  // Hat inzwischen ein Abgleich eine andere Version veroeffentlicht, sagt das Ergebnis nichts mehr ueber das, was live
  // ist: verwerfen, ohne zu buchen; der naechste Lauf prueft die neue Version.
  const still = await scope.transaction(async (tx) => {
    const res = await tx.execute<{ published_version: number | null; status: string }>(
      sql`select published_version, status from voice_agent_syncs
           where tenant_id = ${TENANT} and id = ${start.rowId}`,
    );
    const row = res.rows[0];
    return row !== undefined && row.status === 'synced' && row.published_version === start.version;
  });
  if (!still) return { logs: [{ level: 'info', code: code('drift_discarded') }] };

  const book = async (): Promise<void> => {
    await scope.transaction((tx) =>
      bookLiveChecked(tx, start.rowId, start.version, now, restored !== undefined, binding.role),
    );
  };
  if (checked.ok) {
    if (restored !== undefined && pendingForADay(restored.since, now)) {
      return { notices: [{ code: code('restored_version_stale') }], afterNotices: book };
    }
    await book();
    return {};
  }
  return { notices: [{ code: code(checked.error), ...status }], afterNotices: book };
}
