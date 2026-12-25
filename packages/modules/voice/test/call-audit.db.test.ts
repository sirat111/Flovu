import { randomUUID } from 'node:crypto';
import {
  createEventRegistry,
  runTimerPass,
  type EventRegistry,
  type TimerPassSummary,
} from '@fluvo/core';
import { listTenantsWithDueVoiceCallAudit } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedTenant,
  seedVoiceAgent,
  voiceCallsOf,
  type DbClient,
  type VoiceCallRow,
} from '@fluvo/db/testing';
import {
  recordCallEndedDiscardingQuotes,
  recordCallStarted,
  registerVoiceModule,
  VOICE_MODULE_KEY,
  type VoiceCallHistory,
} from '@fluvo/module-voice';
import { createFakeCallHistory, type FakeCallHistory } from '@fluvo/module-voice/testing';
import type { VoiceCallEnded, VoiceCallEndReason, VoiceCallHistoryEntry } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Der Abgleich der Anrufe (Takt `voice_call_audit`) gegen echtes PostgreSQL als `fluvo_app`, die Anrufliste des
// Anbieters als Attrappe, die Uhr gestellt. Je faelligem Restaurant fragt er die Liste der eigenen Agenten (aktiv oder
// vor hoechstens 2 Tagen widerrufen) ausserhalb jeder Transaktion ab, beim ersten Mal fuer die letzten 24 Stunden, danach
// ab eine Stunde vor dem zuletzt Geprueften, immer bis 15 Minuten vor jetzt. Ein beendeter Anruf ohne Ende in
// `voice_calls` bekommt sein Ende ueber denselben Weg wie das Ende-Ereignis (Angebote verworfen, `no_order`), ein
// fehlender Anruf wird angelegt; beides wird gemeldet. Eigene Anrufe ohne Ende, die der Anbieter nicht kennt, werden nur
// gemeldet. Eintraege fremder Agenten und Anruf-IDs anderer Restaurants aendern nichts. Danach ist der Zeitraum geprueft
// und das Restaurant in 6 Stunden wieder dran. Drosselt der Anbieter, endet der Durchlauf und nichts wird gebucht.
// Meldungen tragen nur Restaurant und festen Grund. Andere Testdateien teilen die Datenbank: Der Rundblick ist der echte,
// sein Ergebnis wird auf die Restaurants dieses Tests beschraenkt. Erfundene Kennungen und Daten.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const minutes = (n: number): number => n * 60_000;
const hours = (n: number): number => n * 3_600_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

const TIMER = 'voice_call_audit';

let migrator: DbClient;
let clock: Date;
let label = 0;

interface Rig {
  readonly registry: EventRegistry;
  readonly history: FakeCallHistory;
  readonly mine: Set<string>;
  readonly limits: number[];
}

// `listCalls`: ersetzt die Abfrage der Attrappe, etwa durch eine, die wirft.
function rig(listCalls?: VoiceCallHistory['listCalls']): Rig {
  const history = createFakeCallHistory();
  const mine = new Set<string>();
  const limits: number[] = [];
  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {
      callAudit: {
        history: listCalls === undefined ? history : { provider: history.provider, listCalls },
        listDueTenants: async (now, limit) => {
          limits.push(limit);
          const all = await listTenantsWithDueVoiceCallAudit(now, 100_000);
          return all.filter((t) => mine.has(t)).slice(0, limit);
        },
      },
    });
  });
  return { registry, history, mine, limits };
}

async function restaurant(r: Rig): Promise<{ readonly t: string; readonly agentId: string }> {
  label += 1;
  const t = (await seedTenant(migrator, { name: `Trattoria Anrufabgleich ${label} (erfunden)` }))
    .id;
  const agent = await seedVoiceAgent(migrator, t);
  r.mine.add(t);
  return { t, agentId: agent.providerAgentId };
}

function passAt(r: Rig, when: Date, onNotice?: () => Promise<void>): Promise<TimerPassSummary> {
  clock = when;
  return runTimerPass(r.registry, {
    now: () => clock,
    names: [TIMER],
    ...(onNotice === undefined ? {} : { onNotice }),
  });
}

function entry(
  agentId: string,
  callId: string,
  startedAt: Date,
  seconds: number,
  status: VoiceCallHistoryEntry['status'] = 'ended',
  endReason: VoiceCallEndReason = { kind: 'normal', code: 'caller_hangup' },
): VoiceCallHistoryEntry {
  const ended = status === 'ended';
  return {
    provider_call_id: callId,
    provider_agent_id: agentId,
    status,
    started_at: startedAt,
    ended_at: ended ? new Date(startedAt.getTime() + seconds * 1_000) : null,
    duration_seconds: ended ? seconds : null,
    end_reason: endReason,
  };
}

// Ein beendeter Eintrag als Ende-Ereignis, wie Retell es geschickt haette.
function endedEventOf(e: VoiceCallHistoryEntry): VoiceCallEnded {
  if (e.ended_at === null || e.duration_seconds === null)
    throw new Error('Testaufbau: nicht beendet');
  return {
    kind: 'call_ended',
    provider: 'retell',
    provider_call_id: e.provider_call_id,
    provider_agent_id: e.provider_agent_id,
    started_at: e.started_at,
    ended_at: e.ended_at,
    duration_seconds: e.duration_seconds,
    end_reason: e.end_reason,
  };
}

// Eine Zeile, wie ein Funktionsaufruf sie ohne Beginn anlegt, wenn `call_started` verloren ging.
async function callWithoutStart(t: string, createdAt: Date): Promise<string> {
  const callId = fakeProviderId('call_audit');
  await runAsTenant(migrator, t, async () => {
    await migrator.query(
      `insert into voice_calls (tenant_id, provider, provider_call_id, created_at)
       values ($1, 'retell', $2, $3)`,
      [t, callId, createdAt],
    );
  });
  return callId;
}

// Eine Zeile, wie der Eingang sie fuer einen vor dem Abheben abgelehnten Anruf anlegt: nur die Entscheidung, nie ein
// Gespraech beim Anbieter.
async function rejectedCall(t: string, createdAt: Date): Promise<string> {
  const callId = fakeProviderId('call_audit');
  await runAsTenant(migrator, t, async () => {
    await migrator.query(
      `insert into voice_calls (tenant_id, provider, provider_call_id, created_at, webhook_decision)
       values ($1, 'retell', $2, $3, 'reject')`,
      [t, callId, createdAt],
    );
  });
  return callId;
}

// Stand des Abgleichs, wie ein frueherer Lauf ihn hinterliess.
async function seedAudit(t: string, checkedUntil: Date | null, lastRun: Date): Promise<void> {
  await runAsTenant(migrator, t, async () => {
    await migrator.query(
      `insert into voice_call_audits (tenant_id, checked_until, due_at, updated_at)
       values ($1, $2, $3, $3)`,
      [t, checkedUntil, lastRun],
    );
  });
}

async function startedCall(t: string, agentId: string, startedAt: Date): Promise<string> {
  const callId = fakeProviderId('call_audit');
  const res = await recordCallStarted(t, {
    kind: 'call_started',
    provider: 'retell',
    provider_call_id: callId,
    provider_agent_id: agentId,
    started_at: startedAt,
  });
  if (!res.ok) throw new Error('Testaufbau: Anruf liess sich nicht anlegen');
  return callId;
}

async function callOf(t: string, callId: string): Promise<VoiceCallRow | undefined> {
  return (await voiceCallsOf(migrator, t)).find((row) => row.provider_call_id === callId);
}

async function callRowId(t: string, callId: string): Promise<string> {
  return runAsTenant(migrator, t, async () => {
    const res = await migrator.query<{ id: string }>(
      'select id from voice_calls where provider_call_id = $1',
      [callId],
    );
    const id = res.rows[0]?.id;
    if (id === undefined) throw new Error('Testaufbau: Anruf fehlt');
    return id;
  });
}

// Ein Angebot des Gespraechs, das zum Ende des Anrufs noch gilt, wie `quote_order` es ablegt; erfundener Entwurf.
async function seedQuote(t: string, conversationRef: string): Promise<void> {
  await runAsTenant(migrator, t, async () => {
    await migrator.query(
      `insert into order_quotes (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at)
       values ($1, $2, $3, $4::jsonb, 1200, $5, $6)`,
      [
        t,
        randomUUID(),
        conversationRef,
        JSON.stringify({
          order_type: 'pickup',
          items: [
            {
              item_id: '11111111-1111-4111-8111-111111111111',
              variant_id: '22222222-2222-4222-8222-222222222222',
              quantity: 1,
            },
          ],
          contact_name: 'Erika Beispiel (erfunden)',
          contact_phone: '+49 30 23125 318',
        }),
        at(-hours(2) + minutes(1)),
        at(-hours(2) + minutes(11)),
      ],
    );
  });
}

async function quotesOf(t: string, conversationRef: string): Promise<number> {
  return runAsTenant(migrator, t, async () => {
    const res = await migrator.query('select 1 from order_quotes where conversation_ref = $1', [
      conversationRef,
    ]);
    return res.rowCount ?? 0;
  });
}

async function auditOf(t: string): Promise<Record<string, unknown> | undefined> {
  return runAsTenant(migrator, t, async () => {
    const res = await migrator.query<Record<string, unknown>>(
      'select checked_until, due_at from voice_call_audits where tenant_id = $1',
      [t],
    );
    return res.rows[0];
  });
}

const noticesOf = (summary: TimerPassSummary, t: string) =>
  summary.notices.filter((n) => n.tenantId === t).map((n) => n.code);

beforeAll(async () => {
  migrator = await connectMigrator();
});

beforeEach(() => {
  clock = T0;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('the call audit', () => {
  it('asks only for its own agents, also one revoked within two days, from 24 hours ago to 15 minutes ago', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const revoked = await seedVoiceAgent(migrator, t, { revokedAt: at(-hours(30)) });
    const old = await seedVoiceAgent(migrator, t, { revokedAt: at(-hours(50)) });
    await passAt(r, T0);
    expect(r.limits).toEqual([3]);
    expect(r.history.requests).toHaveLength(1);
    const [request] = r.history.requests;
    expect([...(request?.agentIds ?? [])].sort()).toEqual(
      [agentId, revoked.providerAgentId].sort(),
    );
    expect(request?.agentIds).not.toContain(old.providerAgentId);
    expect(request?.from).toEqual(at(-hours(24)));
    expect(request?.to).toEqual(at(-minutes(15)));
    expect(await auditOf(t)).toEqual({ checked_until: at(-minutes(15)), due_at: at(hours(6)) });
  });

  it("fills a missing duration and discards the call's quotes", async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const callId = await startedCall(t, agentId, at(-hours(2)));
    const conversation = await callRowId(t, callId);
    await seedQuote(t, conversation);
    r.history.addCall(entry(agentId, callId, at(-hours(2)), 300));

    const summary = await passAt(r, T0);

    expect(await callOf(t, callId)).toMatchObject({
      started_at: at(-hours(2)),
      ended_at: at(-hours(2) + 300_000),
      duration_seconds: 300,
      outcome: 'no_order',
    });
    expect(await quotesOf(t, conversation)).toBe(0);
    // Wie beim Ende-Ereignis: Ein noch gueltiges Angebot ohne Bestellung ist womoeglich eine verlorene Bestellung.
    expect(noticesOf(summary, t)).toEqual(['end_missing', 'quote_lost']);
    expect(summary.failures).toEqual([]);
  });

  it('records a call the provider has but voice_calls lacks', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const callId = fakeProviderId('call_audit');
    r.history.addCall(entry(agentId, callId, at(-hours(3)), 95));

    const summary = await passAt(r, T0);

    expect(await callOf(t, callId)).toEqual({
      tenant_id: t,
      provider: 'retell',
      provider_call_id: callId,
      started_at: at(-hours(3)),
      ended_at: at(-hours(3) + 95_000),
      duration_seconds: 95,
      outcome: 'no_order',
    });
    expect(noticesOf(summary, t)).toEqual(['call_missing']);
  });

  it('a second run changes nothing and reports nothing', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const filled = await startedCall(t, agentId, at(-minutes(40)));
    const missing = fakeProviderId('call_audit');
    r.history.addCall(entry(agentId, filled, at(-minutes(40)), 600));
    r.history.addCall(entry(agentId, missing, at(-minutes(35)), 120));
    const first = await passAt(r, T0);
    expect(noticesOf(first, t).sort()).toEqual(['call_missing', 'end_missing']);
    const rows = await voiceCallsOf(migrator, t);

    // Nicht vor der Zeit wieder dran.
    const early = await passAt(r, at(hours(6) - minutes(1)));
    expect(early.runs[0]?.tenants).toBe(0);
    expect(r.history.requests).toHaveLength(1);

    const second = await passAt(r, at(hours(6)));
    expect(r.history.requests).toHaveLength(2);
    expect(r.history.requests[1]?.from).toEqual(at(-minutes(15) - hours(1)));
    expect(r.history.requests[1]?.to).toEqual(at(hours(6) - minutes(15)));
    expect(noticesOf(second, t)).toEqual([]);
    expect(second.logs ?? []).toEqual([]);
    expect(await voiceCallsOf(migrator, t)).toEqual(rows);
  });

  it("never touches another restaurant's calls, also if the provider wrongly returns them", async () => {
    const r = rig();
    const a = await restaurant(r);
    label += 1;
    const b = (await seedTenant(migrator, { name: `Trattoria Fremd ${label} (erfunden)` })).id;
    const bAgent = await seedVoiceAgent(migrator, b);
    const bCall = await startedCall(b, bAgent.providerAgentId, at(-hours(2)));
    const bOnlyAtProvider = fakeProviderId('call_audit');
    r.history.leakNext([
      entry(bAgent.providerAgentId, bCall, at(-hours(2)), 300),
      entry(bAgent.providerAgentId, bOnlyAtProvider, at(-hours(1)), 60),
    ]);
    const bBefore = await voiceCallsOf(migrator, b);

    const summary = await passAt(r, T0);

    expect(r.history.requests.map((q) => q.agentIds)).toEqual([[a.agentId]]);
    expect(await voiceCallsOf(migrator, b)).toEqual(bBefore);
    expect(await voiceCallsOf(migrator, a.t)).toEqual([]);
    expect(await auditOf(b)).toBeUndefined();
    expect(summary.notices).toEqual([]);
  });

  it('a call id owned by another restaurant stays unchanged and is reported as foreign_call', async () => {
    const r = rig();
    const a = await restaurant(r);
    label += 1;
    const b = (await seedTenant(migrator, { name: `Trattoria Fremd ${label} (erfunden)` })).id;
    const bAgent = await seedVoiceAgent(migrator, b);
    const shared = await startedCall(b, bAgent.providerAgentId, at(-hours(2)));
    r.history.addCall(entry(a.agentId, shared, at(-hours(2)), 300));
    const bBefore = await voiceCallsOf(migrator, b);

    const summary = await passAt(r, T0);

    expect(await voiceCallsOf(migrator, b)).toEqual(bBefore);
    expect(await voiceCallsOf(migrator, a.t)).toEqual([]);
    // Die Minute gehoerte dann dem falschen Restaurant ([FEST 21]): an den Meldeweg, ohne Anruf-ID.
    expect(summary.notices).toEqual([
      expect.objectContaining({ tenantId: a.t, code: 'foreign_call' }),
    ]);
    expect(JSON.stringify(summary)).not.toContain(shared);
  });

  it('reports an own call without end that the provider does not know: end_unknown, nothing changed', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const unknown = await startedCall(t, agentId, at(-hours(3)));
    // Begann nach dem Ende des Zeitraums: noch nicht dran.
    const tooRecent = await startedCall(t, agentId, at(-minutes(10)));
    const before = await voiceCallsOf(migrator, t);

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['end_unknown']);
    expect(await voiceCallsOf(migrator, t)).toEqual(before);
    expect((await callOf(t, unknown))?.ended_at).toBeNull();
    expect((await callOf(t, tooRecent))?.ended_at).toBeNull();
  });

  it('a call the provider still lists as ongoing or other at the window end is end_unknown and stays unchanged', async () => {
    // Ein Anruf dauert beim Anbieter hoechstens 10 Minuten, der Zeitraum endet 15 Minuten vor jetzt: Was dort begann
    // und noch nicht beendet ist, hat sein Ende verloren.
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const ongoing = await startedCall(t, agentId, at(-minutes(50)));
    const other = await startedCall(t, agentId, at(-minutes(45)));
    r.history.addCall(entry(agentId, ongoing, at(-minutes(50)), 0, 'ongoing'));
    r.history.addCall(entry(agentId, other, at(-minutes(45)), 0, 'other'));

    const summary = await passAt(r, T0);

    // Je Code eine Meldung im Lauf; die Zahl steht in der Logzeile.
    expect(noticesOf(summary, t)).toEqual(['end_unknown']);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'info', code: 'end_unknown', count: 2 }),
    ]);
    expect((await callOf(t, ongoing))?.ended_at).toBeNull();
    expect((await callOf(t, other))?.ended_at).toBeNull();
  });

  it('a row without start, created by a function call within the window, counts by its creation time', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const lost = await callWithoutStart(t, at(-hours(2)));
    // Angelegt nach dem Ende des Zeitraums: noch nicht dran.
    await callWithoutStart(t, at(-minutes(5)));
    const filled = await callWithoutStart(t, at(-hours(3) + minutes(1)));
    r.history.addCall(entry(agentId, filled, at(-hours(3)), 200));

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t).sort()).toEqual(['end_missing', 'end_unknown']);
    expect((await callOf(t, lost))?.ended_at).toBeNull();
    expect(await callOf(t, filled)).toMatchObject({
      started_at: at(-hours(3)),
      duration_seconds: 200,
    });
  });

  it('a call rejected before pickup is no open call: never end_unknown, nothing changed', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    const rejected = await rejectedCall(t, at(-hours(2)));
    const before = await voiceCallsOf(migrator, t);

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual([]);
    expect(await voiceCallsOf(migrator, t)).toEqual(before);
    expect((await callOf(t, rejected))?.ended_at).toBeNull();
  });

  it('a truncated list counts as checked only up to its last start, and the restaurant stays due', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const listed = fakeProviderId('call_audit');
    r.history.addCall(entry(agentId, listed, at(-hours(5)), 60));
    // Lag hinter dem gekuerzten Ende: weder gemeldet noch geaendert.
    const later = await startedCall(t, agentId, at(-hours(2)));
    r.history.truncateNext();

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['call_missing']);
    expect((await callOf(t, later))?.ended_at).toBeNull();
    expect(await auditOf(t)).toEqual({ checked_until: at(-hours(5)), due_at: T0 });
  });

  it('rate_limited stops the pass, books no call and no checked time, and holds the restaurant back for 15 minutes', async () => {
    const r = rig();
    const a = await restaurant(r);
    const b = await restaurant(r);
    const callA = await startedCall(a.t, a.agentId, at(-hours(2)));
    const callB = await startedCall(b.t, b.agentId, at(-hours(2)));
    r.history.addCall(entry(a.agentId, callA, at(-hours(2)), 300));
    r.history.addCall(entry(b.agentId, callB, at(-hours(2)), 300));
    r.history.failNext('rate_limited', 429);

    const summary = await passAt(r, T0);

    expect(summary.runs).toEqual([expect.objectContaining({ tenants: 1, stopped: true })]);
    expect(r.history.requests).toHaveLength(1);
    expect(summary.notices).toEqual([]);
    // Bei gleicher Faelligkeit entscheidet die Kennung, welches zuerst dran war.
    const [held, other] = r.history.requests[0]?.agentIds[0] === a.agentId ? [a, b] : [b, a];
    // Ein dauerhaft gedrosseltes Restaurant verdraengt so die uebrigen nicht.
    expect(await auditOf(held.t)).toEqual({ checked_until: null, due_at: at(minutes(15)) });
    expect(await auditOf(other.t)).toBeUndefined();
    expect((await callOf(a.t, callA))?.ended_at).toBeNull();
    expect((await callOf(b.t, callB))?.ended_at).toBeNull();

    const next = await passAt(r, at(minutes(1)));
    expect(next.runs).toEqual([expect.objectContaining({ tenants: 1 })]);
    expect(r.history.requests.map((q) => q.agentIds)).toEqual([[held.agentId], [other.agentId]]);
  });

  it('a provider error books no call and no checked time; the restaurant is held back for 15 minutes', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const call = await startedCall(t, agentId, at(-hours(2)));
    r.history.addCall(entry(agentId, call, at(-hours(2)), 300));
    r.history.failNext('server_error', 500);

    const summary = await passAt(r, T0);

    expect(summary.notices).toEqual([]);
    expect(summary.logs).toEqual([
      expect.objectContaining({
        tenantId: t,
        level: 'warn',
        code: 'server_error',
        httpStatus: 500,
      }),
    ]);
    expect((await callOf(t, call))?.ended_at).toBeNull();
    expect(await auditOf(t)).toEqual({ checked_until: null, due_at: at(minutes(15)) });

    await passAt(r, at(minutes(14)));
    expect(r.history.requests).toHaveLength(1);
    const retried = await passAt(r, at(minutes(15)));
    expect(r.history.requests).toHaveLength(2);
    expect(noticesOf(retried, t)).toEqual(['end_missing']);
  });

  it('an error that waiting does not fix is reported with its code', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    r.history.failNext('unauthorized', 401);

    const summary = await passAt(r, T0);

    expect(summary.notices).toEqual([
      expect.objectContaining({ tenantId: t, code: 'unauthorized', httpStatus: 401 }),
    ]);
    expect(await auditOf(t)).toEqual({ checked_until: null, due_at: at(minutes(15)) });
  });

  it('notices and logs carry only the restaurant and a fixed code, never a call id', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const callId = fakeProviderId('call_audit');
    r.history.addCall(entry(agentId, callId, at(-hours(1)), 42));
    const summary = await passAt(r, T0);
    const text = JSON.stringify([summary.notices, summary.logs ?? []]);
    expect(text).not.toContain(callId);
    expect(text).not.toContain(agentId);
    for (const notice of summary.notices) {
      expect(Object.keys(notice).sort()).toEqual(['code', 'moduleKey', 'tenantId', 'timer']);
    }
  });

  it('reports a provider end at its maximum duration or by a provider error, like the end event', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const maxed = await startedCall(t, agentId, at(-hours(4)));
    const broken = fakeProviderId('call_audit');
    r.history.addCall(
      entry(agentId, maxed, at(-hours(4)), 600, 'ended', {
        kind: 'max_duration',
        code: 'max_duration',
      }),
    );
    r.history.addCall(
      entry(agentId, broken, at(-hours(3)), 12, 'ended', {
        kind: 'provider_error',
        code: 'speech_recognition',
      }),
    );

    // Schon vom Ende-Ereignis festgehalten: Gemeldet hat dieses, der Abgleich meldet nicht noch einmal.
    const alreadyEnded = await startedCall(t, agentId, at(-hours(2)));
    const maxedEntry = entry(agentId, alreadyEnded, at(-hours(2)), 600, 'ended', {
      kind: 'max_duration',
      code: 'max_duration',
    });
    const recorded = await recordCallEndedDiscardingQuotes(t, endedEventOf(maxedEntry));
    expect(recorded).toMatchObject({ ok: true, status: 'recorded' });
    r.history.addCall(maxedEntry);

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual([
      'end_missing',
      'max_duration',
      'call_missing',
      'provider_error',
    ]);
  });

  it('an ended entry without duration or end is reported as entry_incomplete', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const own = await startedCall(t, agentId, at(-hours(2)));
    r.history.addCall({ ...entry(agentId, own, at(-hours(2)), 30), duration_seconds: null });

    const summary = await passAt(r, T0);

    // Der Anbieter nennt ihn beendet: kein zweites `end_unknown` fuer denselben Anruf.
    expect(noticesOf(summary, t)).toEqual(['entry_incomplete']);
    expect((await callOf(t, own))?.ended_at).toBeNull();
  });

  it('reports window_gap once when the window had to be cut to the retention of the provider', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await seedAudit(t, at(-hours(30)), at(-hours(30)));

    const capped = await passAt(r, T0);
    expect(r.history.requests[0]?.from).toEqual(at(-hours(24)));
    expect(noticesOf(capped, t)).toEqual(['window_gap']);
    expect(await auditOf(t)).toEqual({ checked_until: at(-minutes(15)), due_at: at(hours(6)) });

    const next = await passAt(r, at(hours(6)));
    expect(noticesOf(next, t)).toEqual([]);
  });

  it('a window cut only by the overlap is no gap', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await seedAudit(t, at(-hours(23)), at(-hours(23)));

    const summary = await passAt(r, T0);

    expect(r.history.requests[0]?.from).toEqual(at(-hours(24)));
    expect(noticesOf(summary, t)).toEqual([]);
  });

  it('passing errors that keep the checked time older than 12 hours report audit_stale, at most once per 6 hours', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await seedAudit(t, at(-hours(11)), at(-hours(5)));
    const failAt = async (
      when: Date,
      error: 'timeout' | 'network' | 'server_error' | 'rate_limited',
    ) => {
      r.history.failNext(error);
      return noticesOf(await passAt(r, when), t);
    };

    expect(await failAt(T0, 'timeout')).toEqual([]);
    expect(await failAt(at(hours(1)), 'network')).toEqual(['audit_stale']);
    expect(await failAt(at(hours(1) + minutes(15)), 'server_error')).toEqual([]);
    expect(await failAt(at(hours(6) + minutes(45)), 'rate_limited')).toEqual([]);
    expect(await failAt(at(hours(7)), 'timeout')).toEqual(['audit_stale']);
    expect(await auditOf(t)).toEqual({
      checked_until: at(-hours(11)),
      due_at: at(hours(7) + minutes(15)),
    });
  });

  it('a truncated list without progress reports no_progress and holds the restaurant back', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    await seedAudit(t, at(-hours(3)), at(-hours(3)));
    r.history.truncateNext();

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['no_progress']);
    // Der Stand rueckt nicht zurueck, und das Restaurant laeuft nicht jede Minute.
    expect(await auditOf(t)).toEqual({ checked_until: at(-hours(3)), due_at: at(minutes(15)) });
  });

  it('a call held by another transaction stays unbooked; the window is not checked and the restaurant held back', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const held = await startedCall(t, agentId, at(-hours(2)));
    r.history.addCall(entry(agentId, held, at(-hours(2)), 300));
    const holder = await connectApp();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.tenant_id', $1, true)`, [t]);
      await holder.query('select 1 from voice_calls where provider_call_id = $1 for update', [
        held,
      ]);

      const summary = await passAt(r, T0);

      expect(noticesOf(summary, t)).toEqual([]);
      expect(summary.logs).toEqual([
        expect.objectContaining({ tenantId: t, level: 'warn', code: 'busy' }),
      ]);
    } finally {
      await holder.query('rollback').catch(() => {});
      await closeQuietly(holder);
    }
    expect((await callOf(t, held))?.ended_at).toBeNull();
    expect(await auditOf(t)).toEqual({ checked_until: null, due_at: at(minutes(15)) });
  });

  it('books no checked time if handing over a notice throws, and holds the restaurant back', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    r.history.addCall(entry(agentId, fakeProviderId('call_audit'), at(-hours(1)), 60));

    const summary = await passAt(r, T0, () => Promise.reject(new Error('Meldeweg gestoert')));

    expect(summary.failures).toEqual([
      expect.objectContaining({ reason: 'tenant_failed', tenantId: t }),
    ]);
    expect(await auditOf(t)).toEqual({ checked_until: null, due_at: at(minutes(15)) });
  });

  it('a throw while listing is a failed run that holds the restaurant back', async () => {
    const r = rig(() => Promise.reject(new Error('Testaufbau: Wurf beim Lesen')));
    const { t } = await restaurant(r);

    const summary = await passAt(r, T0);

    expect(summary.failures).toEqual([
      expect.objectContaining({ reason: 'tenant_failed', tenantId: t }),
    ]);
    expect(summary.notices).toEqual([]);
    expect(await auditOf(t)).toEqual({ checked_until: null, due_at: at(minutes(15)) });
  });

  it('a catch-up run reports each code once and puts the count in the log line', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    for (let i = 1; i <= 5; i += 1) {
      const callId = await startedCall(t, agentId, at(-hours(i + 1)));
      r.history.addCall(entry(agentId, callId, at(-hours(i + 1)), 60 * i));
    }

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['end_missing']);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'info', code: 'end_missing', count: 5 }),
    ]);
  });

  it('a never checked restaurant held up by passing errors reports audit_stale after 12 hours', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    const failAt = async (when: Date) => {
      r.history.failNext('timeout');
      return noticesOf(await passAt(r, when), t);
    };

    expect(await failAt(T0)).toEqual([]);
    expect(await failAt(at(hours(11) + minutes(45)))).toEqual([]);
    expect(await failAt(at(hours(12)))).toEqual(['audit_stale']);
    expect(await failAt(at(hours(12) + minutes(15)))).toEqual([]);
    expect(await failAt(at(hours(18)))).toEqual(['audit_stale']);
    expect(await auditOf(t)).toEqual({ checked_until: null, due_at: at(hours(18) + minutes(15)) });
  });

  it('a never checked restaurant first checked more than a day later reports window_gap', async () => {
    const r = rig();
    const late = await restaurant(r);
    const inTime = await restaurant(r);
    r.history.failNext('timeout');
    r.history.failNext('timeout');
    await passAt(r, T0);

    const summary = await passAt(r, at(hours(25)));

    expect(noticesOf(summary, late.t).concat(noticesOf(summary, inTime.t))).toEqual([
      'window_gap',
      'window_gap',
    ]);
    const next = await passAt(r, at(hours(31)));
    expect(next.notices).toEqual([]);

    const fresh = rig();
    const soon = await restaurant(fresh);
    fresh.history.failNext('timeout');
    await passAt(fresh, T0);
    expect(noticesOf(await passAt(fresh, at(hours(23))), soon.t)).toEqual([]);
  });

  it('reports unreadable entries of the provider once as entry_invalid, with their count in the log', async () => {
    const r = rig();
    const { t } = await restaurant(r);
    r.history.invalidNext(3);

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['entry_invalid']);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'warn', code: 'entry_invalid', count: 3 }),
    ]);
  });

  // Gescheitert beim Anbieter (Status `error` oder `not_connected`): Ein Ende-Ereignis kommt dafuer nicht sicher, und eine
  // Dauer gibt es nicht. Ohne eigene Zeile wuesste sonst niemand, dass ein Gast nicht durchkam.
  it('failed calls only the provider knows are counted and reported once per run as call_failed', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const callIds = [1, 2, 3].map(() => fakeProviderId('call_audit'));
    for (const [i, callId] of callIds.entries()) {
      r.history.addCall(
        entry(agentId, callId, at(-hours(i + 1)), 0, 'failed', {
          kind: 'provider_error',
          code: 'speech_recognition',
        }),
      );
    }

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['call_failed']);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'warn', code: 'call_failed', count: 3 }),
    ]);
    // Nur gemeldet: Ohne Dauer entsteht keine Zeile, die Abrechnung bleibt unberuehrt.
    expect(await voiceCallsOf(migrator, t)).toEqual([]);
    const handedOver = JSON.stringify([summary.notices, summary.logs]);
    for (const callId of callIds) expect(handedOver).not.toContain(callId);
  });

  it('a failed call without a start is counted too', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    r.history.leakNext([
      { ...entry(agentId, fakeProviderId('call_audit'), T0, 0, 'failed'), started_at: null },
    ]);

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['call_failed']);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'warn', code: 'call_failed', count: 1 }),
    ]);
  });

  it('a failed call whose end is known or that was rejected before pickup is not counted', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const ended = await startedCall(t, agentId, at(-hours(3)));
    const end = entry(agentId, ended, at(-hours(3)), 20);
    await recordCallEndedDiscardingQuotes(t, endedEventOf(end));
    const rejected = await rejectedCall(t, at(-hours(2)));
    r.history.addCall(entry(agentId, ended, at(-hours(3)), 0, 'failed'));
    r.history.addCall(entry(agentId, rejected, at(-hours(2)), 0, 'failed'));
    expect(noticesOf(await passAt(r, T0), t)).toEqual([]);
  });

  it('a call fluvo answered and that then failed counts as call_failed, not as an unknown end', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    const failed = await startedCall(t, agentId, at(-minutes(50)));
    r.history.addCall(entry(agentId, failed, at(-minutes(50)), 0, 'failed'));

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, t)).toEqual(['call_failed']);
    expect(summary.logs).toEqual([
      expect.objectContaining({ tenantId: t, level: 'warn', code: 'call_failed', count: 1 }),
    ]);
  });

  it("a failed call of another restaurant's agent never counts here, also if the provider returns it", async () => {
    // Jede Anfrage bekommt dieselben Eintraege, gleich fuer wessen Agenten sie fragt.
    const calls: VoiceCallHistoryEntry[] = [];
    const r = rig(async () => ({ ok: true, calls, truncated: false }));
    const a = await restaurant(r);
    const b = await restaurant(r);
    const foreign = entry(b.agentId, fakeProviderId('call_audit'), at(-hours(2)), 0, 'failed');
    calls.push(foreign, { ...foreign, started_at: null });

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, a.t)).toEqual([]);
    expect(noticesOf(summary, b.t)).toEqual(['call_failed']);
  });

  it('a row of another restaurant explains no failed call here, and it stays unchanged', async () => {
    const r = rig();
    const a = await restaurant(r);
    const b = await restaurant(r);
    const shared = await startedCall(a.t, a.agentId, at(-hours(2)));
    await recordCallEndedDiscardingQuotes(
      a.t,
      endedEventOf(entry(a.agentId, shared, at(-hours(2)), 60)),
    );
    r.history.addCall(entry(b.agentId, shared, at(-hours(2)), 0, 'failed'));
    const aBefore = await voiceCallsOf(migrator, a.t);

    const summary = await passAt(r, T0);

    expect(noticesOf(summary, b.t)).toEqual(['call_failed']);
    expect(noticesOf(summary, a.t)).toEqual([]);
    expect(await voiceCallsOf(migrator, a.t)).toEqual(aBefore);
    expect(await voiceCallsOf(migrator, b.t)).toEqual([]);
    expect(JSON.stringify(summary)).not.toContain(shared);
  });

  it('a call that cannot be booked is book_failed; the others are booked, the checked time stops before it', async () => {
    const r = rig();
    const { t, agentId } = await restaurant(r);
    // Eine Anruf-ID, die die Tabelle ablehnt: Das Buchen dieses einen Anrufs scheitert in der Datenbank.
    r.history.addCall(entry(agentId, 'call.unecht.kaputt', at(-hours(3)), 60));
    const later = fakeProviderId('call_audit');
    r.history.addCall(entry(agentId, later, at(-hours(2)), 90));

    const summary = await passAt(r, T0);

    expect(summary.failures).toEqual([]);
    expect(noticesOf(summary, t)).toEqual(['book_failed', 'call_missing']);
    expect(await callOf(t, later)).toMatchObject({ duration_seconds: 90 });
    expect(await auditOf(t)).toEqual({ checked_until: at(-hours(3)), due_at: at(hours(6)) });
    expect(JSON.stringify(summary)).not.toContain('kaputt');
  });
});
