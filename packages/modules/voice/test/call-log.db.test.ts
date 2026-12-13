import { recordCallEndedDiscardingQuotes, recordCallStarted } from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedTenant,
  voiceCallsOf,
  type DbClient,
} from '@fluvo/db/testing';
import type { VoiceCallEnded, VoiceCallStarted } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Anrufe festhalten (Migration 0050), als `fluvo_app` unter RLS; das Ende auf dem Weg, der die Angebote des Anrufs
// verwirft (hier gibt es keine). Idempotent ueber (Anruf-ID, Ereignis): derselbe
// Beginn zweimal ergibt eine Zeile, dasselbe Ende zweimal aendert nur beim ersten Mal, ein Ende vor dem Beginn geht
// auch. Eine Anruf-ID eines anderen Restaurants ergibt `foreign_call` — ohne Fehler und ohne Aenderung, obwohl die
// fremde Zeile fuer den Schreibenden unsichtbar ist. Erfundene IDs.

const STARTED = new Date('2026-12-01T10:00:00.000Z');
const ENDED = new Date('2026-12-01T10:12:34.000Z');
const LATER_END = new Date('2026-12-01T10:20:00.000Z');

let migrator: DbClient;
let a: string;
let b: string;

function started(callId: string, at: Date = STARTED): VoiceCallStarted {
  return {
    kind: 'call_started',
    provider: 'retell',
    provider_call_id: callId,
    provider_agent_id: 'agent_unecht_log',
    started_at: at,
  };
}

function ended(
  callId: string,
  opts: { readonly endedAt?: Date; readonly seconds?: number } = {},
): VoiceCallEnded {
  return {
    kind: 'call_ended',
    provider: 'retell',
    provider_call_id: callId,
    provider_agent_id: 'agent_unecht_log',
    started_at: STARTED,
    ended_at: opts.endedAt ?? ENDED,
    duration_seconds: opts.seconds ?? 754,
    end_reason: { kind: 'normal', code: 'caller_hangup' },
  };
}

async function rowsFor(tenantId: string, callId: string) {
  return (await voiceCallsOf(migrator, tenantId)).filter((row) => row.provider_call_id === callId);
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = (await seedTenant(migrator, { name: 'Test-Pizzeria Anrufbuch A (erfunden)' })).id;
  b = (await seedTenant(migrator, { name: 'Test-Pizzeria Anrufbuch B (erfunden)' })).id;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('recordCallStarted', () => {
  it('records a new call with its start and nothing else', async () => {
    const callId = fakeProviderId('call_log');
    expect(await recordCallStarted(a, started(callId))).toEqual({ ok: true, status: 'recorded' });
    expect(await rowsFor(a, callId)).toEqual([
      {
        tenant_id: a,
        provider: 'retell',
        provider_call_id: callId,
        started_at: STARTED,
        ended_at: null,
        duration_seconds: null,
        outcome: null,
      },
    ]);
  });

  it('the same start twice keeps one row and reports a duplicate', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallStarted(a, started(callId));
    expect(await recordCallStarted(a, started(callId, LATER_END))).toEqual({
      ok: true,
      status: 'duplicate',
    });
    const rows = await rowsFor(a, callId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.started_at).toEqual(STARTED);
  });
});

describe('recordCallEndedDiscardingQuotes', () => {
  it('sets end and duration on a started call', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallStarted(a, started(callId));
    expect(await recordCallEndedDiscardingQuotes(a, ended(callId))).toEqual({
      ok: true,
      status: 'recorded',
      discarded: 0,
    });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: STARTED, ended_at: ENDED, duration_seconds: 754 }),
    ]);
  });

  it('the same end twice changes the call only the first time', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallStarted(a, started(callId));
    await recordCallEndedDiscardingQuotes(a, ended(callId));
    expect(
      await recordCallEndedDiscardingQuotes(
        a,
        ended(callId, { endedAt: LATER_END, seconds: 1200 }),
      ),
    ).toEqual({
      ok: true,
      status: 'duplicate',
      discarded: 0,
    });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ ended_at: ENDED, duration_seconds: 754 }),
    ]);
  });

  it('an end before its start records the call, and the late start changes nothing', async () => {
    const callId = fakeProviderId('call_log');
    expect(await recordCallEndedDiscardingQuotes(a, ended(callId))).toEqual({
      ok: true,
      status: 'recorded',
      discarded: 0,
    });
    expect(await recordCallStarted(a, started(callId, LATER_END))).toMatchObject({ ok: true });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: STARTED, ended_at: ENDED, duration_seconds: 754 }),
    ]);
  });
});

describe('recordCallEndedDiscardingQuotes without any start', () => {
  it('records the call with end and duration, its start unknown', async () => {
    const callId = fakeProviderId('call_log');
    const event: VoiceCallEnded = { ...ended(callId), started_at: null };
    expect(await recordCallEndedDiscardingQuotes(a, event)).toEqual({
      ok: true,
      status: 'recorded',
      discarded: 0,
    });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: null, ended_at: ENDED, duration_seconds: 754 }),
    ]);
  });

  it('a start arriving afterwards fills the unknown start, and only once', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallEndedDiscardingQuotes(a, { ...ended(callId), started_at: null });
    expect(await recordCallStarted(a, started(callId))).toEqual({ ok: true, status: 'recorded' });
    expect(await recordCallStarted(a, started(callId, LATER_END))).toEqual({
      ok: true,
      status: 'duplicate',
    });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: STARTED, ended_at: ENDED, duration_seconds: 754 }),
    ]);
  });

  it('B cannot fill the unknown start of a call of A', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallEndedDiscardingQuotes(a, { ...ended(callId), started_at: null });
    expect(await recordCallStarted(b, started(callId))).toEqual({
      ok: false,
      error: 'foreign_call',
    });
    expect(await rowsFor(a, callId)).toEqual([expect.objectContaining({ started_at: null })]);
  });
});

describe('the same end arriving twice at the same time', () => {
  it('without a row yet: one is recorded, the other is a duplicate', async () => {
    const callId = fakeProviderId('call_log');
    const results = await Promise.all([
      recordCallEndedDiscardingQuotes(a, ended(callId)),
      recordCallEndedDiscardingQuotes(a, ended(callId, { endedAt: LATER_END, seconds: 1200 })),
    ]);
    expect(results.map((r) => (r.ok ? r.status : r.error)).sort()).toEqual([
      'duplicate',
      'recorded',
    ]);
    expect(await rowsFor(a, callId)).toHaveLength(1);
  });

  it('on a started call: one is recorded, the other is a duplicate', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallStarted(a, started(callId));
    const results = await Promise.all([
      recordCallEndedDiscardingQuotes(a, ended(callId)),
      recordCallEndedDiscardingQuotes(a, ended(callId, { endedAt: LATER_END, seconds: 1200 })),
    ]);
    expect(results.map((r) => (r.ok ? r.status : r.error)).sort()).toEqual([
      'duplicate',
      'recorded',
    ]);
    const rows = await rowsFor(a, callId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ended_at).not.toBeNull();
  });
});

describe('a call id of another restaurant', () => {
  it('B starting a call with the id of A gets foreign_call, and nothing changes for A or B', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallStarted(a, started(callId));
    expect(await recordCallStarted(b, started(callId, LATER_END))).toEqual({
      ok: false,
      error: 'foreign_call',
    });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: STARTED, ended_at: null }),
    ]);
    expect(await rowsFor(b, callId)).toEqual([]);
  });

  it('B ending a call of A gets foreign_call and does not end it', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallStarted(a, started(callId));
    expect(await recordCallEndedDiscardingQuotes(b, ended(callId))).toEqual({
      ok: false,
      error: 'foreign_call',
    });
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ ended_at: null, duration_seconds: null }),
    ]);
    expect(await rowsFor(b, callId)).toEqual([]);
  });

  it('B ending a call that A ended already gets foreign_call as well', async () => {
    const callId = fakeProviderId('call_log');
    await recordCallEndedDiscardingQuotes(a, ended(callId));
    expect(await recordCallEndedDiscardingQuotes(b, ended(callId, { endedAt: LATER_END }))).toEqual(
      {
        ok: false,
        error: 'foreign_call',
      },
    );
    expect(await rowsFor(a, callId)).toEqual([expect.objectContaining({ ended_at: ENDED })]);
  });
});

describe('start and end, or two restaurants, at the same time', () => {
  it('start and end of the same call at once: one row with both times', async () => {
    const callId = fakeProviderId('call_log');
    const results = await Promise.all([
      recordCallStarted(a, started(callId)),
      recordCallEndedDiscardingQuotes(a, ended(callId)),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await rowsFor(a, callId)).toEqual([
      expect.objectContaining({ started_at: STARTED, ended_at: ENDED, duration_seconds: 754 }),
    ]);
  });

  it('A and B with the same call id at once: one row for the winner, foreign_call for the other', async () => {
    const callId = fakeProviderId('call_log');
    const [forA, forB] = await Promise.all([
      recordCallStarted(a, started(callId)),
      recordCallStarted(b, started(callId)),
    ]);
    const outcomes = [forA, forB].map((r) => (r.ok ? r.status : r.error)).sort();
    expect(outcomes).toEqual(['foreign_call', 'recorded']);
    const rowsA = await rowsFor(a, callId);
    const rowsB = await rowsFor(b, callId);
    expect(rowsA.length + rowsB.length).toBe(1);
    expect(forA.ok ? rowsA : rowsB).toHaveLength(1);
  });
});
