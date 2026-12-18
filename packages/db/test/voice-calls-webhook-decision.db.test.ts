import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { fakeProviderId, voiceCallDecisionOf } from './helpers/seed-voice.js';

// Die Entscheidung vor dem Abheben je Anruf an `voice_calls.webhook_decision` (K28): nur die vier festen Werte, ohne
// Rufnummer, leer bei Anrufen ohne Webhook (etwa Web-Calls). Unter RLS sieht ein Restaurant nie die Entscheidung eines
// anderen. Rolle `fluvo_app`, erfundene IDs.

let migrator: Client;
let a: string;
let b: string;

async function asApp<T>(tenantId: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const app = await connectApp();
  try {
    await app.query('begin');
    try {
      await app.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await fn(app);
      await app.query('commit');
      return result;
    } catch (error) {
      await app.query('rollback').catch(() => {});
      throw error;
    }
  } finally {
    await app.end().catch(() => {});
  }
}

function insertDecision(
  tenantId: string,
  callId: string,
  decision: string | null,
  asTenant: string = tenantId,
): Promise<unknown> {
  return asApp(asTenant, (c) =>
    c.query(
      `insert into voice_calls (tenant_id, provider, provider_call_id, webhook_decision)
       values ($1, 'retell', $2, $3)`,
      [tenantId, callId, decision],
    ),
  );
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = (await seedTenant(migrator, { name: 'Test-Pizzeria Entscheidung A (erfunden)' })).id;
  b = (await seedTenant(migrator, { name: 'Test-Pizzeria Entscheidung B (erfunden)' })).id;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('voice_calls.webhook_decision (fluvo_app)', () => {
  it('takes each of the four decisions', async () => {
    for (const decision of ['accept_order', 'accept_fallback', 'reject', 'empty']) {
      const callId = fakeProviderId('call_decision');
      await insertDecision(a, callId, decision);
      expect(await voiceCallDecisionOf(migrator, a, callId)).toBe(decision);
    }
  });

  it('is empty for a call without a webhook', async () => {
    const callId = fakeProviderId('call_decision');
    await asApp(a, (c) =>
      c.query(
        `insert into voice_calls (tenant_id, provider, provider_call_id) values ($1, 'retell', $2)`,
        [a, callId],
      ),
    );
    expect(await voiceCallDecisionOf(migrator, a, callId)).toBeNull();
  });

  it('rejects any other value, a phone number above all', async () => {
    for (const value of ['maybe', 'ACCEPT_ORDER', '+493023125042', '']) {
      await expect(insertDecision(a, fakeProviderId('call_decision'), value)).rejects.toMatchObject(
        { code: '23514' },
      );
    }
  });

  it('the check names exactly the four decisions', async () => {
    const res = await migrator.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def from pg_constraint c
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
        where c.conrelid = 'voice_calls'::regclass and c.contype = 'c'
          and a.attname = 'webhook_decision'`,
    );
    expect(res.rows).toHaveLength(1);
    const def = res.rows[0]?.def ?? '';
    for (const decision of ['accept_order', 'accept_fallback', 'reject', 'empty']) {
      expect(def).toContain(`'${decision}'`);
    }
  });

  it('a restaurant never sees the decision of another', async () => {
    const callId = fakeProviderId('call_decision');
    await insertDecision(a, callId, 'accept_fallback');
    const seen = await asApp(b, (c) =>
      c.query('select webhook_decision from voice_calls where provider_call_id = $1', [callId]),
    );
    expect(seen.rows).toEqual([]);
    expect(await voiceCallDecisionOf(migrator, a, callId)).toBe('accept_fallback');
  });

  it('a restaurant cannot record a decision for another', async () => {
    await expect(
      insertDecision(b, fakeProviderId('call_decision'), 'reject', a),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('cannot be changed once recorded: an UPDATE of the column is denied', async () => {
    const callId = fakeProviderId('call_decision');
    await insertDecision(a, callId, 'accept_order');
    await expect(
      asApp(a, (c) =>
        c.query(`update voice_calls set webhook_decision = 'reject' where provider_call_id = $1`, [
          callId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await voiceCallDecisionOf(migrator, a, callId)).toBe('accept_order');
  });
});
