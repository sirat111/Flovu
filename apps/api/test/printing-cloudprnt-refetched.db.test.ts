import { completeDeliveryAddress, rescheduleOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { toCp1252 } from '@fluvo/module-printing';
import type { PrintBonType } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { amendQuantity } from './helpers/changed-bon-fixture.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  currentReceiptBytes,
  deliverPendingEvents,
  orderInput,
  placeOrder,
  placePrintedOrder,
  POSTAL,
  printJobStates,
  seedPrintJob,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  STAFF,
  type PrinterCredentials,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { changeNote } from './helpers/reprint-fixture.js';
import { containsBytes, testPrinter, type TestPrinter } from './helpers/test-printer.js';

// Der Drucker holt denselben Auftrag noch einmal, weil seine Bestätigung nie ankam (Stromausfall, Netz weg). Vielleicht
// liegt der erste Bon schon in der Küche, vielleicht nicht. Der zweite sagt es deshalb: Ist die Bestellung seither
// geändert, trägt er „GEÄNDERT“ und markiert gegen das, was zuletzt an den Drucker ging; sonst „NACHDRUCK“. Darunter
// steht, wann der frühere Bon abgeholt wurde. Der Vermerk „NICHT QUITTIERT“ bleibt daneben stehen. Zeiten in der Zeitzone
// des Restaurants (Europe/Berlin). Jeder Test hat sein eigenes Restaurant. Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const MINUTE_MS = 60_000;

const FIRST_AT_NOON = 'Vielleicht schon um 12:00 gedruckt';

interface Shop {
  readonly restaurant: PrintingRestaurant;
  readonly credentials: PrinterCredentials;
  readonly clock: MovableClock;
  readonly printer: TestPrinter;
}

describe('CloudPRNT: the same job fetched again says that a bon may already be there', () => {
  let migrator: DbClient;
  let reader: DbClient;
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function setup(label: string): Promise<Shop> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    const clock = movableClock(T0);
    const app = buildApp({ deps: clock.deps });
    apps.push(app);
    return { restaurant, credentials, clock, printer: testPrinter(app, credentials) };
  }

  async function fetched(shop: Shop): Promise<Uint8Array> {
    const res = await shop.printer.fetchJob();
    expect(res.statusCode).toBe(200);
    return new Uint8Array(res.rawPayload);
  }

  function has(bytes: Uint8Array, text: string): boolean {
    return containsBytes(bytes, toCp1252(text));
  }

  async function seedJob(shop: Shop, orderId: string, bonType: PrintBonType): Promise<void> {
    await seedPrintJob(migrator, shop.restaurant.tenantId, {
      orderId,
      deviceId: shop.credentials.deviceId,
      copyLabel: 'single',
      bonType,
      status: 'queued',
      createdAt: T0,
    });
  }

  it('nothing changed: the first bon is unmarked, the second carries "NACHDRUCK" and the time of the first', async () => {
    const shop = await setup('Erneut gleich');
    const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);

    const first = await fetched(shop);
    shop.clock.advance(MINUTE_MS);
    const second = await fetched(shop);

    expect(Array.from(first)).toEqual(
      Array.from(await currentReceiptBytes(shop.restaurant.tenantId, orderId, 'single')),
    );
    expect(has(second, 'NACHDRUCK')).toBe(true);
    expect(has(second, FIRST_AT_NOON)).toBe(true);
    expect(has(second, 'GEÄNDERT')).toBe(false);
    expect((await printJobStates(reader, shop.restaurant.tenantId))[0]).toMatchObject({
      status: 'fetched',
      confirmed_at: null,
    });
  });

  it('amended in between: the second carries "GEÄNDERT" and marks what is new and what is gone', async () => {
    const shop = await setup('Erneut geaendert');
    const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
    await fetched(shop);
    await amendQuantity(shop.restaurant, orderId, 2, T1);

    const second = await fetched(shop);

    for (const text of [
      'GEÄNDERT',
      'Fassung 2 · geändert 12:05',
      FIRST_AT_NOON,
      'NEU',
      'ENTFÄLLT: 1x',
    ]) {
      expect(has(second, text), text).toBe(true);
    }
    expect(has(second, 'NACHDRUCK')).toBe(false);
  });

  // Der zweite Bon ging auch verloren: Wer nur den ersten hat, darf den dritten nicht für denselben halten.
  it('fetched a third time without a further change, it still carries "GEÄNDERT"', async () => {
    const shop = await setup('Erneut dreimal');
    const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
    await fetched(shop);
    await amendQuantity(shop.restaurant, orderId, 2, T1);
    shop.clock.advance(6 * MINUTE_MS);
    await fetched(shop);

    const third = await fetched(shop);

    expect(has(third, 'GEÄNDERT')).toBe(true);
    expect(has(third, 'Fassung 2 · geändert 12:05')).toBe(true);
    expect(has(third, 'Vielleicht schon um 12:06 gedruckt')).toBe(true);
    expect(has(third, 'NACHDRUCK')).toBe(false);
  });

  // Notiz, Zeit und nachgetragene Adresse ändern den Bon, ohne eine neue Fassung zu schreiben.
  describe('a change that writes no new revision', () => {
    const commandDeps = { now: () => T1, newId: () => randomUUID() };

    async function expectChanged(shop: Shop): Promise<void> {
      const second = await fetched(shop);
      expect(has(second, 'GEÄNDERT')).toBe(true);
      expect(has(second, 'Fassung 1 · geändert')).toBe(true);
      expect(has(second, FIRST_AT_NOON)).toBe(true);
      expect(has(second, 'NACHDRUCK')).toBe(false);
    }

    it('a new note counts as changed', async () => {
      const shop = await setup('Erneut Notiz');
      const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
      await fetched(shop);
      await changeNote(shop.restaurant.tenantId, orderId, T1);

      await expectChanged(shop);
    });

    it('a new time counts as changed', async () => {
      const shop = await setup('Erneut Zeit');
      const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
      await fetched(shop);
      const moved = await withTenant(shop.restaurant.tenantId, (tx) =>
        rescheduleOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `time-${randomUUID()}`,
            confirmed_minutes: 40,
          },
          commandDeps,
        ),
      );
      expect(moved).toMatchObject({ ok: true, changed: true });

      await expectChanged(shop);
    });

    it('a completed delivery address counts as changed', async () => {
      const shop = await setup('Erneut Adresse');
      const orderId = await placeOrder(
        shop.restaurant,
        {
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `gap-${randomUUID()}`,
          items: [
            {
              item_id: shop.restaurant.itemId,
              variant_id: shop.restaurant.variantId,
              quantity: 1,
            },
          ],
          order_type: 'delivery',
          delivery_address: { postal_code: POSTAL },
          acknowledged: true,
        },
        T0,
      );
      await deliverPendingEvents(shop.restaurant.tenantId, T0);
      await fetched(shop);
      const completed = await withTenant(shop.restaurant.tenantId, (tx) =>
        completeDeliveryAddress(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `address-${randomUUID()}`,
            street: 'Probeweg (erfunden)',
            house_number: '3D',
          },
          commandDeps,
        ),
      );
      expect(completed).toEqual({ ok: true, changed: true });

      await expectChanged(shop);
    });
  });

  it('an unacknowledged order keeps "NICHT QUITTIERT" next to "NACHDRUCK"', async () => {
    const shop = await setup('Erneut Notdruck');
    const orderId = await placeOrder(
      shop.restaurant,
      orderInput(shop.restaurant, 'takeaway', { channel: 'voice' }),
      T0,
    );
    await seedJob(shop, orderId, 'initial');
    const first = await fetched(shop);
    expect(has(first, 'NACHDRUCK')).toBe(false);

    const second = await fetched(shop);

    for (const text of ['NICHT QUITTIERT', 'NACHDRUCK', FIRST_AT_NOON]) {
      expect(has(second, text), text).toBe(true);
    }
  });

  it.each([
    ['reprint', 'NACHDRUCK'],
    ['changed', 'GEÄNDERT'],
  ] as const)(
    'a %s bon keeps its own bar and adds the time of the earlier fetch',
    async (bonType, bar) => {
      const shop = await setup(`Erneut ${bonType}`);
      const orderId = await placeOrder(
        shop.restaurant,
        orderInput(shop.restaurant, 'takeaway'),
        T0,
      );
      await seedJob(shop, orderId, bonType);
      const first = await fetched(shop);
      expect(has(first, bar)).toBe(true);
      expect(has(first, 'Vielleicht')).toBe(false);

      const second = await fetched(shop);

      expect(has(second, bar)).toBe(true);
      expect(has(second, FIRST_AT_NOON)).toBe(true);
    },
  );

  it('two restaurants: a change in B leaves the refetched bon of A unchanged', async () => {
    const a = await setup('Erneut Mandant A');
    const b = await setup('Erneut Mandant B');
    await placePrintedOrder(a.restaurant, 'takeaway', T0);
    const orderB = await placePrintedOrder(b.restaurant, 'takeaway', T0);
    await fetched(a);
    await fetched(b);
    await amendQuantity(b.restaurant, orderB, 2, T1);
    await changeNote(b.restaurant.tenantId, orderB, T1);

    const secondA = await fetched(a);
    const secondB = await fetched(b);

    expect(has(secondA, 'NACHDRUCK')).toBe(true);
    expect(has(secondA, 'GEÄNDERT')).toBe(false);
    expect(has(secondB, 'GEÄNDERT')).toBe(true);
  });
});
