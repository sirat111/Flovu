import { randomUUID } from 'node:crypto';
import { rescheduleOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appendOrderItemCopy,
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedChoice,
  seedChoiceGroup,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import { amendOrderType } from './helpers/changed-bon-fixture.js';
import {
  deliverPendingEvents,
  placePrintedOrder,
  POSTAL,
  seedPrintJob,
  STAFF,
} from './helpers/printing-fixture.js';
import { changeNote, printNextJob } from './helpers/reprint-fixture.js';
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

// Was „Drucken“ im Pflicht-Hinweis druckt, entscheidet der Server aus Grund und Papier der Küche, nie der Client: Hat
// sich nur die Adresse geändert, braucht nur der Fahrer einen neuen Bon — ein Exemplar „Fahrer“. Hat sich der Betrag
// geändert, kommen beide Exemplare — ebenso, wenn sich bei gleichem Betrag geändert hat, was die Küche kocht (gemessen
// an der Fassung auf ihrem Papier). Wird aus einer Abholung nach dem Druck eine Lieferung, hat der Fahrer gar keinen Bon:
// Der Hinweis kommt mit dem Grund `order_type`, auch ohne geänderten Betrag. Das Angebot „Geänderten Bon drucken“ nach
// dem Ändern folgt derselben Regel. Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const LATER = new Date(NOW.getTime() + 5 * 60_000);
const NEW_ADDRESS = { street: 'Umzugsweg (erfunden)', house_number: '9D', postal_code: POSTAL };

describe('the copies „Drucken“ asks for follow the reason of the notice', () => {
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

  function json(answer: Answer): Record<string, unknown> {
    if (typeof answer.json !== 'object' || answer.json === null) throw new Error('test: no json');
    return { ...answer.json };
  }

  interface Item {
    readonly itemId: string;
    readonly variantId: string;
  }

  function amend(
    f: ReprintRestaurant,
    orderId: string,
    change: {
      readonly quantity?: number;
      readonly address?: boolean;
      readonly note?: string;
      readonly item?: Item;
      readonly choiceIds?: readonly string[];
    },
  ): Promise<Answer> {
    const item = change.item ?? f.restaurant;
    return send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `copies-amend-${randomUUID()}`,
        items: [
          {
            item_id: item.itemId,
            variant_id: item.variantId,
            quantity: change.quantity ?? 1,
            ...(change.note === undefined ? {} : { note: change.note }),
            ...(change.choiceIds === undefined ? {} : { choice_ids: change.choiceIds }),
          },
        ],
        ...(change.address === true
          ? { order_type: 'delivery', delivery_address: NEW_ADDRESS }
          : {}),
      },
    });
  }

  async function noticeOf(f: ReprintRestaurant, orderId: string): Promise<unknown> {
    const detail = await read(`/api/orders/${orderId}`, f.session.cookie);
    expect(detail.statusCode).toBe(200);
    return json(detail).reprint_notice;
  }

  function seqOf(notice: unknown): unknown {
    if (typeof notice !== 'object' || notice === null) throw new Error('test: no notice');
    return Reflect.get(notice, 'notice_seq');
  }

  async function decide(
    f: ReprintRestaurant,
    orderId: string,
    decision: 'printed' | 'driver_informed',
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: {
        decision,
        notice_seq: seqOf(await noticeOf(f, orderId)),
        idempotency_key: `copies-decide-${randomUUID()}`,
      },
    });
  }

  async function changedJobsOf(f: ReprintRestaurant, orderId: string): Promise<readonly string[]> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<{ copy_label: string }>(
        `select copy_label from print_jobs where order_id = $1 and bon_type = 'changed'
          order by copy_label`,
        [orderId],
      );
      return res.rows.map((row) => row.copy_label);
    });
  }

  // Ein zweiter Artikel zum selben Preis: Ein Tausch ändert die Summe nicht, wohl aber, was die Küche kocht.
  async function samePricedItem(f: ReprintRestaurant): Promise<Item> {
    const categoryId = await runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ category_id: string }>(
        `select category_id from menu_items where id = $1`,
        [f.restaurant.itemId],
      );
      return res.rows[0]?.category_id;
    });
    if (categoryId === undefined) throw new Error('test: no category');
    return seedOrderableItem(migrator, f.tenantId, categoryId, {
      priceCents: 1500,
      name: 'Pizza Tonno (erfunden)',
    });
  }

  function offer(f: ReprintRestaurant, orderId: string, revision: number): Promise<Answer> {
    return send(`/api/orders/${orderId}/changed-bon`, {
      headers: { cookie: f.session.cookie },
      payload: { revision, idempotency_key: `copies-offer-${randomUUID()}` },
    });
  }

  async function freeDelivery(f: ReprintRestaurant): Promise<void> {
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `update delivery_zones set delivery_fee_cents = 0 where tenant_id = $1`,
        [f.tenantId],
      );
    });
  }

  // Eine Abholung, deren Bon gedruckt ist, wird danach zur Lieferung.
  async function pickupBecameDelivery(f: ReprintRestaurant): Promise<string> {
    if (f.printer === null) throw new Error('test: no printer');
    const orderId = await placePrintedOrder(f.restaurant, 'pickup', NOW);
    await printNextJob(f.tenantId, f.printer, NOW);
    await amendOrderType(f.restaurant, orderId, 'delivery', NOW);
    await deliverPendingEvents(f.tenantId, NOW);
    return orderId;
  }

  describe('a printed delivery', () => {
    it('only the address changed: one copy for the driver, none for the kitchen', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      expect(json(await amend(f, orderId, { address: true })).reprint_notice).toMatchObject({
        reason: 'address',
      });

      expect((await decide(f, orderId, 'printed')).statusCode).toBe(200);
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(['fahrer_kunde']);
    });

    it('the amount changed: both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { quantity: 2 });

      expect((await decide(f, orderId, 'printed')).statusCode).toBe(200);
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(['fahrer_kunde', 'station']);
    });

    it('amount and address changed: both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { quantity: 2, address: true });

      expect((await decide(f, orderId, 'printed')).statusCode).toBe(200);
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(['fahrer_kunde', 'station']);
    });

    it('the offer „Geänderten Bon drucken“ after an address change prints the driver copy alone', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { address: true });

      const res = await send(`/api/orders/${orderId}/changed-bon`, {
        headers: { cookie: f.session.cookie },
        payload: { revision: 2, idempotency_key: `copies-offer-${randomUUID()}` },
      });
      expect(res.statusCode).toBe(200);
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(['fahrer_kunde']);
    });

    it('the client cannot ask for a single copy: the body knows no such field', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { quantity: 2 });

      const offer = await send(`/api/orders/${orderId}/changed-bon`, {
        headers: { cookie: f.session.cookie },
        payload: {
          revision: 2,
          idempotency_key: `copies-forged-${randomUUID()}`,
          only_copy: 'fahrer_kunde',
        },
      });

      expect(offer.statusCode).toBe(400);
      expect(await changedJobsOf(f, orderId)).toEqual([]);
    });

    // Nur das Fahrer-Exemplar druckt: Ein gerade abgeholter Küchen-Bon steht ihm nicht im Weg.
    async function kitchenCopyFetched(f: ReprintRestaurant, orderId: string): Promise<void> {
      if (f.printer === null) throw new Error('test: no printer');
      await seedPrintJob(migrator, f.tenantId, {
        orderId,
        deviceId: f.printer,
        copyLabel: 'station',
        bonType: 'reprint',
        status: 'fetched',
        createdAt: NOW,
        fetchedAt: NOW,
      });
    }

    it('only the address changed, the kitchen copy is just fetched: „Drucken“ goes through for the driver', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { address: true });
      await kitchenCopyFetched(f, orderId);

      expect((await decide(f, orderId, 'printed')).statusCode).toBe(200);
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(['fahrer_kunde']);
    });

    it('the amount changed, the kitchen copy is just fetched: both copies would print, so it waits', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { quantity: 2 });
      await kitchenCopyFetched(f, orderId);

      const res = await decide(f, orderId, 'printed');

      expect(res.statusCode).toBe(409);
      expect(json(res)).toMatchObject({ error: 'changed_bon_copy_busy' });
      expect(await changedJobsOf(f, orderId)).toEqual([]);
    });

    it('two restaurants: the driver copy of A prints only for A', async () => {
      const a = await seedReprintRestaurant(migrator);
      const b = await seedReprintRestaurant(migrator);
      const orderA = await printedOrder(a, 'delivery');
      const orderB = await printedOrder(b, 'delivery');
      await amend(a, orderA, { address: true });

      expect((await decide(a, orderA, 'printed')).statusCode).toBe(200);
      await deliverPendingEvents(a.tenantId, LATER);
      await deliverPendingEvents(b.tenantId, LATER);

      expect(await changedJobsOf(a, orderA)).toEqual(['fahrer_kunde']);
      expect(await changedJobsOf(b, orderB)).toEqual([]);
      expect(await changedJobsOf(b, orderA)).toEqual([]);
    });
  });

  // Gleicher Betrag heißt nicht: gleicher Inhalt. Die Küche bekommt einen Bon, sobald sich gegenüber der Fassung auf
  // ihrem Papier ändert, was sie kocht — Positionen, Auswahl, Notizen, Kombis.
  describe('what the kitchen cooks decides the kitchen copy', () => {
    const NOTE = 'ohne Zwiebeln (erfunden)';
    const BOTH = ['fahrer_kunde', 'station'];

    it('address and a note on a position, same total: the notice names both copies, „Drucken“ prints both', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { address: true, note: NOTE });
      expect(await noticeOf(f, orderId)).toMatchObject({ reason: 'address', copies: 'both' });

      const res = await decide(f, orderId, 'printed');

      expect(res.json).toEqual({ ok: true, copies: 'both' });
      await deliverPendingEvents(f.tenantId, LATER);
      expect(await changedJobsOf(f, orderId)).toEqual(BOTH);
    });

    it('address and a note on a position, same total: the offer prints both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { address: true, note: NOTE });

      const res = await offer(f, orderId, 2);

      expect(res.json).toEqual({ ok: true, requested: true });
      await deliverPendingEvents(f.tenantId, LATER);
      expect(await changedJobsOf(f, orderId)).toEqual(BOTH);
    });

    it('address and a choice without surcharge, same total: both copies, by the notice and by the offer', async () => {
      const f = await seedReprintRestaurant(migrator);
      const chosen = await printedOrder(f, 'delivery');
      const offered = await printedOrder(f, 'delivery');
      // Die Wahlgruppe kommt nach dem Druck dazu: Auf dem Papier der Küche steht noch keine Auswahl.
      const groupId = await seedChoiceGroup(migrator, f.tenantId, f.restaurant.itemId);
      const choiceId = await seedChoice(migrator, f.tenantId, {
        itemId: f.restaurant.itemId,
        groupId,
        surchargeCents: 0,
      });
      await amend(f, chosen, { address: true, choiceIds: [choiceId] });
      await amend(f, offered, { address: true, choiceIds: [choiceId] });
      expect(await noticeOf(f, chosen)).toMatchObject({ reason: 'address', copies: 'both' });

      expect((await decide(f, chosen, 'printed')).json).toEqual({ ok: true, copies: 'both' });
      expect((await offer(f, offered, 2)).json).toEqual({ ok: true, requested: true });
      await deliverPendingEvents(f.tenantId, LATER);
      expect(await changedJobsOf(f, chosen)).toEqual(BOTH);
      expect(await changedJobsOf(f, offered)).toEqual(BOTH);
    });

    // Zeit und Notiz der Bestellung stehen auch auf dem Bon der Küche und ändern sich ohne neue Fassung.
    async function reschedule(f: ReprintRestaurant, orderId: string): Promise<void> {
      const result = await withTenant(f.tenantId, (tx) =>
        rescheduleOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `copies-time-${randomUUID()}`,
            confirmed_minutes: 60,
          },
          { now: () => LATER, newId: () => randomUUID() },
        ),
      );
      if (!result.ok || !result.changed)
        throw new Error(`test: the time did not change: ${JSON.stringify(result)}`);
    }

    it.each([
      ['the time', reschedule],
      [
        'the order note',
        (f: ReprintRestaurant, orderId: string) => changeNote(f.tenantId, orderId, LATER),
      ],
    ] as const)(
      'address and %s changed since the kitchen paper: both copies, by the notice and by the offer',
      async (_what, change) => {
        const f = await seedReprintRestaurant(migrator);
        const decided = await printedOrder(f, 'delivery');
        const offered = await printedOrder(f, 'delivery');
        for (const orderId of [decided, offered]) {
          await change(f, orderId);
          await amend(f, orderId, { address: true });
        }
        expect(await noticeOf(f, decided)).toMatchObject({ reason: 'address', copies: 'both' });

        expect((await decide(f, decided, 'printed')).json).toEqual({ ok: true, copies: 'both' });
        expect((await offer(f, offered, 2)).json).toEqual({ ok: true, requested: true });
        await deliverPendingEvents(f.tenantId, LATER);

        expect(await changedJobsOf(f, decided)).toEqual(BOTH);
        expect(await changedJobsOf(f, offered)).toEqual(BOTH);
      },
    );

    it('the paper version of the kitchen cannot be read: the detail and a further change still answer, both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      expect((await amend(f, orderId, { address: true })).statusCode).toBe(200);
      // Die Spalte erlaubt jedes JSON; der Kern verlangt ein Array. Kaputt ist nur die Fassung auf dem Papier. Die heutige
      // bekommt dieselbe Zeile heil: Laese der Kern die kaputte still als leer, waeren beide gleich und nur der Bon des
      // Fahrers noetig.
      await appendOrderItemCopy(migrator, f.tenantId, orderId, {
        revision: 1,
        optionsSnapshot: {},
      });
      await appendOrderItemCopy(migrator, f.tenantId, orderId, { revision: 2 });

      expect(await noticeOf(f, orderId)).toMatchObject({ reason: 'address', copies: 'both' });
      const again = await amend(f, orderId, { address: true, note: NOTE });
      expect(again.statusCode).toBe(200);
      expect(json(again).reprint_notice).toMatchObject({ copies: 'both' });
    });

    it('address and a swap for an item of the same price: both copies, by the notice and by the offer', async () => {
      const f = await seedReprintRestaurant(migrator);
      const swapped = await printedOrder(f, 'delivery');
      const offered = await printedOrder(f, 'delivery');
      const tonno = await samePricedItem(f);
      await amend(f, swapped, { address: true, item: tonno });
      await amend(f, offered, { address: true, item: tonno });
      expect(await noticeOf(f, swapped)).toMatchObject({ reason: 'address', copies: 'both' });

      expect((await decide(f, swapped, 'printed')).json).toEqual({ ok: true, copies: 'both' });
      expect((await offer(f, offered, 2)).json).toEqual({ ok: true, requested: true });
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, swapped)).toEqual(BOTH);
      expect(await changedJobsOf(f, offered)).toEqual(BOTH);
    });

    it('swapped and swapped back: the kitchen cooks what is on its paper, only the driver copy', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      const tonno = await samePricedItem(f);
      await amend(f, orderId, { item: tonno });
      await amend(f, orderId, { address: true });

      expect(await noticeOf(f, orderId)).toMatchObject({
        reason: 'address',
        copies: 'driver_only',
      });
      expect((await decide(f, orderId, 'printed')).json).toEqual({
        ok: true,
        copies: 'driver_only',
      });
    });

    it('only the address: the notice and the answer name the driver copy alone', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { address: true });
      expect(await noticeOf(f, orderId)).toMatchObject({
        reason: 'address',
        copies: 'driver_only',
      });

      expect((await decide(f, orderId, 'printed')).json).toEqual({
        ok: true,
        copies: 'driver_only',
      });
    });

    it('the amount changed: the notice and the answer name both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { quantity: 2 });
      expect(await noticeOf(f, orderId)).toMatchObject({ reason: 'amount', copies: 'both' });

      expect((await decide(f, orderId, 'printed')).json).toEqual({ ok: true, copies: 'both' });
    });

    it('driver informed: the answer names no copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { address: true });

      expect((await decide(f, orderId, 'driver_informed')).json).toEqual({ ok: true });
    });

    // Betrag geändert, nur der Fahrer-Bon nachgedruckt, danach die Adresse: Für den Fahrer ist es nur die Adresse,
    // die Küche liegt aber noch bei der ersten Fassung.
    async function kitchenBehindDriver(f: ReprintRestaurant): Promise<string> {
      if (f.printer === null) throw new Error('test: no printer');
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { quantity: 2 });
      const reprint = await askReprint(f, orderId, reprintBody('fahrer_kunde'));
      if (reprint.statusCode !== 200) throw new Error(`test: reprint ${reprint.statusCode}`);
      await deliverPendingEvents(f.tenantId, LATER);
      await printNextJob(f.tenantId, f.printer, LATER);
      await amend(f, orderId, { quantity: 2, address: true });
      return orderId;
    }

    it('the kitchen is behind the driver: the notice is about the address, yet both copies print', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await kitchenBehindDriver(f);
      expect(await noticeOf(f, orderId)).toMatchObject({ reason: 'address', copies: 'both' });

      expect((await decide(f, orderId, 'printed')).json).toEqual({ ok: true, copies: 'both' });
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(BOTH);
    });

    it('the kitchen is behind the driver: the offer prints both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await kitchenBehindDriver(f);

      expect((await offer(f, orderId, 3)).json).toEqual({ ok: true, requested: true });
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(BOTH);
    });
  });

  describe('a pickup printed, then a delivery', () => {
    it('same amount: the notice comes with the reason order_type', async () => {
      const f = await seedReprintRestaurant(migrator);
      await freeDelivery(f);
      const orderId = await pickupBecameDelivery(f);

      expect(await noticeOf(f, orderId)).toEqual({
        reason: 'order_type',
        from_total_cents: 1500,
        to_total_cents: 1500,
        notice_seq: expect.any(Number),
        copies: 'driver_only',
      });
    });

    it('same amount, no position changed: the offer answers the driver copy alone and queues only that one', async () => {
      const f = await seedReprintRestaurant(migrator);
      await freeDelivery(f);
      const orderId = await pickupBecameDelivery(f);

      const res = await offer(f, orderId, 2);

      expect(res.json).toEqual({ ok: true, requested: true, only_copy: 'fahrer_kunde' });
      await deliverPendingEvents(f.tenantId, LATER);
      expect(await changedJobsOf(f, orderId)).toEqual(['fahrer_kunde']);
    });

    it('same amount: „Drucken“ prints the driver copy only', async () => {
      const f = await seedReprintRestaurant(migrator);
      await freeDelivery(f);
      const orderId = await pickupBecameDelivery(f);

      expect((await decide(f, orderId, 'printed')).statusCode).toBe(200);
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(['fahrer_kunde']);
      expect(await noticeOf(f, orderId)).toBeUndefined();
    });

    it('with the delivery fee the amount changed: reason order_type_and_amount, both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await pickupBecameDelivery(f);
      expect(await noticeOf(f, orderId)).toMatchObject({
        reason: 'order_type_and_amount',
        from_total_cents: 1500,
        to_total_cents: 1800,
      });

      expect((await decide(f, orderId, 'printed')).statusCode).toBe(200);
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await changedJobsOf(f, orderId)).toEqual(['fahrer_kunde', 'station']);
    });

    it('„Fahrer anders informiert“ closes it, and a later change with the same amount does not reopen it', async () => {
      const f = await seedReprintRestaurant(migrator);
      await freeDelivery(f);
      const orderId = await pickupBecameDelivery(f);

      expect((await decide(f, orderId, 'driver_informed')).statusCode).toBe(200);
      expect(await noticeOf(f, orderId)).toBeUndefined();
      await amend(f, orderId, { quantity: 1 });

      expect(await noticeOf(f, orderId)).toBeUndefined();
    });

    it('lapses like the others: „Drucken“ without a printer left opens the notice again', async () => {
      const f = await seedReprintRestaurant(migrator);
      await freeDelivery(f);
      const orderId = await pickupBecameDelivery(f);
      expect((await decide(f, orderId, 'printed')).statusCode).toBe(200);
      expect(await noticeOf(f, orderId)).toBeUndefined();

      await revokePrinter(migrator, f);
      await deliverPendingEvents(f.tenantId, LATER);

      expect(await noticeOf(f, orderId)).toMatchObject({ reason: 'order_type' });
    });

    it('the list marks it like any open notice', async () => {
      const f = await seedReprintRestaurant(migrator);
      await freeDelivery(f);
      const orderId = await pickupBecameDelivery(f);

      const list = json(await read('/api/orders?view=open', f.session.cookie)).orders;
      const row: unknown = Array.isArray(list)
        ? list.find((entry: unknown) => Reflect.get(Object(entry), 'id') === orderId)
        : undefined;
      expect(Reflect.get(Object(row), 'reprint_notice_open')).toBe(true);
    });

    it('two restaurants: the notice of A is not seen by B', async () => {
      const a = await seedReprintRestaurant(migrator);
      const b = await seedReprintRestaurant(migrator);
      await freeDelivery(a);
      const orderA = await pickupBecameDelivery(a);

      expect(await noticeOf(a, orderA)).toMatchObject({ reason: 'order_type' });
      expect((await read(`/api/orders/${orderA}`, b.session.cookie)).statusCode).toBe(404);
      const decided = await send(`/api/orders/${orderA}/reprint-decision`, {
        headers: { cookie: b.session.cookie },
        payload: {
          decision: 'printed',
          notice_seq: seqOf(await noticeOf(a, orderA)),
          idempotency_key: `copies-foreign-${randomUUID()}`,
        },
      });
      expect(decided.statusCode).toBe(404);
      expect(await changedJobsOf(a, orderA)).toEqual([]);
    });
  });
});
