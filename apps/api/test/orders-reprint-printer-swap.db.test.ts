import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { confirmPrintJob, fetchNextPrintJob, starCloudPrnt } from '@fluvo/module-printing';
import { amendQuantity, tapChangedBon } from './helpers/changed-bon-fixture.js';
import {
  deliverPendingEvents,
  endOrder,
  placePrintedOrder,
  seedPrinter,
} from './helpers/printing-fixture.js';
import { printNextJob, tapReprint } from './helpers/reprint-fixture.js';
import {
  askReprint,
  NOW,
  printedOrder,
  read,
  reprintBody,
  revokePrinter,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Ein widerrufener Drucker druckt nichts mehr: Ein Auftrag an ihm wartet nicht und hält kein Exemplar — weder für den
// Pflicht-Hinweis noch für den geänderten Bon oder den Nachdruck. Nach einem Druckertausch geht deshalb alles wieder.
// Eine Wahl „Drucken“, nach der kein Bon für den Fahrer entsteht oder deren Bon scheitert, gilt nicht mehr. Ein alter,
// nie bestätigter Abruf hält auch den Nachdruck nicht. Ein geänderter Bon einer beendeten Bestellung wird beim
// Abholen zurückgezogen. Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const EARLY = new Date(NOW.getTime() - 120_000);
const STALE_FETCH = new Date(NOW.getTime() - 60_000);
const LATER = new Date(NOW.getTime() + 60_000);

interface JobRow {
  readonly copy_label: string;
  readonly bon_type: string;
  readonly status: string;
  readonly on_new_printer: boolean;
}

describe('a revoked printer holds nothing, and „Drucken“ holds only with a bon for the driver', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function printerOf(f: ReprintRestaurant): string {
    if (f.printer === null) throw new Error('test: no printer');
    return f.printer;
  }

  function json(answer: Answer): Record<string, unknown> {
    if (typeof answer.json !== 'object' || answer.json === null) throw new Error('no json');
    return { ...answer.json };
  }

  function amend(f: ReprintRestaurant, orderId: string, quantity: number): Promise<Answer> {
    return send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `swap-amend-${randomUUID()}`,
        items: [{ item_id: f.restaurant.itemId, variant_id: f.restaurant.variantId, quantity }],
      },
    });
  }

  function decidePrint(f: ReprintRestaurant, orderId: string, notice: unknown): Promise<Answer> {
    if (typeof notice !== 'object' || notice === null) throw new Error('test: no notice');
    return send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: {
        decision: 'printed',
        notice_seq: Reflect.get(notice, 'notice_seq'),
        idempotency_key: `swap-decide-${randomUUID()}`,
      },
    });
  }

  async function detailNotice(f: ReprintRestaurant, orderId: string): Promise<unknown> {
    const detail = await read(`/api/orders/${orderId}`, f.session.cookie);
    expect(detail.statusCode).toBe(200);
    return json(detail).reprint_notice;
  }

  async function jobsOf(
    f: ReprintRestaurant,
    orderId: string,
    newPrinter: string,
  ): Promise<readonly JobRow[]> {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<JobRow>(
        `select copy_label, bon_type, status, device_id = $2 as on_new_printer
           from print_jobs where order_id = $1
          order by copy_label, created_at, bon_type`,
        [orderId, newPrinter],
      );
      return res.rows;
    });
  }

  // Ein Nachdruck für den Fahrer wartet am alten Drucker; dann wird er gegen einen neuen getauscht.
  async function driverWaitsOnOldPrinter(f: ReprintRestaurant): Promise<{
    orderId: string;
    newPrinter: string;
  }> {
    const orderId = await printedOrder(f, 'delivery');
    await tapReprint(f.tenantId, orderId, 'fahrer_kunde', NOW);
    await deliverPendingEvents(f.tenantId, NOW);
    await revokePrinter(migrator, f);
    const newPrinter = await seedPrinter(migrator, f.tenantId, { createdAt: NOW });
    return { orderId, newPrinter };
  }

  it('a driver bon waiting on a revoked printer: the notice is due, and „Drucken“ goes to the new printer', async () => {
    const f = await seedReprintRestaurant(migrator);
    const { orderId, newPrinter } = await driverWaitsOnOldPrinter(f);

    const notice = json(await amend(f, orderId, 2)).reprint_notice;
    expect(notice).toMatchObject({ reason: 'amount', from_total_cents: 1800 });
    expect(json(await decidePrint(f, orderId, notice))).toEqual({ ok: true, copies: 'both' });
    await deliverPendingEvents(f.tenantId, NOW);

    expect(await jobsOf(f, orderId, newPrinter)).toEqual([
      { copy_label: 'fahrer_kunde', bon_type: 'initial', status: 'printed', on_new_printer: false },
      {
        copy_label: 'fahrer_kunde',
        bon_type: 'reprint',
        status: 'withdrawn',
        on_new_printer: false,
      },
      { copy_label: 'fahrer_kunde', bon_type: 'changed', status: 'queued', on_new_printer: true },
      { copy_label: 'station', bon_type: 'initial', status: 'printed', on_new_printer: false },
      { copy_label: 'station', bon_type: 'changed', status: 'queued', on_new_printer: true },
    ]);
  });

  it('a reprint after a printer swap is taken although the old printer still holds a job', async () => {
    const f = await seedReprintRestaurant(migrator);
    const { orderId, newPrinter } = await driverWaitsOnOldPrinter(f);

    const answer = await askReprint(f, orderId, reprintBody('fahrer_kunde'));
    await deliverPendingEvents(f.tenantId, NOW);

    expect(json(answer)).toMatchObject({ ok: true });
    expect(
      (await jobsOf(f, orderId, newPrinter)).filter((job) => job.bon_type === 'reprint'),
    ).toEqual([
      {
        copy_label: 'fahrer_kunde',
        bon_type: 'reprint',
        status: 'withdrawn',
        on_new_printer: false,
      },
      { copy_label: 'fahrer_kunde', bon_type: 'reprint', status: 'queued', on_new_printer: true },
    ]);
  });

  it('a reprint is taken when the copy was fetched long ago and never confirmed', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', EARLY);
    await printNextJob(f.tenantId, printerOf(f), EARLY);
    await withTenant(f.tenantId, (tx) =>
      fetchNextPrintJob(
        tx,
        { tenant_id: f.tenantId, device_id: printerOf(f) },
        starCloudPrnt,
        STALE_FETCH,
      ),
    );

    const answer = await askReprint(f, orderId, reprintBody('fahrer_kunde'));
    await deliverPendingEvents(f.tenantId, NOW);

    expect(json(answer)).toMatchObject({ ok: true });
    expect(
      (await jobsOf(f, orderId, printerOf(f))).filter((job) => job.copy_label === 'fahrer_kunde'),
    ).toEqual([
      {
        copy_label: 'fahrer_kunde',
        bon_type: 'initial',
        status: 'withdrawn',
        on_new_printer: true,
      },
      { copy_label: 'fahrer_kunde', bon_type: 'reprint', status: 'queued', on_new_printer: true },
    ]);
  });

  it('„Drucken“ chosen, then the printer revoked before the bon was queued: the notice is open again', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const notice = json(await amend(f, orderId, 2)).reprint_notice;
    expect(json(await decidePrint(f, orderId, notice))).toEqual({ ok: true, copies: 'both' });

    await revokePrinter(migrator, f);
    await deliverPendingEvents(f.tenantId, NOW);

    expect(await detailNotice(f, orderId)).toMatchObject({
      reason: 'amount',
      from_total_cents: 1800,
      to_total_cents: 3300,
    });
  });

  it('„Drucken“ chosen and the bon not yet delivered to the printing module: the notice stays closed', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const notice = json(await amend(f, orderId, 2)).reprint_notice;

    expect(json(await decidePrint(f, orderId, notice))).toEqual({ ok: true, copies: 'both' });

    expect(await detailNotice(f, orderId)).toBeUndefined();
  });

  // Der Verteiler gab die Zustellung des Bon-Wunsches auf — selbst gescheitert oder hinter einem gescheiterten
  // Ereignis derselben Bestellung blockiert: Es entsteht kein Bon, die Wahl gilt nicht mehr.
  for (const errorCode of ['handler_error', 'blocked_by_failed']) {
    it(`„Drucken“ chosen and the delivery of its bon request given up (${errorCode}): the notice is open again`, async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      const notice = json(await amend(f, orderId, 2)).reprint_notice;
      expect(json(await decidePrint(f, orderId, notice))).toEqual({ ok: true, copies: 'both' });

      await runAsTenant(migrator, f.tenantId, async () => {
        await migrator.query(
          `update event_dispatch d set status = 'failed', last_error_code = $2
             from order_events e
            where e.tenant_id = d.tenant_id and e.id = d.event_id
              and e.order_id = $1 and e.type = 'order.changed_bon_requested'`,
          [orderId, errorCode],
        );
      });

      expect(await detailNotice(f, orderId)).toMatchObject({ reason: 'amount' });
    });
  }

  it('a driver reprint asked after „Drucken“ that fails also opens the notice again', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const notice = json(await amend(f, orderId, 2)).reprint_notice;
    expect(json(await decidePrint(f, orderId, notice))).toEqual({ ok: true, copies: 'both' });
    await deliverPendingEvents(f.tenantId, NOW);
    // Der geänderte Bon für den Fahrer wird zurückgezogen; an seine Stelle tritt ein Nachdruck, der scheitert.
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `update print_jobs set status = 'withdrawn'
          where order_id = $1 and copy_label = 'fahrer_kunde' and bon_type = 'changed'
            and status = 'queued'`,
        [orderId],
      );
    });
    await tapReprint(f.tenantId, orderId, 'fahrer_kunde', LATER);
    await deliverPendingEvents(f.tenantId, LATER);
    // Zuerst der geänderte Bon der Küche, dann der Nachdruck für den Fahrer, der scheitert.
    await printNextJob(f.tenantId, printerOf(f), LATER);
    const printer = { tenant_id: f.tenantId, device_id: printerOf(f) };
    await withTenant(f.tenantId, async (tx) => {
      const fetched = await fetchNextPrintJob(tx, printer, starCloudPrnt, LATER);
      if (fetched.kind !== 'job') throw new Error('test: nothing fetched');
      await confirmPrintJob(tx, printer, 'failed', LATER);
    });

    expect(await detailNotice(f, orderId)).toMatchObject({ reason: 'amount' });
  });

  it('a changed bon of an order handed over meanwhile is withdrawn when the printer fetches', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'takeaway');
    await amendQuantity(f.restaurant, orderId, 2, NOW);
    await tapChangedBon(f.tenantId, orderId, 2, NOW);
    await deliverPendingEvents(f.tenantId, NOW);
    await endOrder(f.restaurant, orderId, 'handed_over', NOW);

    const fetched = await withTenant(f.tenantId, (tx) =>
      fetchNextPrintJob(
        tx,
        { tenant_id: f.tenantId, device_id: printerOf(f) },
        starCloudPrnt,
        LATER,
      ),
    );

    expect(fetched.kind).toBe('none');
    expect(
      (await jobsOf(f, orderId, printerOf(f))).find((job) => job.bon_type === 'changed')?.status,
    ).toBe('withdrawn');
  });

  it('two restaurants: a revoked printer of A changes nothing for B', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const { orderId: orderA } = await driverWaitsOnOldPrinter(a);
    const orderB = await printedOrder(b, 'delivery');
    await tapReprint(b.tenantId, orderB, 'fahrer_kunde', NOW);
    await deliverPendingEvents(b.tenantId, NOW);

    expect(json(await amend(a, orderA, 2)).reprint_notice).toMatchObject({ reason: 'amount' });
    expect(json(await amend(b, orderB, 2)).reprint_notice).toBeUndefined();
    expect((await read(`/api/orders/${orderA}`, b.session.cookie)).statusCode).toBe(404);
  });
});
