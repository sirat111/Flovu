import { createWebsiteOrder } from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import type { CreateWebsiteOrderInput } from '@fluvo/schemas';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { POSTAL, TUESDAY_BEFORE_OPEN_BERLIN } from './helpers/quote-fixture.js';
import {
  CENTRE_FEE_CENTS,
  CENTRE_MINUTES,
  created,
  EDGE_FEE_CENTS,
  PICKUP_MINUTES,
  PIZZA_CENTS,
  placeWebsiteOrder,
  refusedWithoutTrace,
  seedWebsiteShop,
  WEBSITE_NAME,
  WEBSITE_NOTE,
  WEBSITE_PHONE,
  WEBSITE_STREET,
  websiteDelivery,
  websiteKey,
  websitePickup,
  WIDE_LIMITS,
  type WebsiteShop,
} from './helpers/website-orders.js';

// Der Bestellweg der Website (ADR 0081 Punkte 5 bis 8): Er legt ueber denselben Weg an wie jede Bestellung, mit Kanal
// und Akteur `website`, unquittiert, mit der dem Gast gezeigten Zeit als genannter (nicht bestaetigter) Zeit. Weichen
// Summe oder Zeit von der Vorschau ab, entsteht nichts, und das Ergebnis nennt beide neuen Werte. Die Ablehnungen des
// gemeinsamen Wegs kommen unveraendert zurueck. Laufzeitrolle gegen echtes PostgreSQL, Uhr hereingereicht, erfundene
// Kontaktdaten.

type StoredOrder = {
  channel: string;
  status: string;
  order_type: string;
  acknowledged: boolean;
  total_cents: number;
  delivery_fee_cents: number | null;
  quoted_minutes: number | null;
  confirmed_minutes: number | null;
  requested_time: Date | null;
};

type StoredEvent = { type: string; actor: string; payload: Record<string, unknown> };

// Zaehlt jeden Zugriff auf eine Methode der Transaktion: Eine Ablehnung der Form fragt die Datenbank nicht.
function countingTx(tx: Tx, calls: { n: number }): Tx {
  return new Proxy(tx, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      calls.n += 1;
      return value.bind(target);
    },
  });
}

// Was die Route ungeprueft weiterreichen koennte: Der Kern prueft die Form selbst, darum darf der Typ hier luegen.
function unchecked(raw: unknown): CreateWebsiteOrderInput {
  return raw as CreateWebsiteOrderInput;
}

describe('createWebsiteOrder', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: WebsiteShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedWebsiteShop(migrator, 'Eingang A');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function storedOrder(orderId: string): Promise<StoredOrder | undefined> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<StoredOrder>(
        `select channel, status, order_type, acknowledged, total_cents::int as total_cents,
                delivery_fee_cents::int as delivery_fee_cents, quoted_minutes, confirmed_minutes,
                requested_time
           from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function eventsOf(orderId: string): Promise<readonly StoredEvent[]> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<StoredEvent>(
        `select type, actor, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function contactPhoneOf(orderId: string): Promise<string | undefined> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ contact_phone: string }>(
        `select contact_phone from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0]?.contact_phone;
    });
  }

  function expectFreeOfPersonalData(value: unknown): void {
    const serialized = JSON.stringify(value);
    for (const personal of [WEBSITE_NAME, WEBSITE_PHONE, WEBSITE_NOTE, WEBSITE_STREET]) {
      expect(serialized).not.toContain(personal);
    }
  }

  describe('a created order', () => {
    it('creates an unacknowledged pickup with the shown time as the quoted one', async () => {
      const result = await placeWebsiteOrder(a.tenantId, websitePickup(a));
      const order = created(result);
      expect(result).toEqual({
        ok: true,
        order_id: order.order_id,
        order_number: order.order_number,
        status: 'received',
        total_cents: PIZZA_CENTS,
        quoted_minutes: PICKUP_MINUTES,
      });
      expect(await storedOrder(order.order_id)).toEqual({
        channel: 'website',
        status: 'received',
        order_type: 'pickup',
        acknowledged: false,
        total_cents: PIZZA_CENTS,
        delivery_fee_cents: null,
        quoted_minutes: PICKUP_MINUTES,
        confirmed_minutes: null,
        requested_time: null,
      });
      expect(await contactPhoneOf(order.order_id)).toBe(WEBSITE_PHONE);
      expectFreeOfPersonalData(result);
    });

    it('writes exactly one order.created by the website, free of personal data', async () => {
      const order = created(await placeWebsiteOrder(a.tenantId, websiteDelivery(a)));
      const events = await eventsOf(order.order_id);
      expect(events.map((e) => [e.type, e.actor])).toEqual([['order.created', 'website']]);
      expect(events[0]?.payload).toMatchObject({
        channel: 'website',
        acknowledged: false,
        total_cents: 2 * PIZZA_CENTS + CENTRE_FEE_CENTS,
        quoted_minutes: CENTRE_MINUTES,
      });
      expect(events[0]?.payload).not.toHaveProperty('confirmed_minutes');
      expectFreeOfPersonalData(events);
    });

    it('creates a delivery whose total includes the fee', async () => {
      const result = await placeWebsiteOrder(a.tenantId, websiteDelivery(a, { pizzas: 2 }));
      const order = created(result);
      expect(result).toMatchObject({
        status: 'received',
        total_cents: 2 * PIZZA_CENTS + CENTRE_FEE_CENTS,
        quoted_minutes: CENTRE_MINUTES,
      });
      expect(await storedOrder(order.order_id)).toMatchObject({
        channel: 'website',
        order_type: 'delivery',
        acknowledged: false,
        total_cents: 2 * PIZZA_CENTS + CENTRE_FEE_CENTS,
        delivery_fee_cents: CENTRE_FEE_CENTS,
        quoted_minutes: CENTRE_MINUTES,
        confirmed_minutes: null,
      });
      expectFreeOfPersonalData(result);
    });

    it('creates a delivery into a zone without a kept time, with no quoted time', async () => {
      const input = websiteDelivery(a, { pizzas: 2, postal_code: POSTAL.edge });
      expect(input.shown_minutes).toBeNull();
      const result = await placeWebsiteOrder(a.tenantId, input);
      const order = created(result);
      expect(result).toMatchObject({
        total_cents: 2 * PIZZA_CENTS + EDGE_FEE_CENTS,
        quoted_minutes: null,
      });
      expect(await storedOrder(order.order_id)).toMatchObject({
        quoted_minutes: null,
        confirmed_minutes: null,
      });
      const events = await eventsOf(order.order_id);
      expect(events[0]?.payload).not.toHaveProperty('quoted_minutes');
    });
  });

  describe('the form', () => {
    it.each([
      ['an upper case key', { idempotency_key: websiteKey().toUpperCase() }],
      ['a general key', { idempotency_key: 'website-0001' }],
      ['a channel', { channel: 'manual' }],
      ['an actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000613' }],
      ['acknowledged', { acknowledged: true }],
      ['a confirmed time', { confirmed_minutes: 20 }],
      ['takeaway', { order_type: 'takeaway' }],
    ])('refuses %s before any query', async (_label, change) => {
      const calls = { n: 0 };
      const input = unchecked({ ...websitePickup(a), ...change });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        withTenant(a.tenantId, (tx) =>
          createWebsiteOrder(
            countingTx(tx, calls),
            input,
            WIDE_LIMITS,
            fixedDeps(TUESDAY_NOON_BERLIN),
          ),
        ),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(calls.n).toBe(0);
    });

    it('refuses a missing phone number', async () => {
      const { contact_phone: _dropped, ...withoutPhone } = websitePickup(a);
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        withTenant(a.tenantId, (tx) =>
          createWebsiteOrder(
            tx,
            unchecked(withoutPhone),
            WIDE_LIMITS,
            fixedDeps(TUESDAY_NOON_BERLIN),
          ),
        ),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
    });
  });

  describe('total or time changed since the preview', () => {
    it('refuses another total and names the new total and the time', async () => {
      const input = websitePickup(a, { expected_total_cents: PIZZA_CENTS - 100 });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, input),
      );
      expect(result).toEqual({
        ok: false,
        error: 'total_changed',
        total_cents: PIZZA_CENTS,
        promised_minutes: PICKUP_MINUTES,
      });
    });

    it('compares the payable total with the fee', async () => {
      const input = websiteDelivery(a, { expected_total_cents: 2 * PIZZA_CENTS });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, input),
      );
      expect(result).toEqual({
        ok: false,
        error: 'total_changed',
        total_cents: 2 * PIZZA_CENTS + CENTRE_FEE_CENTS,
        promised_minutes: CENTRE_MINUTES,
      });
    });

    it.each([
      ['another time', PICKUP_MINUTES + 5],
      ['no time where one is kept', null],
    ])('refuses %s and names both new values', async (_label, shown) => {
      const input = websitePickup(a, { shown_minutes: shown });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, input),
      );
      expect(result).toEqual({
        ok: false,
        error: 'minutes_changed',
        total_cents: PIZZA_CENTS,
        promised_minutes: PICKUP_MINUTES,
      });
    });

    it('refuses a time where none is kept and names null', async () => {
      const input = websiteDelivery(a, { pizzas: 2, postal_code: POSTAL.edge, shown_minutes: 30 });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, input),
      );
      expect(result).toEqual({
        ok: false,
        error: 'minutes_changed',
        total_cents: 2 * PIZZA_CENTS + EDGE_FEE_CENTS,
        promised_minutes: null,
      });
    });

    it('names the total first when both changed', async () => {
      const input = websitePickup(a, { expected_total_cents: 1, shown_minutes: 90 });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, input),
      );
      expect(result).toEqual({
        ok: false,
        error: 'total_changed',
        total_cents: PIZZA_CENTS,
        promised_minutes: PICKUP_MINUTES,
      });
    });

    it('creates the order when the guest confirms the new values with the same key', async () => {
      const key = websiteKey();
      const stale = websitePickup(a, { key, expected_total_cents: 999, shown_minutes: 45 });
      const refused = await placeWebsiteOrder(a.tenantId, stale);
      expect(refused).toMatchObject({ ok: false, error: 'total_changed' });
      const confirmed = await placeWebsiteOrder(a.tenantId, websitePickup(a, { key }));
      expect(confirmed).toMatchObject({
        ok: true,
        total_cents: PIZZA_CENTS,
        quoted_minutes: PICKUP_MINUTES,
      });
    });
  });

  describe('refusals of the shared path come back unchanged', () => {
    it('refuses while the restaurant is closed', async () => {
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, websitePickup(a), WIDE_LIMITS, TUESDAY_BEFORE_OPEN_BERLIN),
      );
      expect(result).toEqual({ ok: false, error: 'closed' });
    });

    it('refuses a dish that is not available', async () => {
      const items = [{ item_id: a.soldOut.itemId, variant_id: a.soldOut.variantId, quantity: 1 }];
      const input = websitePickup(a, { items, expected_total_cents: 900 });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, input),
      );
      expect(result).toEqual({ ok: false, error: 'item_unavailable' });
    });

    it('refuses a delivery below the minimum order value', async () => {
      const items = [{ item_id: a.small.itemId, variant_id: a.small.variantId, quantity: 1 }];
      const input = websiteDelivery(a, { items, expected_total_cents: 795 + CENTRE_FEE_CENTS });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, input),
      );
      expect(result).toEqual({ ok: false, error: 'below_minimum_order' });
    });

    it('refuses an address outside the delivery area', async () => {
      const input = websiteDelivery(a, { postal_code: POSTAL.outside });
      const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, input),
      );
      expect(result).toEqual({ ok: false, error: 'outside_delivery_area' });
    });
  });
});
