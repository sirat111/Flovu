import { randomUUID } from 'node:crypto';
import { appendOrderEvent, type AppendOrderEventResult, withTenant } from '@fluvo/db';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// Idempotenz (K3/FA-06 4c/fluvo-core-domain): Eine doppelte Aktion ist WIRKUNGSLOS, kein Fehler.
// appendOrderEvent liefert bei einem bereits vergebenen idempotency_key das bereits vorhandene
// Ereignis als typisiertes Ergebnis (status 'already_recorded') zurück — statt es als seq-Kollision
// zu wiederholen und mit Fehler zu enden. Genau eine Zeile, seq wird nicht verbraucht.

// Die Faelle hier schreiben oder wiederholen; ein fremd vergebener Schluessel waere ein Fehler im Test.
type Written = Exclude<AppendOrderEventResult, { status: 'idempotency_key_reused' }>;
function written(result: AppendOrderEventResult): Written {
  if (result.status === 'idempotency_key_reused')
    throw new Error('Schluessel unerwartet fremd vergeben');
  return result;
}

describe('appendOrderEvent idempotency (duplicate key is a no-op, not an error)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function rowsWithKey(key: string): Promise<number> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ n: string }>(
        `select count(*)::text as n from order_events where idempotency_key = $1`,
        [key],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('without order_id: a duplicate idempotency_key returns the same event, one row, no error', async () => {
    const key = `idem-no-order-${randomUUID()}`;
    const first = written(
      await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
      ),
    );
    const second = written(
      await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
      ),
    );
    expect(first.status).toBe('recorded');
    expect(second.status).toBe('already_recorded');
    expect(second.id).toBe(first.id);
    expect(await rowsWithKey(key)).toBe(1);
  });

  it('with order_id: a duplicate key returns the same event and does not consume a seq', async () => {
    const order = randomUUID();
    await seedOrder(migrator, tenant.id, order); // FK order_events → orders
    const key = `idem-order-${randomUUID()}`;
    const first = written(
      await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, {
          type: 'order.created',
          actor: 'system',
          order_id: order,
          idempotency_key: key,
        }),
      ),
    );
    const dup = written(
      await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, {
          type: 'order.created',
          actor: 'system',
          order_id: order,
          idempotency_key: key,
        }),
      ),
    );
    expect(first.status).toBe('recorded');
    expect(first.seq).toBe(1);
    expect(dup.status).toBe('already_recorded');
    expect(dup.id).toBe(first.id);
    expect(dup.seq).toBe(1);
    // Die naechste DISTINKTE Aktion derselben Bestellung bekommt seq 2 — die Doppelung hat keine
    // Nummer verbraucht (sonst waere es seq 3).
    const third = written(
      await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, { type: 'order.created', actor: 'system', order_id: order }),
      ),
    );
    expect(third.seq).toBe(2);
    expect(await rowsWithKey(key)).toBe(1);
  });

  it('concurrent duplicate key: only one row, both callers get the same id', async () => {
    const key = `idem-concur-${randomUUID()}`;
    const [a, b] = await Promise.all([
      withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
      ),
      withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
      ),
    ]);
    expect(written(a).id).toBe(written(b).id);
    expect(await rowsWithKey(key)).toBe(1);
  });

  // Ein Schluessel, der schon fuer ein anderes Ereignis vergeben ist, ist kein Wiederholungsfall: typisiert
  // abgelehnt, damit der Befehl eine klare Ablehnung statt eines Serverfehlers liefern kann. Kein stilles
  // `already_recorded`, keine zweite Zeile. Die Payload wird bewusst nicht verglichen (Form je Typ in K6).
  it('reusing a key with a different type is rejected as reused and writes no second row', async () => {
    const key = `idem-mismatch-type-${randomUUID()}`;
    await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
    );
    const reused = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'order.created', actor: 'system', idempotency_key: key }),
    );
    expect(reused).toMatchObject({ status: 'idempotency_key_reused' });
    expect(await rowsWithKey(key)).toBe(1);
  });

  it('reusing a key with a different order_id is rejected as reused and writes no second row', async () => {
    const key = `idem-mismatch-order-${randomUUID()}`;
    const orderA = randomUUID();
    const orderB = randomUUID();
    await seedOrder(migrator, tenant.id, orderA); // beide Bestellungen echt (FK);
    await seedOrder(migrator, tenant.id, orderB); // der Konflikt ist der WIEDERVERWENDETE Schluessel
    await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, {
        type: 'order.created',
        actor: 'system',
        order_id: orderA,
        idempotency_key: key,
      }),
    );
    const reused = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, {
        type: 'order.created',
        actor: 'system',
        order_id: orderB,
        idempotency_key: key,
      }),
    );
    expect(reused).toMatchObject({ status: 'idempotency_key_reused' });
    expect(await rowsWithKey(key)).toBe(1);
  });

  // Postgres liefert die UUID klein; die Eingabe darf sie gross schreiben. Dieselbe Bestellung bleibt
  // dieselbe Aktion.
  it('a duplicate key naming the order id in capitals is the same event', async () => {
    const order = randomUUID();
    await seedOrder(migrator, tenant.id, order);
    const key = `idem-upper-${randomUUID()}`;
    const first = written(
      await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, {
          type: 'order.created',
          actor: 'system',
          order_id: order,
          idempotency_key: key,
        }),
      ),
    );
    const dup = written(
      await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, {
          type: 'order.created',
          actor: 'system',
          order_id: order.toUpperCase(),
          idempotency_key: key,
        }),
      ),
    );
    expect(first.status).toBe('recorded');
    expect(dup).toMatchObject({ status: 'already_recorded', id: first.id, seq: 1 });
    expect(await rowsWithKey(key)).toBe(1);
  });

  it('a duplicate key naming the order id in capitals both times is the same event', async () => {
    const order = randomUUID();
    await seedOrder(migrator, tenant.id, order);
    const key = `idem-upper-both-${randomUUID()}`;
    const input = {
      type: 'order.created' as const,
      actor: 'system' as const,
      order_id: order.toUpperCase(),
      idempotency_key: key,
    };
    const first = written(await withTenant(tenant.id, (tx) => appendOrderEvent(tx, input)));
    const dup = written(await withTenant(tenant.id, (tx) => appendOrderEvent(tx, input)));
    expect(first.status).toBe('recorded');
    expect(dup).toMatchObject({ status: 'already_recorded', id: first.id });
    expect(await rowsWithKey(key)).toBe(1);
  });
});
