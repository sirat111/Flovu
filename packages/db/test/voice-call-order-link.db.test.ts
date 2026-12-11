import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';
import { fakeProviderId } from './helpers/seed-voice.js';

// Messvorgabe der Telefon-KI (ADR 0069): Ein Anruf, der eine Bestellung angelegt hat, nennt sie in `voice_calls.order_id`.
// Die Datenbank haelt dazu:
//  - Die Bestellung gehoert demselben Restaurant wie der Anruf (zusammengesetzter Fremdschluessel `tenant_id, order_id`);
//    eine Bestellung eines anderen Restaurants laesst sich nicht eintragen, auch wenn ihre ID bekannt ist.
//  - Eine Bestellung gehoert zu hoechstens einem Anruf.
//  - Eine Bestellung steht nur an einem Anruf mit dem Ergebnis `ordered`.
// `fluvo_app` traegt die Bestellung nachtraeglich ein (Spalten-Recht), zusammen mit dem Ergebnis. Erfundene IDs.

describe('voice_calls.order_id (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let a: SeededTenant;
  let b: SeededTenant;

  async function insertCall(
    tenantId: string,
    fields: { readonly orderId?: string | null; readonly outcome?: string | null } = {},
  ): Promise<string> {
    const id = randomUUID();
    await runAsTenant(app, tenantId, async () => {
      await app.query(
        `insert into voice_calls (id, tenant_id, provider, provider_call_id, outcome, order_id)
         values ($1, $2, 'retell', $3, $4, $5)`,
        [id, tenantId, fakeProviderId('call_link'), fields.outcome ?? null, fields.orderId ?? null],
      );
    });
    return id;
  }

  async function linkCall(
    tenantId: string,
    callId: string,
    orderId: string,
    outcome = 'ordered',
  ): Promise<number | null> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query(
        `update voice_calls set order_id = $2, outcome = $3 where id = $1`,
        [callId, orderId, outcome],
      );
      return res.rowCount;
    });
  }

  async function orderIdOf(tenantId: string, callId: string): Promise<string | null | undefined> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ order_id: string | null }>(
        'select order_id from voice_calls where id = $1',
        [callId],
      );
      return res.rows[0]?.order_id;
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Anruf-Bestellung A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Anruf-Bestellung B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('is an optional uuid column', async () => {
    const res = await migrator.query<{ data_type: string; is_nullable: string }>(
      `select data_type, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'voice_calls' and column_name = 'order_id'`,
    );
    expect(res.rows).toEqual([{ data_type: 'uuid', is_nullable: 'YES' }]);
  });

  it('a call starts without an order', async () => {
    const call = await insertCall(a.id);
    expect(await orderIdOf(a.id, call)).toBeNull();
  });

  it('A links its call to its own order together with the outcome ordered', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id);

    expect(await linkCall(a.id, call, order)).toBe(1);
    expect(await orderIdOf(a.id, call)).toBe(order);
  });

  it('A creates a call row that names its own order right away', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id, { orderId: order, outcome: 'ordered' });
    expect(await orderIdOf(a.id, call)).toBe(order);
  });

  it('A cannot link its call to an order of B, even knowing its id (23503)', async () => {
    const orderOfB = await seedOrder(migrator, b.id, randomUUID());
    const call = await insertCall(a.id);

    await expect(linkCall(a.id, call, orderOfB)).rejects.toMatchObject({ code: '23503' });
    expect(await orderIdOf(a.id, call)).toBeNull();
  });

  it('A cannot create a call row that names an order of B (23503)', async () => {
    const orderOfB = await seedOrder(migrator, b.id, randomUUID());
    await expect(insertCall(a.id, { orderId: orderOfB, outcome: 'ordered' })).rejects.toMatchObject(
      { code: '23503' },
    );
  });

  it('rejects an order id that belongs to no order (23503)', async () => {
    const call = await insertCall(a.id);
    await expect(linkCall(a.id, call, randomUUID())).rejects.toMatchObject({ code: '23503' });
  });

  it('a second call with the same order fails (23505)', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const first = await insertCall(a.id);
    const second = await insertCall(a.id);
    expect(await linkCall(a.id, first, order)).toBe(1);

    await expect(linkCall(a.id, second, order)).rejects.toMatchObject({ code: '23505' });
    expect(await orderIdOf(a.id, second)).toBeNull();
  });

  it('many calls without an order stay allowed', async () => {
    await insertCall(a.id, { outcome: 'no_order' });
    await insertCall(a.id, { outcome: 'no_order' });
    await expect(insertCall(a.id, { outcome: 'escalated' })).resolves.toEqual(expect.any(String));
  });

  it.each([
    ['escalated', 'escalated'],
    ['no_order', 'no_order'],
  ] as const)('rejects an order at a call with the outcome %s (23514)', async (_label, outcome) => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id);
    await expect(linkCall(a.id, call, order, outcome)).rejects.toMatchObject({ code: '23514' });
  });

  it('rejects an order at a call without an outcome (23514)', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    await expect(insertCall(a.id, { orderId: order, outcome: null })).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('B cannot link a call of A: the update hits no row', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id);

    expect(await linkCall(b.id, call, order)).toBe(0);
    expect(await orderIdOf(a.id, call)).toBeNull();
  });

  it('a linked order cannot be cleared (23001), the call keeps it', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id, { orderId: order, outcome: 'ordered' });

    await expect(
      runAsTenant(app, a.id, () =>
        app.query('update voice_calls set order_id = null where id = $1', [call]),
      ),
    ).rejects.toMatchObject({ code: '23001' });
    expect(await orderIdOf(a.id, call)).toBe(order);
  });

  it('a linked order cannot be swapped for another own order (23001)', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const other = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id, { orderId: order, outcome: 'ordered' });

    await expect(linkCall(a.id, call, other)).rejects.toMatchObject({ code: '23001' });
    expect(await orderIdOf(a.id, call)).toBe(order);
  });

  it('writing the same order again and ending the call stay allowed', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id, { orderId: order, outcome: 'ordered' });

    expect(await linkCall(a.id, call, order)).toBe(1);
    const ended = await runAsTenant(app, a.id, () =>
      app.query(`update voice_calls set ended_at = now(), duration_seconds = 42 where id = $1`, [
        call,
      ]),
    );
    expect(ended.rowCount).toBe(1);
    expect(await orderIdOf(a.id, call)).toBe(order);
  });

  // Die Regel gilt fuer jede Aenderung der Zeile, nicht nur fuer eine Anweisung, die `order_id` nennt: Auch ein anderer
  // Trigger, der vorher laeuft und `order_id` umsetzt, scheitert an ihr. Der fremde Trigger lebt nur in einer
  // Transaktion, die danach zurueckgerollt wird; er erreicht keinen anderen Test.
  it('an earlier trigger that swaps the order is refused as well (23001)', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const other = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id, { orderId: order, outcome: 'ordered' });

    await migrator.query('begin');
    try {
      await migrator.query(`select set_config('app.tenant_id', $1, true)`, [a.id]);
      await migrator.query(`select set_config('flovu_test.swap_order_to', $1, true)`, [other]);
      await migrator.query(`
        create function public.test_swap_voice_call_order() returns trigger language plpgsql as $$
        begin
          NEW.order_id := current_setting('flovu_test.swap_order_to')::uuid;
          return NEW;
        end
        $$`);
      // Vor `voice_calls_order_id_fixed`: BEFORE-Trigger laufen in der Reihenfolge ihrer Namen.
      await migrator.query(`
        create trigger a_test_swap_voice_call_order before update on voice_calls
          for each row execute function public.test_swap_voice_call_order()`);

      await expect(
        migrator.query('update voice_calls set duration_seconds = 7 where id = $1', [call]),
      ).rejects.toMatchObject({ code: '23001' });
    } finally {
      await migrator.query('rollback');
    }
    expect(await orderIdOf(a.id, call)).toBe(order);
  });

  it('B does not see the order of a call of A', async () => {
    const order = await seedOrder(migrator, a.id, randomUUID());
    const call = await insertCall(a.id, { orderId: order, outcome: 'ordered' });
    expect(await orderIdOf(b.id, call)).toBeUndefined();
  });
});
