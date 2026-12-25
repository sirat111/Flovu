import {
  classifyHandlerError,
  type ModuleTimer,
  type TenantScope,
  type TimerLogInput,
  type TimerNoticeInput,
  type TimerTenantResult,
} from '@fluvo/core';
import { isLockConflict, listTenantsWithDueVoiceCallAudit, sql, type Tx } from '@fluvo/db';
import type { VoiceCallEnded, VoiceCallHistoryEntry, VoiceCallHistoryError } from '@fluvo/schemas';
import type { VoiceCallHistory, VoiceCallHistoryResult } from './call-history.js';
import { endCallDiscardingQuotes, limitCallEndLockWait } from './call-log.js';
import { reachedNewOverdueStep } from './overdue.js';

// Abgleich der Anrufe mit der Anrufliste des Anbieters ([FEST 21]: jede Minute gehoert einem Restaurant). Der Anbieter
// haelt seine Liste nur einen Tag; ging ein Ende-Ereignis verloren, fehlt sonst die Dauer eines Anrufs fuer immer. Je
// Restaurant: eigene Agenten unter `withTenant` lesen, die Liste ausserhalb jeder Transaktion abfragen, dann je Anruf in
// der Transaktion des Restaurants buchen.
//  - Beendet beim Anbieter, eigene Zeile ohne Ende: Ende ueber denselben Weg wie das Ende-Ereignis (Angebote verworfen,
//    `no_order`, ein `ordered` bleibt) und Meldung `end_missing`.
//  - Beendet beim Anbieter, keine Zeile: angelegt mit `no_order`, Meldung `call_missing`.
//  - Wie beim Ende-Ereignis meldet ein so festgehaltenes Ende zusaetzlich `quote_lost` (ein noch gueltiges Angebot ohne
//    Bestellung), `max_duration` und `provider_error` (Grund des Endes).
//  - Beendet, aber ohne Dauer oder Ende: nichts geaendert, Meldung `entry_incomplete`. Einen unlesbaren Eintrag
//    ueberspringt der Adapter; ihre Zahl meldet `entry_invalid`.
//  - Gescheitert beim Anbieter und hier unbekannt oder ohne Ende: nur gezaehlt, Meldung `call_failed` (ein Gast kam womoeglich nicht
//    durch). Ohne Dauer entsteht keine Zeile. In der Stunde Ueberlappung zaehlt derselbe Anruf im naechsten Lauf noch
//    einmal: lieber doppelt gemeldet als einen spaet eingetragenen verpasst.
//  - Die Anruf-ID gehoert einem anderen Restaurant: nichts geaendert, Meldung `foreign_call` (die Minute gehoerte dem
//    falschen Restaurant).
//  - Laesst sich ein Anruf nicht buchen (nicht wegen einer Sperre), bleiben die uebrigen gebucht: Meldung `book_failed`,
//    und das Gepruefte endet vor seinem Beginn, damit der naechste Lauf ihn wieder versucht.
//  - Eigene Zeile ohne Ende, im Zeitraum begonnen (ohne Beginn: im Zeitraum angelegt), die der Anbieter nicht als
//    beendet oder gescheitert fuehrt: nur Meldung `end_unknown`. Ein Anruf dauert beim Anbieter hoechstens 10 Minuten und der Zeitraum
//    endet 15 Minuten vor jetzt: Was dort noch laeuft oder unbekannt ist, hat sein Ende verloren.
//  - Eintraege fremder Agenten werden verworfen, auch wenn der Anbieter sie faelschlich liefert.
// Danach gilt der Zeitraum als geprueft und das Restaurant ist in 6 Stunden wieder dran; gebucht wird erst, wenn die
// Meldungen uebergeben sind. Wird nichts gebucht, ist das Restaurant erst nach 15 Minuten wieder dran. Je Lauf geht
// jeder Code hoechstens einmal an den Meldeweg (der begrenzt alle Meldungen des Servers); wie oft er vorkam, steht in
// einer Logzeile.
//
// Luecken fallen auf: Musste der Zeitraum auf die Aufbewahrung des Anbieters gekuerzt werden (nach Ausfall oder
// Dauerfehler), blieb davor ein nie geprueftes Stueck: einmal `window_gap`. Halten Fehler, die Warten behebt, den
// Abgleich auf, meldet `audit_stale`, sobald das Gepruefte 12 Stunden alt ist, danach je weitere 6 Stunden einmal. Ist
// noch nichts geprueft, zaehlt beides ab dem ersten Lauf (`created_at`).
// Bringt eine gekuerzte Liste keinen Fortschritt, meldet `no_progress`.
//
// `updated_at` ist die Zeit des letzten Laufs, dessen Meldungen uebergeben sind; nur er zaehlt fuer `audit_stale`. Ein
// Wurf haelt zurueck, ohne ihn fortzuschreiben, damit eine verlorene Meldung im naechsten Lauf wiederkommt.
// Restrisiko: Wirft der Meldeweg, nachdem ein Ende schon gebucht ist, geht dessen Meldung (`end_missing`,
// `call_missing` und die Signale dazu) verloren; der naechste Lauf sieht den Anruf als beendet. Gebucht bleibt das Ende,
// denn die Dauer zaehlt mehr als die Meldung.
//
// Meldungen und Logzeilen tragen nur Restaurant, festen Code und HTTP-Status, nie eine Anruf-ID (Regel 8).

export const CALL_AUDIT_TIMER = 'voice_call_audit';

// Bauwerte (aenderbar): alle 60 Sekunden hoechstens 3 Restaurants; je Restaurant alle 6 Stunden, damit jeder Anruf
// mehrmals innerhalb des Tages beim Anbieter liegt.
const AUDIT_INTERVAL_MS = 60_000;
const AUDIT_TENANTS_PER_PASS = 3;
const AUDIT_EVERY_MS = 6 * 3_600_000;
// Nach einem Fehler, der nichts buchen liess, ist das Restaurant erst nach dieser Zeit wieder dran, damit es die
// uebrigen nicht verdraengt.
const RETRY_AFTER_MS = 15 * 60_000;
// Ab diesem Alter des Geprueften meldet ein aufgehaltener Abgleich `audit_stale`, danach je weiteres Intervall einmal.
const STALE_AFTER_MS = 12 * 3_600_000;
const STALE_EVERY_MS = 6 * 3_600_000;
// Der Zeitraum beginnt eine Stunde vor dem zuletzt Geprueften (spaet eingetragene Anrufe) und nie frueher als 24 Stunden
// vor jetzt (laenger haelt der Anbieter nichts); er endet 15 Minuten vor jetzt, damit das Ende-Ereignis zuerst kommt.
const OVERLAP_MS = 3_600_000;
const RETENTION_MS = 24 * 3_600_000;
const SETTLE_MS = 15 * 60_000;
// Ein widerrufener Agent kann noch Anrufe im Zeitraum haben; wie im Rundblick.
const REVOKED_GRACE = '2 days';

// Fehler, die Warten behebt: nur im Log (Drosselung beendet zudem den Durchlauf). Alle uebrigen bleiben ohne Eingriff
// bestehen und gehen an den Meldeweg.
const PASSING_ERRORS: ReadonlySet<VoiceCallHistoryError> = new Set([
  'timeout',
  'network',
  'server_error',
  'rate_limited',
]);

const TENANT = sql`current_setting('app.tenant_id')::uuid`;
const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`;

// Restaurants mit faelligem Abgleich, hoechstens `limit`, das am laengsten faellige zuerst.
export type ListDueVoiceCallAuditTenants = (now: Date, limit: number) => Promise<readonly string[]>;

export interface VoiceCallAuditOptions {
  readonly history: VoiceCallHistory;
  // Vorgabe: `listTenantsWithDueVoiceCallAudit` aus `@fluvo/db`.
  readonly listDueTenants?: ListDueVoiceCallAuditTenants;
}

export function callAuditTimer(options: VoiceCallAuditOptions): ModuleTimer {
  const listDue = options.listDueTenants ?? listTenantsWithDueVoiceCallAudit;
  return {
    name: CALL_AUDIT_TIMER,
    intervalMs: AUDIT_INTERVAL_MS,
    listTenants: (now) => listDue(now, AUDIT_TENANTS_PER_PASS),
    runTenant: (scope, now) => auditCallsInScope(scope, options.history, now),
    // Ein Wurf: nichts als geprueft buchen, aber zurueckhalten. Gemeldet wird er vom Durchlauf.
    onRunFailed: (scope, now) => scope.transaction((tx) => holdBack(tx, now, 'failed')),
  };
}

interface Start {
  readonly agentIds: readonly string[];
  readonly checkedUntil: Date | null;
  // Der letzte Lauf, dessen Meldungen uebergeben sind.
  readonly lastRun: Date | null;
  // Der erste Lauf, der eine Zeile anlegte.
  readonly createdAt: Date | null;
}

async function readStart(tx: Tx, history: VoiceCallHistory, now: Date): Promise<Start> {
  const agents = await tx.execute<{ provider_agent_id: string }>(
    sql`select provider_agent_id from voice_agents
         where tenant_id = ${TENANT} and provider = ${history.provider}
           and (revoked_at is null or revoked_at > ${ts(now)} - ${REVOKED_GRACE}::interval)
         order by provider_agent_id`,
  );
  // Als Millisekunden, nicht als Zeitstempel: Rohe Abfragen liefern Zeitstempel als Text.
  const audit = await tx.execute<{
    checked_until_ms: number | null;
    last_run_ms: number;
    created_ms: number;
  }>(
    sql`select (extract(epoch from checked_until) * 1000)::float8 as checked_until_ms,
               (extract(epoch from updated_at) * 1000)::float8 as last_run_ms,
               (extract(epoch from created_at) * 1000)::float8 as created_ms
          from voice_call_audits where tenant_id = ${TENANT}`,
  );
  const row = audit.rows[0];
  const checkedMs = row?.checked_until_ms ?? null;
  return {
    agentIds: agents.rows.map((agent) => agent.provider_agent_id),
    checkedUntil: checkedMs === null ? null : new Date(checkedMs),
    lastRun: row === undefined ? null : new Date(row.last_run_ms),
    createdAt: row === undefined ? null : new Date(row.created_ms),
  };
}

// Geprueft bis `checkedUntil`, wieder dran um `dueAt`.
async function bookChecked(tx: Tx, checkedUntil: Date, dueAt: Date, now: Date): Promise<void> {
  await tx.execute(
    sql`insert into voice_call_audits (tenant_id, checked_until, due_at, created_at, updated_at)
        values (${TENANT}, ${ts(checkedUntil)}, ${ts(dueAt)}, ${ts(now)}, ${ts(now)})
        on conflict (tenant_id) do update
          set checked_until = excluded.checked_until, due_at = excluded.due_at,
              updated_at = excluded.updated_at`,
  );
}

// Nichts als geprueft buchen, aber erst nach einer Weile wieder dran. Nach einem Wurf (`failed`) bleibt die Zeit des
// letzten Laufs, denn seine Meldungen sind womoeglich nicht uebergeben.
async function holdBack(tx: Tx, now: Date, run: 'handed_over' | 'failed'): Promise<void> {
  const dueAt = new Date(now.getTime() + RETRY_AFTER_MS);
  const lastRun = run === 'failed' ? sql`voice_call_audits.updated_at` : sql`excluded.updated_at`;
  await tx.execute(
    sql`insert into voice_call_audits (tenant_id, checked_until, due_at, created_at, updated_at)
        values (${TENANT}, null, ${ts(dueAt)}, ${ts(now)}, ${ts(now)})
        on conflict (tenant_id) do update set due_at = excluded.due_at, updated_at = ${lastRun}`,
  );
}

// Ab wann ungeprueft: bis zum zuletzt Geprueften, sonst seit dem ersten Lauf; ohne Zeile gibt es noch keinen Rueckstand.
const uncheckedSince = (start: Start): Date | null => start.checkedUntil ?? start.createdAt;

// `audit_stale`, wenn das Ungepruefte mit diesem Lauf eine neue Stufe des Alters erreicht.
function staleNotices(start: Start, now: Date): TimerNoticeInput[] {
  const since = uncheckedSince(start);
  if (since === null) return [];
  return reachedNewOverdueStep(since, start.lastRun, now, STALE_AFTER_MS, STALE_EVERY_MS)
    ? [{ code: 'audit_stale' }]
    : [];
}

// Ein beendeter Eintrag als Ende-Ereignis; ohne Ende oder Dauer ist er keines.
function endedEventOf(
  entry: VoiceCallHistoryEntry,
  provider: VoiceCallHistory['provider'],
): VoiceCallEnded | undefined {
  if (entry.status !== 'ended' || entry.ended_at === null || entry.duration_seconds === null) {
    return undefined;
  }
  return {
    kind: 'call_ended',
    provider,
    provider_call_id: entry.provider_call_id,
    provider_agent_id: entry.provider_agent_id,
    started_at: entry.started_at,
    ended_at: entry.ended_at,
    duration_seconds: entry.duration_seconds,
    end_reason: entry.end_reason,
  };
}

const startOf = (entry: VoiceCallHistoryEntry): number =>
  entry.started_at === null ? Number.NaN : entry.started_at.getTime();

// Der Zeitraum dieses Laufs: ab eine Stunde vor dem zuletzt Geprueften, nie frueher als die Aufbewahrung des Anbieters,
// bis 15 Minuten vor jetzt; ohne Gepruefte die ganze Aufbewahrung. `capped`: Die Aufbewahrung hat ihn gekuerzt (oder
// der erste Lauf liegt vor ihr), davor blieb ein nie geprueftes Stueck.
function windowOf(
  start: Start,
  now: Date,
): { readonly from: Date; readonly to: Date; readonly capped: boolean } {
  const earliest = now.getTime() - RETENTION_MS;
  const wanted = start.checkedUntil === null ? earliest : start.checkedUntil.getTime() - OVERLAP_MS;
  const unchecked = start.checkedUntil === null ? start.createdAt : start.checkedUntil;
  return {
    from: new Date(Math.max(wanted, earliest)),
    to: new Date(now.getTime() - SETTLE_MS),
    capped:
      unchecked !== null && (start.checkedUntil === null ? unchecked.getTime() : wanted) < earliest,
  };
}

// Die Liste liess sich nicht lesen: nichts als geprueft buchen, erst nach einer Weile wieder dran. Ein Fehler, den
// Warten behebt, steht nur im Log, haelt er zu lange auf, meldet `audit_stale`; Drosselung beendet den Durchlauf.
// Jeder andere Fehler geht an den Meldeweg.
function listingFailed(
  scope: TenantScope,
  start: Start,
  error: VoiceCallHistoryError,
  httpStatus: number | undefined,
  now: Date,
): TimerTenantResult {
  const entry = { code: error, ...(httpStatus === undefined ? {} : { httpStatus }) };
  const afterNotices = () => scope.transaction((tx) => holdBack(tx, now, 'handed_over'));
  if (!PASSING_ERRORS.has(error)) return { notices: [entry], afterNotices };
  return {
    notices: staleNotices(start, now),
    logs: [{ level: 'warn', ...entry }],
    afterNotices,
    ...(error === 'rate_limited' ? { stopPass: true } : {}),
  };
}

interface Booked {
  readonly notices: TimerNoticeInput[];
  readonly logs: TimerLogInput[];
  // Ein Anruf war gerade gesperrt und blieb ungebucht.
  busy: boolean;
  // Beginn des fruehesten Anrufs, dessen Buchen scheiterte.
  failedFrom: number | undefined;
}

// Was das Ende-Ereignis beim ersten festgehaltenen Ende meldet, als Code der Meldung dieses Takts.
function signalsOf(event: VoiceCallEnded, lostQuotes: number): TimerNoticeInput[] {
  const signals: TimerNoticeInput[] = [];
  if (lostQuotes > 0) signals.push({ code: 'quote_lost' });
  if (event.end_reason.kind === 'max_duration') signals.push({ code: 'max_duration' });
  if (event.end_reason.kind === 'provider_error') signals.push({ code: 'provider_error' });
  return signals;
}

// Je beendeten Eintrag das Ende in einer eigenen Transaktion des Restaurants festhalten.
async function bookEnds(
  scope: TenantScope,
  entries: readonly VoiceCallHistoryEntry[],
  provider: VoiceCallHistory['provider'],
): Promise<Booked> {
  const booked: Booked = { notices: [], logs: [], busy: false, failedFrom: undefined };
  for (const entry of entries) {
    const event = endedEventOf(entry, provider);
    if (event === undefined) {
      if (entry.status === 'ended') booked.notices.push({ code: 'entry_incomplete' });
      continue;
    }
    try {
      const ending = await scope.transaction(async (tx) => {
        await limitCallEndLockWait(tx);
        return endCallDiscardingQuotes(tx, event);
      });
      if (!ending.ok) booked.notices.push({ code: 'foreign_call' });
      else if (ending.recorded !== 'duplicate') {
        booked.notices.push({
          code: ending.recorded === 'inserted' ? 'call_missing' : 'end_missing',
        });
        booked.notices.push(...signalsOf(event, ending.lost_quotes));
      }
    } catch (error) {
      if (isLockConflict(error)) {
        booked.busy = true;
        continue;
      }
      // Ein einzelner Anruf haelt die uebrigen nicht auf. Hinaus gehen nur Code und Fehlerklasse, nie der Text.
      const { errorClass } = classifyHandlerError(error);
      booked.notices.push({ code: 'book_failed' });
      booked.logs.push({ level: 'warn', code: `book_failed_${errorClass}` });
      booked.failedFrom = Math.min(booked.failedFrom ?? Number.POSITIVE_INFINITY, startOf(entry));
    }
  }
  return booked;
}

// Ein Restaurant im Takt, mit der Zeit seines Laufs und ueber den Zugang des Durchlaufs.
export async function auditCallsInScope(
  scope: TenantScope,
  history: VoiceCallHistory,
  now: Date,
): Promise<TimerTenantResult> {
  const start = await scope.transaction((tx) => readStart(tx, history, now));
  const { from, to, capped } = windowOf(start, now);
  const nextDue = new Date(now.getTime() + AUDIT_EVERY_MS);
  if (start.agentIds.length === 0 || from.getTime() >= to.getTime()) {
    await scope.transaction((tx) => bookChecked(tx, start.checkedUntil ?? to, nextDue, now));
    return {};
  }

  const listed = await history.listCalls({ agentIds: start.agentIds, from, to });
  if (!listed.ok) {
    return oncePerCode(listingFailed(scope, start, listed.error, listed.httpStatus, now));
  }
  return oncePerCode(await bookListed(scope, history, start, listed, { from, to, capped }, now));
}

// Die gelesene Liste buchen und den Lauf abschliessen.
async function bookListed(
  scope: TenantScope,
  history: VoiceCallHistory,
  start: Start,
  listed: Extract<VoiceCallHistoryResult, { readonly ok: true }>,
  window: { readonly from: Date; readonly to: Date; readonly capped: boolean },
  now: Date,
): Promise<TimerTenantResult> {
  const { from, to, capped } = window;
  const nextDue = new Date(now.getTime() + AUDIT_EVERY_MS);

  // Nur Eintraege der eigenen Agenten, im Zeitraum begonnen: Was der Anbieter sonst liefert, ist nie ein Anruf dieses
  // Restaurants.
  const own = new Set(start.agentIds);
  const entries = listed.calls.filter(
    (entry) =>
      own.has(entry.provider_agent_id) &&
      startOf(entry) >= from.getTime() &&
      startOf(entry) <= to.getTime(),
  );
  const booked = await bookEnds(scope, entries, history.provider);
  // Ist die Liste gekuerzt, gilt sie nur bis zum letzten gelieferten Beginn; der Rest kommt im naechsten Lauf. Scheiterte
  // das Buchen eines Anrufs, gilt sie nur bis zu dessen Beginn, nie aber hinter das schon Gepruefte zurueck.
  const listedTo = listed.truncated
    ? Math.max(from.getTime(), ...entries.map(startOf))
    : to.getTime();
  const checkedTo = new Date(
    booked.failedFrom === undefined
      ? listedTo
      : Math.max(
          start.checkedUntil?.getTime() ?? from.getTime(),
          Math.min(listedTo, booked.failedFrom),
        ),
  );
  const invalid = listed.invalid ?? 0;
  // Ein gescheiterter Anruf hat womoeglich keinen Beginn; er zaehlt dann zu diesem Lauf.
  const failed = listed.calls.filter(
    (entry) =>
      entry.status === 'failed' &&
      own.has(entry.provider_agent_id) &&
      (entry.started_at === null ||
        (startOf(entry) >= from.getTime() && startOf(entry) <= checkedTo.getTime())),
  );
  const failedCalls = await scope.transaction((tx) => withoutOutcome(tx, history.provider, failed));
  const notices: TimerNoticeInput[] = [
    ...(capped ? [{ code: 'window_gap' }] : []),
    ...(invalid > 0 ? [{ code: 'entry_invalid' }] : []),
    ...(failedCalls.length > 0 ? [{ code: 'call_failed' }] : []),
    ...booked.notices,
  ];
  const logs: TimerLogInput[] = [
    ...(invalid > 0 ? [{ level: 'warn' as const, code: 'entry_invalid', count: invalid }] : []),
    ...(failedCalls.length > 0
      ? [{ level: 'warn' as const, code: 'call_failed', count: failedCalls.length }]
      : []),
    ...booked.logs,
  ];
  // Eine eigene Zeile ohne Ende erklaert nur, was der Anbieter als beendet fuehrt oder was schon als gescheitert zaehlt.
  const known = new Set([
    ...entries.filter((entry) => entry.status === 'ended').map((entry) => entry.provider_call_id),
    ...failedCalls,
  ]);
  const unended = await scope.transaction((tx) =>
    unendedCallsBetween(tx, history.provider, from, checkedTo, listed.truncated),
  );
  for (const callId of unended) {
    if (!known.has(callId)) notices.push({ code: 'end_unknown' });
  }

  const holdBackAfter = () => scope.transaction((tx) => holdBack(tx, now, 'handed_over'));
  if (booked.busy) {
    // Ein Anruf war gerade gesperrt: Der Zeitraum gilt nicht als geprueft; der naechste Lauf holt ihn nach.
    logs.push({ level: 'warn', code: 'busy' });
    return {
      notices: [...notices, ...staleNotices(start, now)],
      logs,
      afterNotices: holdBackAfter,
    };
  }
  if (
    listed.truncated &&
    booked.failedFrom === undefined &&
    checkedTo.getTime() <= from.getTime()
  ) {
    // Eine gekuerzte Liste ohne einen spaeteren Beginn: Der naechste Lauf fragte dasselbe. Melden und zurueckhalten,
    // statt jede Minute zu laufen; der Stand rueckt nicht zurueck.
    notices.push({ code: 'no_progress' });
    return {
      notices,
      ...(logs.length === 0 ? {} : { logs }),
      afterNotices: holdBackAfter,
    };
  }
  const dueAt = listed.truncated ? now : nextDue;
  return {
    notices,
    ...(logs.length === 0 ? {} : { logs }),
    afterNotices: () => scope.transaction((tx) => bookChecked(tx, checkedTo, dueAt, now)),
  };
}

// Welche dieser gescheiterten Anrufe fluvo nicht erklaeren kann: ohne eigene Zeile, oder mit einer ohne Ende, also nach
// unserer Antwort gescheitert. Ein vor dem Abheben abgelehnter Anruf ist gewollt gescheitert und zaehlt nicht.
async function withoutOutcome(
  tx: Tx,
  provider: VoiceCallHistory['provider'],
  entries: readonly VoiceCallHistoryEntry[],
): Promise<readonly string[]> {
  const callIds = [...new Set(entries.map((entry) => entry.provider_call_id))];
  if (callIds.length === 0) return [];
  const explained = await tx.execute<{ provider_call_id: string }>(
    sql`select provider_call_id from voice_calls
         where tenant_id = ${TENANT} and provider = ${provider}
           and (ended_at is not null or webhook_decision = 'reject')
           and provider_call_id in (${sql.join(
             callIds.map((callId) => sql`${callId}`),
             sql`, `,
           )})`,
  );
  const ids = new Set(explained.rows.map((row) => row.provider_call_id));
  return callIds.filter((callId) => !ids.has(callId));
}

// Je Code hoechstens eine Meldung, in der Reihenfolge des ersten Auftretens; kam ein Code mehrfach vor, nennt eine
// Logzeile die Zahl, ausser eine Logzeile desselben Codes traegt sie schon.
function oncePerCode(result: TimerTenantResult): TimerTenantResult {
  const counts = new Map<string, number>();
  for (const notice of result.notices ?? []) {
    counts.set(notice.code, (counts.get(notice.code) ?? 0) + 1);
  }
  const seen = new Set<string>();
  const notices = (result.notices ?? []).filter((notice) => {
    if (seen.has(notice.code)) return false;
    seen.add(notice.code);
    return true;
  });
  const counted = new Set((result.logs ?? []).map((log) => log.code));
  const logs: TimerLogInput[] = [...(result.logs ?? [])];
  for (const [code, count] of counts) {
    if (count > 1 && !counted.has(code)) logs.push({ level: 'info', code, count });
  }
  return {
    ...(notices.length === 0 ? {} : { notices }),
    ...(logs.length === 0 ? {} : { logs }),
    ...(result.afterNotices === undefined ? {} : { afterNotices: result.afterNotices }),
    ...(result.stopPass === undefined ? {} : { stopPass: result.stopPass }),
  };
}

// Eigene Anrufe ohne Ende, die im Zeitraum begannen; bei gekuerzter Liste nur die vor ihrem letzten Beginn. Eine Zeile
// ohne Beginn (ein Funktionsaufruf legte sie an, `call_started` ging verloren) zaehlt mit der Zeit, zu der sie angelegt
// wurde; das liegt waehrend des Anrufs.
// Eine vor dem Abheben abgelehnte Zeile (`webhook_decision = 'reject'`) zaehlt nicht: Retell legt dort nie ein
// Gespraech an, also hat sie kein verlorenes Ende und waere sonst jedes Mal faelschlich `end_unknown` (K28). Eine leere
// Antwort fuehrt dagegen zu einem Gespraech beim Anbieter und bekommt sein Ende wie jeder andere Anruf.
async function unendedCallsBetween(
  tx: Tx,
  provider: VoiceCallHistory['provider'],
  from: Date,
  to: Date,
  truncated: boolean,
): Promise<readonly string[]> {
  const began = sql`coalesce(started_at, created_at)`;
  const upper = truncated ? sql`${began} < ${ts(to)}` : sql`${began} <= ${ts(to)}`;
  const res = await tx.execute<{ provider_call_id: string }>(
    sql`select provider_call_id from voice_calls
         where tenant_id = ${TENANT} and provider = ${provider} and ended_at is null
           and webhook_decision is distinct from 'reject'
           and ${began} >= ${ts(from)} and ${upper}`,
  );
  return res.rows.map((row) => row.provider_call_id);
}
