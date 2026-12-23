import { randomUUID } from 'node:crypto';
import { recordOperatorAccess } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { RecordOperatorAccessInput } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Beginn und Ende eines Betreiber-Zugriffs im Event-Log des Restaurants (ADR 0075 Punkt 4): genau ein Ereignis je
// Aufruf, ohne Bestellbezug, ohne Payload, ohne Idempotenz-Schlüssel, mit dem Akteur `operator:<Konto-ID>`, den der
// Befehl selbst bildet. Geschrieben unter `withTenant`, gelesen mit der Laufzeitrolle `fluvo_app` unter dem Tenant
// (RLS greift). Zwei Restaurants: Was in A steht, sieht B nie. Erfundene Testdaten.

interface StoredEvent {
  readonly id: string;
  readonly type: string;
  readonly actor: string;
  readonly order_id: string | null;
  readonly seq: string | null;
  readonly payload: unknown;
  readonly idempotency_key: string | null;
}

describe('recordOperatorAccess', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function freshTenant(label: string): Promise<string> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria ${label} ${randomUUID().slice(0, 8)} (erfunden)`,
    });
    return tenant.id;
  }

  async function eventsOf(tenantId: string): Promise<readonly StoredEvent[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<StoredEvent>(
        `select id::text as id, type, actor, order_id::text as order_id, seq::text as seq, payload,
                idempotency_key
           from order_events order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  // Leer heißt: keine Werte, gleich ob die Spalte null oder ein leeres Objekt trägt.
  const payloadOf = (event: StoredEvent | undefined): unknown => event?.payload ?? {};

  it.each([
    ['entered', 'operator.entered'],
    ['left', 'operator.left'],
  ] as const)('%s appends exactly one %s without order, payload or key', async (event, type) => {
    const tenantId = await freshTenant(`Zugriff ${event}`);
    const accountId = randomUUID();

    const result = await withTenant(tenantId, (tx) =>
      recordOperatorAccess(tx, { event, account_id: accountId }),
    );

    expect(result).toMatchObject({ ok: true });
    const events = await eventsOf(tenantId);
    expect(events).toHaveLength(1);
    const written = events[0];
    expect(written).toMatchObject({
      type,
      actor: `operator:${accountId}`,
      order_id: null,
      seq: null,
      idempotency_key: null,
    });
    expect(payloadOf(written)).toEqual({});
  });

  it('writes a new entry on every call: two accesses are two entries each', async () => {
    const tenantId = await freshTenant('Zwei Zugriffe');
    const accountId = randomUUID();
    for (const event of ['entered', 'left', 'entered', 'left'] as const) {
      const result = await withTenant(tenantId, (tx) =>
        recordOperatorAccess(tx, { event, account_id: accountId }),
      );
      expect(result).toMatchObject({ ok: true });
    }
    const types = (await eventsOf(tenantId)).map((e) => e.type).sort();
    expect(types).toEqual([
      'operator.entered',
      'operator.entered',
      'operator.left',
      'operator.left',
    ]);
  });

  it('a malformed account id is invalid_input and writes nothing', async () => {
    const tenantId = await freshTenant('Falsches Konto');
    for (const accountId of ['not-a-uuid', '', `operator:${randomUUID()}`]) {
      const result = await withTenant(tenantId, (tx) =>
        recordOperatorAccess(tx, { event: 'entered', account_id: accountId }),
      );
      expect(result, accountId).toEqual({ ok: false, error: 'invalid_input' });
    }
    expect(await eventsOf(tenantId)).toEqual([]);
  });

  // Kein Aufrufer kann einen Beginn unter einer Person des Restaurants schreiben.
  it('an actor handed in by the caller is invalid_input and writes nothing', async () => {
    const tenantId = await freshTenant('Fremder Akteur');
    // Typ absichtlich erweitert (kein Cast): so kommt das Fremdfeld durch die Signatur zum Schema.
    const withActor: RecordOperatorAccessInput & { readonly actor: string } = {
      event: 'entered',
      account_id: randomUUID(),
      actor: `user:${randomUUID()}`,
    };
    const result = await withTenant(tenantId, (tx) => recordOperatorAccess(tx, withActor));
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await eventsOf(tenantId)).toEqual([]);
  });

  it('a payload handed in by the caller is invalid_input and writes nothing', async () => {
    const tenantId = await freshTenant('Fremde Payload');
    const withPayload: RecordOperatorAccessInput & { readonly payload: Record<string, string> } = {
      event: 'left',
      account_id: randomUUID(),
      payload: { contact_phone: '+49 30 23125 475' },
    };
    const result = await withTenant(tenantId, (tx) => recordOperatorAccess(tx, withPayload));
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await eventsOf(tenantId)).toEqual([]);
  });

  describe('two restaurants', () => {
    it('an access written in A is visible in A and never in B', async () => {
      const a = await freshTenant('Zugriff A');
      const b = await freshTenant('Zugriff B');
      const accountId = randomUUID();

      await withTenant(a, (tx) =>
        recordOperatorAccess(tx, { event: 'entered', account_id: accountId }),
      );
      await withTenant(a, (tx) =>
        recordOperatorAccess(tx, { event: 'left', account_id: accountId }),
      );

      expect((await eventsOf(a)).map((e) => e.type)).toEqual(['operator.entered', 'operator.left']);
      expect(await eventsOf(b)).toEqual([]);
    });

    it('the restaurant comes only from the transaction: A and B each get their own entry', async () => {
      const a = await freshTenant('Eigen A');
      const b = await freshTenant('Eigen B');
      const accountId = randomUUID();

      await withTenant(a, (tx) =>
        recordOperatorAccess(tx, { event: 'left', account_id: accountId }),
      );
      await withTenant(b, (tx) =>
        recordOperatorAccess(tx, { event: 'entered', account_id: accountId }),
      );

      expect((await eventsOf(a)).map((e) => e.type)).toEqual(['operator.left']);
      expect((await eventsOf(b)).map((e) => e.type)).toEqual(['operator.entered']);
    });
  });
});
