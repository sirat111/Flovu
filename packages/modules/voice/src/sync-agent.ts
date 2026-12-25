import { tenantScope, type TenantScope } from '@fluvo/core';
import { sql, type Tx } from '@fluvo/db';
import type {
  SyncVoiceAgentResult,
  VoiceAgentRole,
  VoiceAgentSyncStatus,
  VoiceAutoPublish,
} from '@fluvo/schemas';
import type { VoiceAgentAdminFailure, VoiceAgentRef } from './agent-admin.js';
import { keepBookedVersion } from './publications.js';
import {
  at,
  bookPublished,
  bookSpecInvalid,
  bookWriteFailure,
  currentFingerprint,
  deadlineOf,
  failureBooking,
  fallbackBinding,
  lockSyncRow,
  menuNamesLeftOutOf,
  orderBinding,
  providerError,
  publishBefore,
  reclaim,
  refOf,
  releasedOnThrow,
  specOrInvalid,
  takeLease,
  TENANT,
  TRANSIENT_READ_ERRORS,
  uncertainOf,
  type AgentRoleBinding,
  type SyncRow,
  type SyncVoiceAgentOptions,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Abgleich eines Restaurants mit dem Anbieter (ADR 0068), per Befehl oder vom Takt: drei Teile wie in `sync-state.ts`
// beschrieben, dazu das automatische Veröffentlichen einer reinen Kartenänderung. Jede Transaktion läuft über den
// Zugang zum Restaurant: beim Befehl `withTenant`, im Takt der Zugang, den der Durchlauf hereinreicht.
//
// Je Rolle ein eigener Abgleich über eine `AgentRoleBinding`: Der Befehl gleicht beide Rollen unabhängig ab (scheitert
// einer, nennt das Ergebnis die Rolle); jeder Takt gleicht genau seine Rolle ab (eigener Takt je Rolle).

export interface AutoPublishInput {
  readonly mode: VoiceAutoPublish;
  readonly trigger: SyncVoiceAgentOptions['trigger'];
  // Zuletzt veröffentlichte Version, deren Vorlagen-Version und Rahmen; `null`, solange nie veröffentlicht wurde.
  readonly publishedVersion: number | null;
  readonly publishedTemplateVersion: number | null;
  readonly publishedFrameFingerprint: string | null;
  // Ein Befehl hat eine frühere Fassung wiederhergestellt; erst ein Befehl schaltet wieder eine neuere live.
  readonly rolledBack: boolean;
  // Vorlagen-Version und Rahmen des abgeglichenen Entwurfs.
  readonly templateVersion: number;
  readonly frameFingerprint: string;
}

// Ohne Befehl veröffentlicht wird nur eine reine Kartenänderung: Schalter `data_only`, vom Takt angestoßen, die erste
// Version per Befehl veröffentlicht, Vorlage und Rahmen (Restaurantname, Server) seitdem unverändert, keine frühere
// Fassung wiederhergestellt. Alles andere geht nur per Befehl live. Prüfliste und Gegenprobe sind Voraussetzung, bevor
// diese Regel überhaupt gefragt wird.
export function shouldAutoPublish(input: AutoPublishInput): boolean {
  return (
    input.mode === 'data_only' &&
    input.trigger === 'automatic' &&
    input.publishedVersion !== null &&
    !input.rolledBack &&
    input.publishedTemplateVersion === input.templateVersion &&
    input.publishedFrameFingerprint !== null &&
    input.publishedFrameFingerprint === input.frameFingerprint
  );
}

function autoPublishAllowed<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  options: SyncVoiceAgentOptions,
  row: SyncRow,
  spec: S,
): boolean {
  return shouldAutoPublish({
    mode: deps.autoPublish,
    trigger: options.trigger,
    publishedVersion: row.published_version,
    publishedTemplateVersion: row.published_template_version,
    publishedFrameFingerprint: row.published_frame_fingerprint,
    rolledBack: row.rolled_back,
    templateVersion: binding.admin.templateVersion,
    frameFingerprint: binding.frameFingerprint(spec),
  });
}

type SyncStart<S> =
  | {
      readonly kind: 'done';
      readonly result: SyncVoiceAgentResult;
      readonly publishPending?: boolean;
    }
  | {
      // Schreiben: Soll weicht vom Ist ab.
      readonly kind: 'write';
      readonly ref: VoiceAgentRef;
      readonly row: SyncRow;
      readonly spec: S;
      readonly token: string;
      readonly changeSeq: string;
    }
  | {
      // Soll gleich Ist, aber ein automatisches Veröffentlichen ist fällig.
      readonly kind: 'publish';
      readonly ref: VoiceAgentRef;
      readonly row: SyncRow;
      readonly spec: S;
      readonly token: string;
    };

// Ein Lauf und was der Takt darüber hinaus wissen muss.
export interface SyncRun {
  readonly result: SyncVoiceAgentResult;
  // Die Sperre ging verloren, weil der Stand inzwischen widerrufen ist.
  readonly retired: boolean;
  // Der Lauf gelang, aber der abgeglichene Entwurf ist nicht veröffentlicht (Schalter aus, Rahmen geändert oder nie
  // per Befehl veröffentlicht).
  readonly publishPending: boolean;
}

const run = (result: SyncVoiceAgentResult, extra: Partial<SyncRun> = {}): SyncRun => ({
  result,
  retired: false,
  publishPending: false,
  ...extra,
});

// Der Befehl gleicht beide Rollen unabhängig ab und fasst sie zusammen: Scheitert der Bestell-Agent, ist das Ergebnis
// seiner, scheitert nur der Notfall-Agent, dessen; gelingen beide, trägt das Ergebnis den Notfall-Teil als `fallback`.
export async function syncVoiceAgent(
  deps: VoiceAgentSyncDeps,
  tenantId: string,
  options: SyncVoiceAgentOptions,
): Promise<SyncVoiceAgentResult> {
  const scope = tenantScope(tenantId);
  const now = deps.now();
  const order = (await syncRoleInScope(scope, deps, orderBinding(deps), options, now)).result;
  const fallback = fallbackBinding(deps);
  if (fallback === undefined) return order;
  const fallbackResult = (await syncRoleInScope(scope, deps, fallback, options, now)).result;
  return combineSyncResults(order, fallbackResult);
}

// Zwei Rollen-Ergebnisse zu einem (ADR 0068): Scheitert der Bestell-Agent, ist das Ergebnis seiner mit `role` und trägt
// das Ergebnis des Notfall-Agenten als `fallback` — ob dieser abgeglichen wurde oder scheiterte —, damit keines von
// beiden verlorengeht; scheitert nur der Notfall-Agent, ist das Ergebnis seiner; gelingen beide, trägt der
// Bestell-Agent den Notfall-Teil.
export function combineSyncResults(
  order: SyncVoiceAgentResult,
  fallback: SyncVoiceAgentResult,
): SyncVoiceAgentResult {
  if (!order.ok) return { ...order, role: 'order', fallback };
  if (!fallback.ok) return { ...fallback, role: 'fallback' };
  return { ...order, fallback };
}

// Der Abgleich einer Rolle über einen hereingereichten Zugang und mit hereingereichter Zeit, für den Takt dieser Rolle.
// Die Bindung des Notfall-Agenten muss gesetzt sein, wenn `role` `fallback` ist; der Notfall-Takt läuft nur mit ihr.
export function syncInScope(
  scope: TenantScope,
  deps: VoiceAgentSyncDeps,
  role: VoiceAgentRole,
  options: SyncVoiceAgentOptions,
  now: Date,
): Promise<SyncRun> {
  if (role === 'order') return syncRoleInScope(scope, deps, orderBinding(deps), options, now);
  const fallback = fallbackBinding(deps);
  if (fallback === undefined) throw new Error('syncInScope: fallback role without fallback deps');
  return syncRoleInScope(scope, deps, fallback, options, now);
}

// Der Abgleich einer Rolle: die drei Teile aus `sync-state.ts`.
async function syncRoleInScope<S>(
  scope: TenantScope,
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  options: SyncVoiceAgentOptions,
  now: Date,
): Promise<SyncRun> {
  // Teil 1: lesen, vergleichen, Sperre nehmen.
  const start = await scope.transaction((tx) => startSync(tx, deps, binding, options, now));
  if (start.kind === 'done')
    return run(start.result, { publishPending: start.publishPending === true });
  if (start.kind === 'publish') return publishDue(deps, binding, scope, now, start);

  // Teil 2: beim Anbieter, ohne Transaktion.
  const { ref, row, spec, token, changeSeq } = start;
  const outcome = await releasedOnThrow(scope, row.id, token, now, () =>
    writeAndVerify(deps, binding, options, ref, row, spec, now),
  );

  // Teil 3: buchen, nur mit der eigenen Sperre. Ein Rückzug zählt ab dem Fehler, nicht ab dem Start: Der Anbieter-Teil
  // kann länger gedauert haben als der erste Rückzug.
  return scope.transaction(async (tx): Promise<SyncRun> => {
    const held = await reclaim(tx, row.id, token);
    if (held === undefined) return run(LEASE_LOST, { retired: await isRetired(tx, row.id) });
    if (outcome.kind === 'write_failed') {
      const failure = { code: outcome.failure.error, at: deps.now() };
      const status = await bookWriteFailure(tx, held, failure, options.trigger, now);
      return run({ ...providerError(outcome.failure), status });
    }
    return bookWritten(tx, deps, binding, held, spec, outcome, changeSeq, now);
  });
}

const LEASE_LOST: SyncVoiceAgentResult = { ok: false, error: 'lease_lost' };

async function isRetired(tx: Tx, rowId: string): Promise<boolean> {
  const res = await tx.execute<{ status: string }>(
    sql`select status from voice_agent_syncs where tenant_id = ${TENANT} and id = ${rowId}`,
  );
  return res.rows[0]?.status === 'retired';
}

async function startSync<S>(
  tx: Tx,
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  options: SyncVoiceAgentOptions,
  now: Date,
): Promise<SyncStart<S>> {
  const locked = await lockSyncRow(tx, binding, now);
  if (locked.kind === 'refused') {
    return { kind: 'done', result: { ok: false, error: locked.error } };
  }
  const { agent, row } = locked;
  // Aufgegeben: Nur der Befehl holt den Abgleich zurück.
  if (row.status === 'failed' && options.trigger === 'automatic') {
    return { kind: 'done', result: { ok: false, error: 'failed' } };
  }
  const spec = await specOrInvalid(tx, binding);
  if (spec === 'spec_invalid') {
    await bookSpecInvalid(tx, row.id, options.trigger, now);
    return { kind: 'done', result: { ok: false, error: 'spec_invalid' } };
  }
  const desired = binding.fingerprint(spec);
  if (desired === row.synced_fingerprint) {
    // Der Entwurf ist aktuell. Offen bleibt höchstens das Veröffentlichen: automatisch, wenn die Regel es erlaubt,
    // sonst per Befehl.
    const publishPending = row.published_fingerprint !== row.synced_fingerprint;
    if (publishPending && autoPublishAllowed(deps, binding, options, row, spec)) {
      const token = deps.newLeaseToken();
      await takeLease(tx, row.id, token, now);
      return { kind: 'publish', ref: refOf(agent, row), row, spec, token };
    }
    // Der Fehler eines gescheiterten Veröffentlichens bleibt stehen, solange es aussteht. Wer `failed` verlässt, gilt
    // als nicht gemeldet.
    await tx.execute(
      sql`update voice_agent_syncs
             set desired_fingerprint = ${desired}, status = 'synced', checked_at = ${at(now)},
                 pending_since = null, attempts = 0, next_attempt_at = null,
                 last_error_code = ${publishPending ? sql`last_error_code` : null},
                 reported_at = null, hold_count = 0, updated_at = ${at(now)}
           where tenant_id = ${TENANT} and id = ${row.id}`,
    );
    return {
      kind: 'done',
      result: {
        ok: true,
        outcome: 'unchanged',
        ...(publishPending ? { publish_pending: true as const } : {}),
        ...menuNamesLeftOutOf(binding, spec),
      },
      publishPending,
    };
  }
  const changed = desired !== row.desired_fingerprint;
  // Ein aufgegebener Abgleich bekommt per Befehl wieder alle Versuche.
  const attempts = row.status === 'failed' ? 0 : row.attempts;
  const token = deps.newLeaseToken();
  // Ab dem ersten Schreiben ist der Entwurf beim Anbieter unbekannt, bis Teil 3 ihn bucht: Scheitert der Lauf irgendwo
  // dazwischen, schreibt der nächste in jedem Fall, auch wenn das Soll bis dahin zurückgeändert wurde.
  // `changed_at` bleibt: Die Ruhezeit gilt nur neuen Kartenänderungen; ein Fehler hier wartet auf seinen Rückzug. Wer
  // `failed` verlässt, gilt als nicht gemeldet: Scheitert er erneut, erinnert der Takt einen Tag nach diesem Fehler.
  const res = await tx.execute<{ change_seq: string }>(
    sql`update voice_agent_syncs
           set desired_fingerprint = ${desired}, synced_fingerprint = null,
               change_seq = change_seq + ${changed ? 1 : 0},
               status = 'pending', pending_since = coalesce(pending_since, ${at(now)}),
               attempts = ${attempts}, reported_at = null, updated_at = ${at(now)}
         where tenant_id = ${TENANT} and id = ${row.id}
     returning change_seq::text as change_seq`,
  );
  await takeLease(tx, row.id, token, now);
  const changeSeq = res.rows[0]?.change_seq ?? row.change_seq;
  return { kind: 'write', ref: refOf(agent, row), row, spec, token, changeSeq };
}

// Teil 3 nach vollständigem Schreiben. Scheitert nur das automatische Veröffentlichen, ist der Entwurf trotzdem
// abgeglichen; der Versuch zählt zu den bisherigen, damit ein Veröffentlichen, das nie gelingt, auch bei laufenden
// Kartenänderungen aufgegeben wird, und der nächste Lauf holt es nach. Kam während des Schreibens eine Änderung, beginnt
// die Höchstwartezeit für sie mit diesem Lauf; die letzte Änderung rückt dabei nie zurück, auch nicht hinter eine, die
// erst nach dem Start dieses Laufs markiert wurde. Lässt sich die Einrichtung inzwischen nicht mehr bauen, bleibt der
// Stand offen, und der nächste Lauf gibt mit `spec_invalid` auf.
async function bookWritten<S>(
  tx: Tx,
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  held: SyncRow,
  spec: S,
  outcome: Extract<WriteOutcome, { kind: 'written' }>,
  changeSeq: string,
  now: Date,
): Promise<SyncRun> {
  const written = binding.fingerprint(spec);
  const current = await currentFingerprint(tx, binding);
  const stable = held.change_seq === changeSeq && current === written;
  const desired = current ?? held.desired_fingerprint;
  const changed = desired !== held.desired_fingerprint;
  const published = publishedColumns(deps, binding, spec, outcome, written, now);
  const publishFailure = outcome.publishFailure;
  const attempt = attemptAfterWrite(deps, held, publishFailure);
  const status: VoiceAgentSyncStatus = attempt.failed ? 'failed' : stable ? 'synced' : 'pending';
  if (outcome.published) await keepBookedVersion(tx, held.id);
  await tx.execute(
    sql`update voice_agent_syncs
           set draft_version = ${outcome.draftVersion}, template_version = ${binding.admin.templateVersion},
               synced_fingerprint = ${written}, desired_fingerprint = ${desired},
               change_seq = change_seq + ${changed ? 1 : 0},
               changed_at = ${changed ? sql`greatest(coalesce(changed_at, ${at(now)}), ${at(now)})` : sql`changed_at`},
               status = ${status},
               pending_since = ${stable ? sql`null` : at(now)},
               synced_at = ${at(now)}, checked_at = ${at(now)},
               attempts = ${attempt.attempts},
               last_error_code = ${attempt.errorCode},
               next_attempt_at = ${attempt.nextAttemptAt}::timestamptz,
               lease_until = null, lease_token = null, hold_count = 0, updated_at = ${at(now)}
               ${published}
         where tenant_id = ${TENANT} and id = ${held.id}`,
  );
  if (outcome.published) await keepBookedVersion(tx, held.id);
  if (publishFailure !== undefined) {
    return run({
      ...providerError(publishFailure),
      ...uncertainOf(publishFailure),
      status,
      step: 'publish',
    });
  }
  return run(
    {
      ok: true,
      outcome: 'written',
      status: stable ? 'synced' : 'pending',
      published: outcome.published,
      ...menuNamesLeftOutOf(binding, spec),
    },
    { publishPending: !outcome.published && held.published_fingerprint !== written },
  );
}

// Versuche und Rückzug nach vollständigem Schreiben: Nur ein gescheitertes automatisches Veröffentlichen zählt.
function attemptAfterWrite(
  deps: VoiceAgentSyncDeps,
  held: SyncRow,
  publishFailure: VoiceAgentAdminFailure | undefined,
) {
  if (publishFailure === undefined) {
    return { failed: false, attempts: 0, errorCode: null, nextAttemptAt: null };
  }
  const booking = failureBooking(held.attempts, publishFailure.error, deps.now());
  return {
    failed: booking.failed,
    attempts: booking.attempts,
    errorCode: publishFailure.error,
    nextAttemptAt: booking.nextAttempt?.toISOString() ?? null,
  };
}

// Was ein automatisch veröffentlichter Entwurf zusätzlich bucht; ohne Veröffentlichen nichts.
function publishedColumns<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  spec: S,
  outcome: Extract<WriteOutcome, { kind: 'written' }>,
  fingerprint: string,
  now: Date,
) {
  if (!outcome.published) return sql``;
  return sql`, published_version = ${outcome.draftVersion}, published_fingerprint = ${fingerprint},
           published_template_version = ${binding.admin.templateVersion},
           published_frame_fingerprint = ${binding.frameFingerprint(spec)}, published_at = ${at(now)},
           live_pending_since = null`;
}

type WriteOutcome =
  | { readonly kind: 'write_failed'; readonly failure: VoiceAgentAdminFailure }
  | {
      readonly kind: 'written';
      readonly draftVersion: number;
      readonly published: boolean;
      // Nur gesetzt, wenn das automatische Veröffentlichen fällig war und scheiterte.
      readonly publishFailure?: VoiceAgentAdminFailure;
    };

// Teil 2: vollständig schreiben, zurücklesen und, wenn die Regel es erlaubt, veröffentlichen. Ob veröffentlicht ist,
// prüft der Adapter selbst; nach Ablauf der Frist wird nichts mehr geschrieben.
async function writeAndVerify<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  options: SyncVoiceAgentOptions,
  ref: VoiceAgentRef,
  row: SyncRow,
  spec: S,
  start: Date,
): Promise<WriteOutcome> {
  const deadlineMs = deadlineOf(start);
  const write = await binding.admin.writeDraft(ref, spec, { deadlineMs });
  if (!write.ok) return { kind: 'write_failed', failure: write };
  const verified = await binding.admin.readBack(ref, write.draftVersion, spec);
  if (!verified.ok) return { kind: 'write_failed', failure: verified };
  const written = { kind: 'written', draftVersion: write.draftVersion } as const;
  if (!autoPublishAllowed(deps, binding, options, row, spec))
    return { ...written, published: false };
  const publish = await publishBefore(deps, binding, ref, write.draftVersion, deadlineMs);
  return publish.ok
    ? { ...written, published: true }
    : { ...written, published: false, publishFailure: publish };
}

// Ein fälliges automatisches Veröffentlichen nachholen: erst zurücklesen, dann veröffentlichen, dann buchen. Sagt die
// Gegenprobe etwas über den Entwurf (weicht ab, fehlt, unlesbar), gilt er als unbekannt und der nächste Lauf schreibt
// ihn neu. Ein vorübergehender Fehler der Gegenprobe lässt den Entwurf, wie er gebucht ist, zählt aber wie ein
// gescheitertes Veröffentlichen als Versuch: So wartet der Takt seinen Rückzug ab und gibt irgendwann auf. Kam während
// des Veröffentlichens eine Änderung, bleibt der Stand `pending`; sonst ist kein Abgleich mehr offen.
async function publishDue<S>(
  deps: VoiceAgentSyncDeps,
  binding: AgentRoleBinding<S>,
  scope: TenantScope,
  now: Date,
  start: Extract<SyncStart<S>, { kind: 'publish' }>,
): Promise<SyncRun> {
  const { ref, row, spec, token } = start;
  const deadlineMs = deadlineOf(now);
  const { verified, publish } = await releasedOnThrow(scope, row.id, token, now, async () => {
    const readBack = await binding.admin.readBack(ref, row.draft_version, spec);
    return {
      verified: readBack,
      publish: readBack.ok
        ? await publishBefore(deps, binding, ref, row.draft_version, deadlineMs)
        : undefined,
    };
  });

  return scope.transaction(async (tx): Promise<SyncRun> => {
    const held = await reclaim(tx, row.id, token);
    // Ein widerrufener Stand hält nie eine Sperre; die zweite Bedingung grenzt nur den Status ein.
    if (held === undefined || held.status === 'retired') {
      return run(LEASE_LOST, { retired: await isRetired(tx, row.id) });
    }
    if (!verified.ok && !TRANSIENT_READ_ERRORS.has(verified.error)) {
      const failure = { code: verified.error, at: deps.now() };
      const status = await bookWriteFailure(tx, held, failure, 'automatic', now);
      return run({ ...providerError(verified), status, step: 'read_back' });
    }
    const stable = held.change_seq === row.change_seq;
    const failure = !verified.ok
      ? verified
      : publish !== undefined && !publish.ok
        ? publish
        : undefined;
    if (failure !== undefined) {
      const booking = failureBooking(held.attempts, failure.error, deps.now());
      const status = booking.failed ? 'failed' : stable ? 'synced' : 'pending';
      await tx.execute(
        sql`update voice_agent_syncs
               set attempts = ${booking.attempts}, last_error_code = ${failure.error},
                   next_attempt_at = ${booking.nextAttempt?.toISOString() ?? null}::timestamptz,
                   status = ${status}, checked_at = ${at(now)},
                   pending_since = ${status === 'synced' ? sql`null` : sql`pending_since`},
                   lease_until = null, lease_token = null, hold_count = 0, updated_at = ${at(now)}
             where tenant_id = ${TENANT} and id = ${row.id}`,
      );
      return run(
        verified.ok
          ? { ...providerError(failure), ...uncertainOf(failure), status, step: 'publish' }
          : { ...providerError(failure), status, step: 'read_back' },
      );
    }
    await bookPublished(
      tx,
      row,
      binding.frameFingerprint(spec),
      now,
      stable ? 'synced' : 'pending',
    );
    return run({
      ok: true,
      outcome: 'published',
      published_version: row.draft_version,
      ...menuNamesLeftOutOf(binding, spec),
    });
  });
}
