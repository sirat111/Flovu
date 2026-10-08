import { randomUUID } from 'node:crypto';
import { appendOrderEvent, withTenant } from '@fluvo/db';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// Idempotenz (K3/FA-06 4c/fluvo-core-domain): Eine doppelte Aktion ist WIRKUNGSLOS, kein Fehler.
// appendOrderEvent liefert bei einem bereits vergebenen idempotency_key das bereits vorhandene
// Ereignis als typisiertes Ergebnis (status 'already_recorded') zurück — statt es als seq-Kollision
// zu wiederholen und mit Fehler zu enden. Genau eine Zeile, seq wird nicht verbraucht.
// Rot zuerst, solange jede 23505 als seq-Kollision wiederholt wird.

describe('appendOrderEvent idempotency (duplicate key is a no-op, not an error)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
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
    const first = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
    );
    const second = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
    );
    expect(first.status).toBe('recorded');
    expect(second.status).toBe('already_recorded');
    expect(second.id).toBe(first.id);
    expect(await rowsWithKey(key)).toBe(1);
  });

  it('with order_id: a duplicate key returns the same event and does not consume a seq', async () => {
    const order = randomUUID();
    await seedOrder(migrator, tenant.id, order); // FK order_events → orders (AP-022)
    const key = `idem-order-${randomUUID()}`;
    const first = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, {
        type: 'order.created',
        actor: 'system',
        order_id: order,
        idempotency_key: key,
      }),
    );
    const dup = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, {
        type: 'order.created',
        actor: 'system',
        order_id: order,
        idempotency_key: key,
      }),
    );
    expect(first.status).toBe('recorded');
    expect(first.seq).toBe(1);
    expect(dup.status).toBe('already_recorded');
    expect(dup.id).toBe(first.id);
    expect(dup.seq).toBe(1);
    // Die naechste DISTINKTE Aktion derselben Bestellung bekommt seq 2 — die Doppelung hat keine
    // Nummer verbraucht (sonst waere es seq 3).
    const third = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'order.created', actor: 'system', order_id: order }),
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
    expect(a.id).toBe(b.id);
    expect(await rowsWithKey(key)).toBe(1);
  });

  // Schluessel-Wiederverwendung mit ANDEREM Inhalt ist ein Programmierfehler → laut werfen
  // (kein stilles already_recorded). Payload wird bewusst NICHT verglichen (Payload-Form je Typ in K6).
  it('reusing a key with a different type throws and writes no second row', async () => {
    const key = `idem-mismatch-type-${randomUUID()}`;
    await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
    );
    await expect(
      withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, { type: 'order.created', actor: 'system', idempotency_key: key }),
      ),
    ).rejects.toThrow();
    expect(await rowsWithKey(key)).toBe(1);
  });

  it('reusing a key with a different order_id throws and writes no second row', async () => {
    const key = `idem-mismatch-order-${randomUUID()}`;
    const orderA = randomUUID();
    const orderB = randomUUID();
    await seedOrder(migrator, tenant.id, orderA); // beide Bestellungen echt (FK AP-022);
    await seedOrder(migrator, tenant.id, orderB); // der Konflikt ist der WIEDERVERWENDETE Schluessel
    await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, {
        type: 'order.created',
        actor: 'system',
        order_id: orderA,
        idempotency_key: key,
      }),
    );
    await expect(
      withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, {
          type: 'order.created',
          actor: 'system',
          order_id: orderB,
          idempotency_key: key,
        }),
      ),
    ).rejects.toThrow();
    expect(await rowsWithKey(key)).toBe(1);
  });
});
