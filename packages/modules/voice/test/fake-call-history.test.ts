import { createFakeCallHistory } from '@fluvo/module-voice/testing';
import type { VoiceCallHistoryEntry } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Attrappe der Anrufliste fuer Tests der Aufrufer: haelt Anrufe je Agent, filtert nach Agenten und Zeitraum wie der
// echte Adapter, schreibt jede Anfrage mit, spielt Fehler ein und gibt auf Wunsch absichtlich fremde Eintraege zurueck,
// damit der Aufrufer zeigen kann, dass er sie verwirft. Erfundene Kennungen.

const OWN = 'agent_unecht_attrappe_eigen';
const OTHER = 'agent_unecht_attrappe_andere';
const FROM = new Date('2026-12-10T00:00:00.000Z');
const TO = new Date('2026-12-11T00:00:00.000Z');

function entry(callId: string, agentId: string, startedAt: Date | null): VoiceCallHistoryEntry {
  return {
    provider_call_id: callId,
    provider_agent_id: agentId,
    status: 'ended',
    started_at: startedAt,
    ended_at: startedAt === null ? null : new Date(startedAt.getTime() + 60_000),
    duration_seconds: startedAt === null ? null : 60,
    end_reason: { kind: 'normal', code: 'caller_hangup' },
  };
}

describe('createFakeCallHistory', () => {
  it('lists the calls of the asked agents within the period, oldest first', async () => {
    const fake = createFakeCallHistory();
    const late = entry('call_unecht_spaet', OWN, new Date('2026-12-10T20:00:00.000Z'));
    const early = entry('call_unecht_frueh', OWN, new Date('2026-12-10T08:00:00.000Z'));
    fake.addCall(late);
    fake.addCall(early);
    fake.addCall(entry('call_unecht_davor', OWN, new Date('2026-12-09T23:59:59.000Z')));
    fake.addCall(entry('call_unecht_danach', OWN, new Date('2026-12-11T00:00:00.001Z')));
    fake.addCall(entry('call_unecht_andere', OTHER, new Date('2026-12-10T09:00:00.000Z')));
    fake.addCall(entry('call_unecht_ohne_beginn', OWN, null));

    expect(fake.provider).toBe('retell');
    expect(await fake.listCalls({ agentIds: [OWN], from: FROM, to: TO })).toEqual({
      ok: true,
      calls: [early, late],
      truncated: false,
    });
  });

  it('records every request', async () => {
    const fake = createFakeCallHistory();
    await fake.listCalls({ agentIds: [OWN, OTHER], from: FROM, to: TO });
    expect(fake.requests).toEqual([{ agentIds: [OWN, OTHER], from: FROM, to: TO }]);
  });

  it('fails the next requests with the given codes, in order, then answers again', async () => {
    const fake = createFakeCallHistory();
    fake.failNext('rate_limited', 429);
    fake.failNext('network');
    const input = { agentIds: [OWN], from: FROM, to: TO };
    expect(await fake.listCalls(input)).toEqual({
      ok: false,
      error: 'rate_limited',
      httpStatus: 429,
    });
    expect(await fake.listCalls(input)).toEqual({ ok: false, error: 'network' });
    expect(await fake.listCalls(input)).toEqual({ ok: true, calls: [], truncated: false });
    expect(fake.requests).toHaveLength(3);
  });

  it('returns foreign entries once on purpose, so the caller can show it drops them', async () => {
    const fake = createFakeCallHistory();
    const foreign = entry('call_unecht_fremd', OTHER, new Date('2026-12-10T09:00:00.000Z'));
    fake.addCall(entry('call_unecht_eigen', OWN, new Date('2026-12-10T10:00:00.000Z')));
    fake.leakNext([foreign]);
    const input = { agentIds: [OWN], from: FROM, to: TO };
    const first = await fake.listCalls(input);
    expect(first.ok && first.calls.map((call) => call.provider_call_id)).toEqual([
      'call_unecht_eigen',
      'call_unecht_fremd',
    ]);
    const second = await fake.listCalls(input);
    expect(second.ok && second.calls.map((call) => call.provider_call_id)).toEqual([
      'call_unecht_eigen',
    ]);
  });

  it('can say the list is truncated', async () => {
    const fake = createFakeCallHistory();
    fake.truncateNext();
    expect(await fake.listCalls({ agentIds: [OWN], from: FROM, to: TO })).toEqual({
      ok: true,
      calls: [],
      truncated: true,
    });
  });
});
