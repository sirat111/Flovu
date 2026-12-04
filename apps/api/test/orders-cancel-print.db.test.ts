import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  confirmPrintJob,
  fetchNextPrintJob,
  readCancelPrintOutcome,
  starCloudPrnt,
} from '@fluvo/module-printing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deliverPendingEvents,
  placePrintedOrder,
  printJobStates,
} from './helpers/printing-fixture.js';
import { nextFetchKind } from './helpers/reprint-fixture.js';
import {
  NOW,
  printedOrder,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Storno-Bestätigung mit dem Ausgang des Bons (ADR 0009: kein Storno-Bon). `POST /orders/:id/cancel` antwortet bei
// Erfolg zusätzlich mit `print_outcome`, gelesen in derselben Transaktion direkt nach dem Storno und ohne Sperre auf
// den Aufträgen:
//  - `already_out`, sobald der Drucker ein Exemplar je abgeholt hat, gleich was danach geschah — das Papier kann in der
//    Küche liegen,
//  - `withdrawn`, wenn der Bon noch wartete — er wird nicht mehr gedruckt,
//  - `none`, wenn es keinen Bon gab.
// Eine Wiederholung mit demselben Schlüssel bekommt denselben Ausgang. Gelesen wird als `fluvo_app` unter RLS.
// Erfundene Testdaten.

describe('POST /orders/:id/cancel tells what happens to the receipt', () => {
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

  function cancel(
    f: ReprintRestaurant,
    orderId: string,
    key = `cancel-${randomUUID()}`,
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/cancel`, {
      headers: { cookie: f.session.cookie },
      payload: { reason: 'kunde_abgesagt', idempotency_key: key },
    });
  }

  it('none: the restaurant has no printer, so there was no receipt', async () => {
    const f = await seedReprintRestaurant(migrator, { printer: false });
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);

    const res = await cancel(f, orderId);

    expect(res.statusCode).toBe(200);
    expect(res.json).toEqual({
      ok: true,
      status: 'cancelled',
      changed: true,
      print_outcome: 'none',
    });
  });

  it('none: the printer fetched the bon and then reported a failure, so no paper came', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    await printerReportsFailure(f);

    const res = await cancel(f, orderId);

    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({ ok: true, changed: true, print_outcome: 'none' });
  });

  it('none: the only job failed before the printer ever fetched it', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(`update print_jobs set status = 'failed' where order_id = $1`, [
        orderId,
      ]);
    });

    const res = await cancel(f, orderId);

    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({ ok: true, changed: true, print_outcome: 'none' });
  });

  it('none: jobs withdrawn earlier by a change of order type are not withdrawn by this cancel', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);
    const switched = await send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: { idempotency_key: `cancel-switch-${randomUUID()}`, order_type: 'pickup' },
    });
    expect(switched.statusCode).toBe(200);
    await deliverPendingEvents(f.tenantId, NOW);
    // Der Bon der neuen Art scheitert, bevor der Drucker ihn je abholt.
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `update print_jobs set status = 'failed' where order_id = $1 and status = 'queued'`,
        [orderId],
      );
    });

    const res = await cancel(f, orderId);

    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({ ok: true, changed: true, print_outcome: 'none' });
  });

  it('withdrawn: the receipt was still waiting; after the dispatcher it is withdrawn', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);

    const res = await cancel(f, orderId);

    expect(res.statusCode).toBe(200);
    expect(res.json).toEqual({
      ok: true,
      status: 'cancelled',
      changed: true,
      print_outcome: 'withdrawn',
    });
    await deliverPendingEvents(f.tenantId, NOW);
    const states = await printJobStates(reader, f.tenantId);
    expect(states.map((job) => job.status)).toEqual(['withdrawn', 'withdrawn']);
  });

  it('already_out: every copy is printed', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'takeaway');

    const res = await cancel(f, orderId);

    expect(res.json).toMatchObject({ ok: true, changed: true, print_outcome: 'already_out' });
  });

  it('already_out: one copy of a delivery is fetched while the other still waits', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);
    if (f.printer === null) throw new Error('test: printer expected');
    // Station abgeholt, noch nicht bestätigt; Fahrer/Kunde wartet.
    expect(await nextFetchKind(f.tenantId, f.printer, NOW)).toBe('job');

    const res = await cancel(f, orderId);

    expect(res.json).toMatchObject({ ok: true, changed: true, print_outcome: 'already_out' });
  });

  it('a repeat with the same key answers changed false with the same outcome, also after the dispatcher ran', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    const key = `cancel-${randomUUID()}`;
    const first = await cancel(f, orderId, key);
    await deliverPendingEvents(f.tenantId, NOW);

    const repeat = await cancel(f, orderId, key);

    expect(first.json).toMatchObject({ changed: true, print_outcome: 'withdrawn' });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json).toEqual({
      ok: true,
      status: 'cancelled',
      changed: false,
      print_outcome: 'withdrawn',
    });
  });

  it('a rejection carries no print_outcome', async () => {
    const f = await seedReprintRestaurant(migrator);

    const res = await cancel(f, randomUUID());

    expect(res.statusCode).toBe(404);
    expect(res.json).toEqual({ error: 'not_found' });
  });

  it('two restaurants: A cannot cancel B, and the outcome read under A never sees the jobs of B', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderB = await printedOrder(b, 'takeaway');

    const res = await cancel(a, orderB);

    expect(res.statusCode).toBe(404);
    expect((await printJobStates(reader, b.tenantId)).map((job) => job.status)).toEqual([
      'printed',
    ]);
    const underA = await withTenant(a.tenantId, (tx) =>
      readCancelPrintOutcome(tx, { tenantId: a.tenantId, orderId: orderB }),
    );
    const underB = await withTenant(b.tenantId, (tx) =>
      readCancelPrintOutcome(tx, { tenantId: b.tenantId, orderId: orderB }),
    );
    expect(underA).toBe('none');
    expect(underB).toBe('already_out');
  });

  // Der Drucker holt den nächsten Auftrag und meldet ihn als gescheitert.
  async function printerReportsFailure(f: ReprintRestaurant): Promise<void> {
    if (f.printer === null) throw new Error('test: printer expected');
    const printer = { tenant_id: f.tenantId, device_id: f.printer };
    await withTenant(f.tenantId, async (tx) => {
      expect((await fetchNextPrintJob(tx, printer, starCloudPrnt, NOW)).kind).toBe('job');
      expect((await confirmPrintJob(tx, printer, 'failed', NOW)).kind).toBe('confirmed');
    });
  }
});
