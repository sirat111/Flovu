import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  confirmPrintJob,
  fetchNextPrintJob,
  readCancelPrintOutcome,
  starCloudPrnt,
  type PrintConfirmation,
} from '@fluvo/module-printing';
import { amendOrderType } from './helpers/changed-bon-fixture.js';
import { deliverPendingEvents, placePrintedOrder } from './helpers/printing-fixture.js';
import { cancelByStaff, printNextJob, tapReprint } from './helpers/reprint-fixture.js';
import {
  NOW,
  read,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Was als Papier zählt und wann ein Bon blockiert, an allen Stellen gleich: Ein Bon, den der Drucker abgeholt und
// danach als gescheitert gemeldet hat, liegt nicht beim Fahrer — weder für den Pflicht-Hinweis noch für den
// Storno-Satz oder den Artwechsel. Ein abgeholter, nie bestätigter Bon blockiert nur, solange er frisch ist; danach
// legt „Drucken“ den geänderten Bon trotzdem an. Wartet für den Fahrer schon ein Bon, druckt er den neuen Stand, und
// es ist kein Hinweis fällig. Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const EARLY = new Date(NOW.getTime() - 120_000);
// Länger her als die Frist, in der ein abgeholter Bon als „wird gerade gedruckt“ gilt.
const STALE_FETCH = new Date(NOW.getTime() - 60_000);
const LATER = new Date(NOW.getTime() + 60_000);

describe('one rule for paper and for a bon that blocks', () => {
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
        idempotency_key: `paper-amend-${randomUUID()}`,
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
        idempotency_key: `paper-decide-${randomUUID()}`,
      },
    });
  }

  async function detailNotice(f: ReprintRestaurant, orderId: string): Promise<unknown> {
    const detail = await read(`/api/orders/${orderId}`, f.session.cookie);
    expect(detail.statusCode).toBe(200);
    return json(detail).reprint_notice;
  }

  // Der Drucker holt den nächsten Auftrag und meldet danach `confirmation`; `null`: er meldet nichts mehr.
  async function fetchThen(
    f: ReprintRestaurant,
    at: Date,
    confirmation: PrintConfirmation | null,
  ): Promise<void> {
    const printer = { tenant_id: f.tenantId, device_id: printerOf(f) };
    await withTenant(f.tenantId, async (tx) => {
      const fetched = await fetchNextPrintJob(tx, printer, starCloudPrnt, at);
      if (fetched.kind !== 'job') throw new Error(`test: no printable job (${fetched.kind})`);
      if (confirmation === null) return;
      const confirmed = await confirmPrintJob(tx, printer, confirmation, at);
      if (confirmed.kind !== 'confirmed') throw new Error('test: nothing to confirm');
    });
  }

  async function jobsOf(
    f: ReprintRestaurant,
    orderId: string,
  ): Promise<readonly { copy_label: string; bon_type: string; status: string }[]> {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ copy_label: string; bon_type: string; status: string }>(
        `select copy_label, bon_type, status from print_jobs where order_id = $1
          order by copy_label, created_at, bon_type`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('a driver bon fetched long ago and never confirmed does not stop „Drucken“: the changed bon comes', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', EARLY);
    await printNextJob(f.tenantId, printerOf(f), EARLY);
    await fetchThen(f, STALE_FETCH, null);
    const notice = json(await amend(f, orderId, 2)).reprint_notice;

    const chosen = await decidePrint(f, orderId, notice);
    await deliverPendingEvents(f.tenantId, NOW);

    expect(chosen.json).toEqual({ ok: true, copies: 'both' });
    expect(await jobsOf(f, orderId)).toEqual([
      { copy_label: 'fahrer_kunde', bon_type: 'initial', status: 'withdrawn' },
      { copy_label: 'fahrer_kunde', bon_type: 'changed', status: 'queued' },
      { copy_label: 'station', bon_type: 'initial', status: 'printed' },
      { copy_label: 'station', bon_type: 'changed', status: 'queued' },
    ]);
  });

  it('a driver bon already waiting prints the new state: no notice, nothing to decide', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', EARLY);
    await printNextJob(f.tenantId, printerOf(f), EARLY);
    await printNextJob(f.tenantId, printerOf(f), EARLY);
    await tapReprint(f.tenantId, orderId, 'fahrer_kunde', EARLY);
    await deliverPendingEvents(f.tenantId, EARLY);

    const amended = await amend(f, orderId, 2);

    expect(json(amended).reprint_notice).toBeUndefined();
    expect(await detailNotice(f, orderId)).toBeUndefined();
  });

  it('a changed driver bon reported as failed opens the notice again', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', EARLY);
    await printNextJob(f.tenantId, printerOf(f), EARLY);
    await printNextJob(f.tenantId, printerOf(f), EARLY);
    const notice = json(await amend(f, orderId, 2)).reprint_notice;
    expect(json(await decidePrint(f, orderId, notice))).toEqual({ ok: true, copies: 'both' });
    await deliverPendingEvents(f.tenantId, NOW);

    await fetchThen(f, LATER, 'printed');
    await fetchThen(f, LATER, 'failed');

    expect(await detailNotice(f, orderId)).toMatchObject({
      reason: 'amount',
      from_total_cents: 1800,
      to_total_cents: 3300,
    });
  });

  it('a driver bon that failed is no paper: the kitchen copy is no stand-in, no notice', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', EARLY);
    await printNextJob(f.tenantId, printerOf(f), EARLY);
    await fetchThen(f, EARLY, 'failed');

    const amended = await amend(f, orderId, 2);

    expect(json(amended).reprint_notice).toBeUndefined();
  });

  it('a cancelled order whose only bon failed has no bon out', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'pickup', EARLY);
    await fetchThen(f, EARLY, 'failed');
    await cancelByStaff(f.tenantId, orderId, NOW);

    const outcome = await withTenant(f.tenantId, (tx) =>
      readCancelPrintOutcome(tx, { tenantId: f.tenantId, orderId }),
    );

    expect(outcome).toBe('none');
  });

  it('a switch to delivery after a failed first bon adds the copies of delivery', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'pickup', EARLY);
    await fetchThen(f, EARLY, 'failed');

    await amendOrderType(f.restaurant, orderId, 'delivery', NOW);
    await deliverPendingEvents(f.tenantId, NOW);

    expect(await jobsOf(f, orderId)).toEqual([
      { copy_label: 'fahrer_kunde', bon_type: 'initial', status: 'queued' },
      { copy_label: 'single', bon_type: 'initial', status: 'failed' },
      { copy_label: 'station', bon_type: 'initial', status: 'queued' },
    ]);
  });

  it('two restaurants: a failed driver bon of A changes nothing for B', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await placePrintedOrder(a.restaurant, 'delivery', EARLY);
    const orderB = await placePrintedOrder(b.restaurant, 'delivery', EARLY);
    await printNextJob(a.tenantId, printerOf(a), EARLY);
    await fetchThen(a, EARLY, 'failed');
    await printNextJob(b.tenantId, printerOf(b), EARLY);
    await printNextJob(b.tenantId, printerOf(b), EARLY);

    expect(json(await amend(a, orderA, 2)).reprint_notice).toBeUndefined();
    expect(json(await amend(b, orderB, 2)).reprint_notice).toMatchObject({ reason: 'amount' });
    expect((await read(`/api/orders/${orderA}`, b.session.cookie)).statusCode).toBe(404);
  });
});
