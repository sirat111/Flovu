import { combinePublishResults, combineSyncResults } from '@fluvo/module-voice';
import {
  PublishVoiceAgentResultSchema,
  SyncVoiceAgentResultSchema,
  type PublishVoiceAgentResult,
  type SyncVoiceAgentResult,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Beide Rollen zu einem Ergebnis zusammenfassen (ADR 0068): Scheitert der Bestell-Agent, ist das Ergebnis seiner mit
// `role`, und scheitert auch der Notfall-Agent, haengt dessen Ergebnis als `fallback` daran, damit sein Fehler nicht
// verlorengeht. Scheitert nur der Notfall-Agent, ist das Ergebnis seiner. Gelingen beide, traegt der Bestell-Agent den
// Notfall-Teil. Jedes Ergebnis muss sein Schema erfuellen.

const syncOk: SyncVoiceAgentResult = { ok: true, outcome: 'unchanged' };
const syncOk2: SyncVoiceAgentResult = {
  ok: true,
  outcome: 'written',
  status: 'synced',
  published: false,
};
const syncFail: SyncVoiceAgentResult = { ok: false, error: 'busy' };
const syncProvider: SyncVoiceAgentResult = {
  ok: false,
  error: 'provider_error',
  code: 'server_error',
  status: 'pending',
};

const pubOk: PublishVoiceAgentResult = { ok: true, status: 'published', published_version: 0 };
const pubOk2: PublishVoiceAgentResult = {
  ok: true,
  status: 'already_published',
  published_version: 0,
};
const pubFail: PublishVoiceAgentResult = { ok: false, error: 'not_synced' };
const pubProvider: PublishVoiceAgentResult = {
  ok: false,
  error: 'provider_error',
  code: 'server_error',
  step: 'publish',
};

describe('combineSyncResults', () => {
  it('both ok: the order result carries the fallback result', () => {
    const result = combineSyncResults(syncOk, syncOk2);
    expect(result).toEqual({ ...syncOk, fallback: syncOk2 });
    expect(SyncVoiceAgentResultSchema.safeParse(result).success).toBe(true);
  });

  it('only the fallback failed: the result is the fallback error with its role', () => {
    const result = combineSyncResults(syncOk, syncFail);
    expect(result).toEqual({ ...syncFail, role: 'fallback' });
    expect(SyncVoiceAgentResultSchema.safeParse(result).success).toBe(true);
  });

  it('only the order failed: the order error carries the synced fallback so it is not lost', () => {
    const result = combineSyncResults(syncFail, syncOk2);
    expect(result).toEqual({ ...syncFail, role: 'order', fallback: syncOk2 });
    expect(SyncVoiceAgentResultSchema.safeParse(result).success).toBe(true);
  });

  it('both failed: the order error carries the failed fallback so its error is not lost', () => {
    const result = combineSyncResults(syncFail, syncProvider);
    expect(result).toEqual({ ...syncFail, role: 'order', fallback: syncProvider });
    expect(SyncVoiceAgentResultSchema.safeParse(result).success).toBe(true);
  });
});

describe('combinePublishResults', () => {
  it('both ok: the order result carries the fallback result', () => {
    const result = combinePublishResults(pubOk, pubOk2);
    expect(result).toEqual({ ...pubOk, fallback: pubOk2 });
    expect(PublishVoiceAgentResultSchema.safeParse(result).success).toBe(true);
  });

  it('only the fallback failed: the result is the fallback error with its role', () => {
    const result = combinePublishResults(pubOk, pubFail);
    expect(result).toEqual({ ...pubFail, role: 'fallback' });
    expect(PublishVoiceAgentResultSchema.safeParse(result).success).toBe(true);
  });

  it('only the order failed: the order error carries the published fallback so it is not lost', () => {
    const result = combinePublishResults(pubFail, pubOk2);
    expect(result).toEqual({ ...pubFail, role: 'order', fallback: pubOk2 });
    expect(PublishVoiceAgentResultSchema.safeParse(result).success).toBe(true);
  });

  it('both failed: the order error carries the failed fallback so its error is not lost', () => {
    const result = combinePublishResults(pubFail, pubProvider);
    expect(result).toEqual({ ...pubFail, role: 'order', fallback: pubProvider });
    expect(PublishVoiceAgentResultSchema.safeParse(result).success).toBe(true);
  });
});
