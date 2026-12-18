import {
  CreateVoiceAgentResultSchema,
  PublishVoiceAgentResultSchema,
  SyncVoiceAgentResultSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Gesamtergebnisse von `sync` und `publish` über beide Rollen (ADR 0068): Gelingen beide, trägt das Ergebnis des
// Bestell-Agenten den des Notfall-Agenten als `fallback`; dann muss dieser `fallback` ein gelungenes Ergebnis sein, nie
// ein gescheitertes — „oben ok, Notfall gescheitert" darf es nicht geben. Scheitern beide, hängt das gescheiterte
// Ergebnis des Notfall-Agenten als `fallback` am Fehler des Bestell-Agenten, damit sein Fehler nicht verlorengeht.

const syncOk = { ok: true, outcome: 'unchanged' } as const;
const syncFailure = { ok: false, error: 'busy' } as const;
const syncProvider = {
  ok: false,
  error: 'provider_error',
  code: 'server_error',
  status: 'pending',
} as const;

const publishOk = { ok: true, status: 'published', published_version: 0 } as const;
const publishFailure = { ok: false, error: 'not_synced' } as const;

describe('SyncVoiceAgentResultSchema: the embedded fallback', () => {
  it('accepts a successful fallback on a successful result', () => {
    const result = SyncVoiceAgentResultSchema.safeParse({
      ...syncOk,
      fallback: { ok: true, outcome: 'written', status: 'synced', published: false },
    });
    expect(result.success).toBe(true);
  });

  it('rejects a failed fallback on a successful result', () => {
    const result = SyncVoiceAgentResultSchema.safeParse({ ...syncOk, fallback: syncFailure });
    expect(result.success).toBe(false);
  });

  it('rejects a failed provider fallback on a successful result', () => {
    const result = SyncVoiceAgentResultSchema.safeParse({ ...syncOk, fallback: syncProvider });
    expect(result.success).toBe(false);
  });

  it('carries the failed fallback on a failed result so its error is not lost', () => {
    const result = SyncVoiceAgentResultSchema.safeParse({
      ...syncFailure,
      role: 'order',
      fallback: syncProvider,
    });
    expect(result.success).toBe(true);
  });

  it('still accepts a plain failure without a fallback', () => {
    expect(SyncVoiceAgentResultSchema.safeParse({ ...syncFailure, role: 'order' }).success).toBe(
      true,
    );
  });
});

describe('CreateVoiceAgentResultSchema: the embedded fallback', () => {
  const agent = (id: string) => ({
    voice_agent_id: `7e57e57e-0000-4000-8000-0000000000${id}`,
    provider_agent_id: `agent_unecht_${id}`,
    status: 'failed',
  });

  it('carries a failed read-back of each agent with its own code and HTTP status', () => {
    const result = {
      ok: true,
      ...agent('d1'),
      read_back_error: 'timeout',
      fallback: {
        ...agent('d2'),
        read_back_error: 'unauthorized',
        read_back_http_status: 401,
      },
    };
    expect(CreateVoiceAgentResultSchema.safeParse(result)).toEqual({ success: true, data: result });
  });
});

describe('PublishVoiceAgentResultSchema: the embedded fallback', () => {
  it('accepts a successful fallback on a successful result', () => {
    const result = PublishVoiceAgentResultSchema.safeParse({
      ...publishOk,
      fallback: { ok: true, status: 'already_published', published_version: 0 },
    });
    expect(result.success).toBe(true);
  });

  it('rejects a failed fallback on a successful result', () => {
    const result = PublishVoiceAgentResultSchema.safeParse({
      ...publishOk,
      fallback: publishFailure,
    });
    expect(result.success).toBe(false);
  });

  it('carries the failed fallback on a failed result so its error is not lost', () => {
    const result = PublishVoiceAgentResultSchema.safeParse({
      ...publishFailure,
      role: 'order',
      fallback: { ok: false, error: 'provider_error', code: 'server_error', step: 'publish' },
    });
    expect(result.success).toBe(true);
  });
});
