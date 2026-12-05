import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { confirmPrintJob, fetchNextPrintJob, starCloudPrnt } from '@fluvo/module-printing';
import { placePrintedOrder, seedPrintJob } from './helpers/printing-fixture.js';
import { printNextJob } from './helpers/reprint-fixture.js';
import {
  NOW,
  printedOrder,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Nach dem Ändern sagt `POST /api/orders/:id/amend` je Exemplar, wo sein Bon steht (FA-11): `out` — je abgeholt, der
// alte Bon kann in der Küche liegen; `pending` — er wartet noch und druckt beim Abholen schon die neue Fassung;
// `failed` — der jüngste Auftrag ist gescheitert und nichts liegt auf Papier; `none` — es gibt keinen (zurückgezogen). Exemplare ohne Auftrag fehlen. Gelesen in derselben
// Transaktion wie die Änderung, ohne Sperre auf den Aufträgen. Eine Ablehnung trägt das Feld nicht. Erfundene
// Testdaten.

describe('POST /api/orders/:id/amend tells where the bon of each copy stands', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function amend(
    f: ReprintRestaurant,
    orderId: string,
    key = `amend-route-${randomUUID()}`,
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: key,
        items: [{ item_id: f.restaurant.itemId, variant_id: f.restaurant.variantId, quantity: 2 }],
      },
    });
  }

  function printCopiesOf(answer: Answer): unknown {
    expect(answer.statusCode).toBe(200);
    if (typeof answer.json !== 'object' || answer.json === null) throw new Error('no json');
    return Reflect.get(answer.json, 'print_copies');
  }

  function printerOf(f: ReprintRestaurant): string {
    if (f.printer === null) throw new Error('test: no printer');
    return f.printer;
  }

  it('printed: out', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'takeaway');

    expect(printCopiesOf(await amend(f, orderId))).toEqual([
      { copy_label: 'single', print: 'out' },
    ]);
  });

  it('still waiting: pending', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);

    expect(printCopiesOf(await amend(f, orderId))).toEqual([
      { copy_label: 'single', print: 'pending' },
    ]);
  });

  it('fetched but not confirmed counts as out', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    const printer = printerOf(f);
    await withTenant(f.tenantId, (tx) =>
      fetchNextPrintJob(tx, { tenant_id: f.tenantId, device_id: printer }, starCloudPrnt, NOW),
    );

    expect(printCopiesOf(await amend(f, orderId))).toEqual([
      { copy_label: 'single', print: 'out' },
    ]);
  });

  it('fetched and then reported as failed by the printer: failed, nothing on paper', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    const printer = { tenant_id: f.tenantId, device_id: printerOf(f) };
    await withTenant(f.tenantId, async (tx) => {
      const fetched = await fetchNextPrintJob(tx, printer, starCloudPrnt, NOW);
      if (fetched.kind !== 'job') throw new Error('test: nothing fetched');
      const confirmed = await confirmPrintJob(tx, printer, 'failed', NOW);
      if (confirmed.kind !== 'confirmed') throw new Error('test: nothing confirmed');
    });

    expect(printCopiesOf(await amend(f, orderId))).toEqual([
      { copy_label: 'single', print: 'failed' },
    ]);
  });

  it('station printed, driver fetched and failed: one out, one failed', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);
    const printer = { tenant_id: f.tenantId, device_id: printerOf(f) };
    await printNextJob(f.tenantId, printerOf(f), NOW);
    await withTenant(f.tenantId, async (tx) => {
      const fetched = await fetchNextPrintJob(tx, printer, starCloudPrnt, NOW);
      if (fetched.kind !== 'job') throw new Error('test: nothing fetched');
      await confirmPrintJob(tx, printer, 'failed', NOW);
    });

    expect(printCopiesOf(await amend(f, orderId))).toEqual([
      { copy_label: 'station', print: 'out' },
      { copy_label: 'fahrer_kunde', print: 'failed' },
    ]);
  });

  it('a delivery whose station copy printed and whose driver copy waits: one out, one pending', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);
    await printNextJob(f.tenantId, printerOf(f), NOW);

    expect(printCopiesOf(await amend(f, orderId))).toEqual([
      { copy_label: 'station', print: 'out' },
      { copy_label: 'fahrer_kunde', print: 'pending' },
    ]);
  });

  it('only withdrawn jobs: none; failed before any fetch: failed', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'takeaway');
    const printer = printerOf(f);
    // Ein anderer Weg: ein Auftrag für ein Exemplar, das sonst keinen hat.
    await seedPrintJob(migrator, f.tenantId, {
      orderId,
      deviceId: printer,
      copyLabel: 'station',
      bonType: 'initial',
      status: 'withdrawn',
      createdAt: NOW,
    });
    await seedPrintJob(migrator, f.tenantId, {
      orderId,
      deviceId: printer,
      copyLabel: 'fahrer_kunde',
      bonType: 'initial',
      status: 'failed',
      createdAt: NOW,
    });

    expect(printCopiesOf(await amend(f, orderId))).toEqual([
      { copy_label: 'station', print: 'none' },
      { copy_label: 'fahrer_kunde', print: 'failed' },
      { copy_label: 'single', print: 'out' },
    ]);
  });

  it('without a printer there is no job and the list is empty', async () => {
    const f = await seedReprintRestaurant(migrator, { printer: false });
    const orderId = await printedOrder(f, 'takeaway');

    expect(printCopiesOf(await amend(f, orderId))).toEqual([]);
  });

  it('a repeated amendment answers the same; a refusal carries no print state', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'takeaway');
    const key = `amend-route-${randomUUID()}`;
    expect(printCopiesOf(await amend(f, orderId, key))).toEqual([
      { copy_label: 'single', print: 'out' },
    ]);

    expect(printCopiesOf(await amend(f, orderId, key))).toEqual([
      { copy_label: 'single', print: 'out' },
    ]);
    const unknown = await amend(f, randomUUID());
    expect(unknown.statusCode).toBe(404);
    expect(unknown.text).not.toContain('print_copies');
  });

  it('two restaurants: the jobs of B never show in the answer of A', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await placePrintedOrder(a.restaurant, 'takeaway', NOW);
    await printedOrder(b, 'delivery');

    expect(printCopiesOf(await amend(a, orderA))).toEqual([
      { copy_label: 'single', print: 'pending' },
    ]);
  });
});
