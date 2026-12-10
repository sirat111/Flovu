import { createOrder, readOrderDetail } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderResult, SavedQuoteDraft } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { POSTAL, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  deliveryDraft,
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  saveQuote,
  savedQuote,
} from './helpers/stored-quotes.js';

// Die vorgelesene Zeit (ADR 0070, Bon „ca. N Min (KI)“): Das Angebot sagt eine Zeit zu (`promised_minutes`, dieselbe
// Regel wie die Vorschau) und haelt sie fest. Die Bestellung aus dem Angebot traegt genau diese Minuten als
// `quoted_minutes`, auch wenn sich Zonenzeit oder Abholzeit zwischen Angebot und Ja aendern: Der Gast hat die Zeit
// gehoert, die vorgelesen wurde. Sagt das Angebot keine Zeit zu (Zone ohne Lieferzeit), bleibt das Feld leer. Eine
// vorgelesene Zeit ist keine bestaetigte: `confirmed_minutes` bleibt leer. `order.created` nennt die Minuten als Zahl,
// sonst nichts dazu. Eine Bestellung ohne Angebot traegt keine vorgelesene Zeit. Als Laufzeitrolle, Uhr hereingereicht,
// erfundene Daten.

// Lieferzeit der Zone Mitte und Standard-Abholzeit in `seedQuoteFixture`.
const CENTRE_MINUTES = 35;
const PICKUP_MINUTES = 20;
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000329';

interface MinutesRow {
  readonly quoted_minutes: number | null;
  readonly confirmed_minutes: number | null;
}

describe('createOrderFromQuote — the minutes read out', () => {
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

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  async function minutesOf(tenantId: string, orderId: string): Promise<MinutesRow | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<MinutesRow>(
        'select quoted_minutes, confirmed_minutes from orders where id = $1',
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function createdPayloadOf(
    tenantId: string,
    orderId: string,
  ): Promise<Record<string, unknown> | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ payload: Record<string, unknown> }>(
        `select payload from order_events where order_id = $1 and type = 'order.created'`,
        [orderId],
      );
      return res.rows[0]?.payload;
    });
  }

  async function promisedMinutesStored(
    tenantId: string,
    quoteId: string,
  ): Promise<number | null | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ promised_minutes: number | null }>(
        'select promised_minutes from order_quotes where id = $1',
        [quoteId],
      );
      return res.rows[0]?.promised_minutes;
    });
  }

  // Angebot ablegen und nach dem Ja anlegen; `between` laeuft zwischen Angebot und Ja.
  async function quoteAndOrder(
    f: QuoteFixture,
    draft: SavedQuoteDraft,
    between: () => Promise<void> = () => Promise.resolve(),
  ): Promise<{ readonly quoteId: string; readonly orderId: string; readonly promised: unknown }> {
    const conversation = randomUUID();
    const quote = savedQuote(await saveQuote(f.tenantId, conversation, draft, TUESDAY_NOON_BERLIN));
    await between();
    const created = createdFromQuote(
      await orderFromQuote(f.tenantId, quote.quote_id, conversation, at(2)),
    );
    return { quoteId: quote.quote_id, orderId: created.order_id, promised: quote.promised_minutes };
  }

  async function setZoneMinutes(f: QuoteFixture, minutes: number | null): Promise<void> {
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query('update delivery_zones set delivery_time_minutes = $1 where id = $2', [
        minutes,
        f.zoneCentre,
      ]);
    });
  }

  async function setPickupMinutes(f: QuoteFixture, minutes: number): Promise<void> {
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query('update tenants set pickup_time_minutes = $1 where id = $2', [
        minutes,
        f.tenantId,
      ]);
    });
  }

  describe('the quote keeps its promised minutes', () => {
    it('stores the minutes it promised for a delivery', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten gespeichert (erfunden)');
      const conversation = randomUUID();
      const quote = savedQuote(
        await saveQuote(
          f.tenantId,
          conversation,
          deliveryDraft([{ dish: f.pizza, quantity: 2 }]),
          TUESDAY_NOON_BERLIN,
        ),
      );
      expect(quote.promised_minutes).toBe(CENTRE_MINUTES);
      expect(await promisedMinutesStored(f.tenantId, quote.quote_id)).toBe(CENTRE_MINUTES);
    });

    it('stores no minutes for a delivery into a zone without a delivery time', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten ohne Zone gespeichert (erfunden)');
      const quote = savedQuote(
        await saveQuote(
          f.tenantId,
          randomUUID(),
          deliveryDraft([{ dish: f.pizza, quantity: 2 }], POSTAL.edge),
          TUESDAY_NOON_BERLIN,
        ),
      );
      expect(await promisedMinutesStored(f.tenantId, quote.quote_id)).toBeNull();
    });
  });

  describe('the order from the quote', () => {
    it('carries the delivery minutes read out as quoted_minutes, not as a confirmed time', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Lieferung (erfunden)');
      const { orderId, promised } = await quoteAndOrder(
        f,
        deliveryDraft([{ dish: f.pizza, quantity: 2 }]),
      );
      expect(promised).toBe(CENTRE_MINUTES);
      expect(await minutesOf(f.tenantId, orderId)).toEqual({
        quoted_minutes: CENTRE_MINUTES,
        confirmed_minutes: null,
      });
    });

    it('carries the pickup minutes read out for a pickup', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Abholung (erfunden)');
      const { orderId } = await quoteAndOrder(f, pickupDraft([{ dish: f.pizza }]));
      expect(await minutesOf(f.tenantId, orderId)).toEqual({
        quoted_minutes: PICKUP_MINUTES,
        confirmed_minutes: null,
      });
    });

    it('keeps the minutes read out when the zone time changes between quote and yes', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Zone geaendert (erfunden)');
      const { orderId } = await quoteAndOrder(
        f,
        deliveryDraft([{ dish: f.pizza, quantity: 2 }]),
        () => setZoneMinutes(f, 50),
      );
      expect(await minutesOf(f.tenantId, orderId)).toMatchObject({
        quoted_minutes: CENTRE_MINUTES,
      });
    });

    it('keeps the minutes read out when the zone loses its time between quote and yes', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Zone geleert (erfunden)');
      const { orderId } = await quoteAndOrder(
        f,
        deliveryDraft([{ dish: f.pizza, quantity: 2 }]),
        () => setZoneMinutes(f, null),
      );
      expect(await minutesOf(f.tenantId, orderId)).toMatchObject({
        quoted_minutes: CENTRE_MINUTES,
      });
    });

    it('keeps the minutes read out when the pickup time changes between quote and yes', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Abholzeit geaendert (erfunden)');
      const { orderId } = await quoteAndOrder(f, pickupDraft([{ dish: f.pizza }]), () =>
        setPickupMinutes(f, 45),
      );
      expect(await minutesOf(f.tenantId, orderId)).toMatchObject({
        quoted_minutes: PICKUP_MINUTES,
      });
    });

    it('carries no minutes when the zone had no time at the quote', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Zone ohne Zeit (erfunden)');
      const { orderId, promised } = await quoteAndOrder(
        f,
        deliveryDraft([{ dish: f.pizza, quantity: 2 }], POSTAL.edge),
      );
      expect(promised).toBeNull();
      expect(await minutesOf(f.tenantId, orderId)).toEqual({
        quoted_minutes: null,
        confirmed_minutes: null,
      });
    });

    it('order.created names the minutes as a number', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Ereignis (erfunden)');
      const { orderId } = await quoteAndOrder(f, deliveryDraft([{ dish: f.pizza, quantity: 2 }]));
      const payload = await createdPayloadOf(f.tenantId, orderId);
      expect(payload).toMatchObject({ quoted_minutes: CENTRE_MINUTES });
      expect(payload).not.toHaveProperty('confirmed_minutes');
    });

    it('order.created names no minutes when none were read out', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Ereignis ohne (erfunden)');
      const { orderId } = await quoteAndOrder(
        f,
        deliveryDraft([{ dish: f.pizza, quantity: 2 }], POSTAL.edge),
      );
      expect(await createdPayloadOf(f.tenantId, orderId)).not.toHaveProperty('quoted_minutes');
    });

    it('the order detail shows the minutes read out', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Detail (erfunden)');
      const { orderId } = await quoteAndOrder(f, deliveryDraft([{ dish: f.pizza, quantity: 2 }]));
      const detail = await withTenant(f.tenantId, (tx) => readOrderDetail(tx, orderId));
      expect(detail).toMatchObject({
        ok: true,
        detail: { quoted_minutes: CENTRE_MINUTES, confirmed_minutes: null, due_at: null },
      });
    });

    it('a repeat of the same quote returns the order with its minutes unchanged', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten Wiederholung (erfunden)');
      const conversation = randomUUID();
      const quote = savedQuote(
        await saveQuote(
          f.tenantId,
          conversation,
          deliveryDraft([{ dish: f.pizza, quantity: 2 }]),
          TUESDAY_NOON_BERLIN,
        ),
      );
      const first = createdFromQuote(
        await orderFromQuote(f.tenantId, quote.quote_id, conversation, at(1)),
      );
      await setZoneMinutes(f, 60);
      expect(await orderFromQuote(f.tenantId, quote.quote_id, conversation, at(3))).toEqual(first);
      expect(await minutesOf(f.tenantId, first.order_id)).toMatchObject({
        quoted_minutes: CENTRE_MINUTES,
      });
    });
  });

  describe('an order without a quote', () => {
    it('carries no minutes read out, and order.created names none', async () => {
      const f = await seedQuoteFixture(migrator, 'Minuten ohne Angebot (erfunden)');
      const result = await withTenant<CreateOrderResult>(f.tenantId, (tx) =>
        createOrder(
          tx,
          {
            ...deliveryDraft([{ dish: f.pizza, quantity: 2 }]),
            actor: STAFF,
            channel: 'manual',
            idempotency_key: `von-hand-${randomUUID()}`,
            acknowledged: true,
          },
          fixedDeps(TUESDAY_NOON_BERLIN),
        ),
      );
      if (!result.ok) throw new Error(`createOrder lehnte ab: ${result.error}`);
      expect(await minutesOf(f.tenantId, result.order_id)).toEqual({
        quoted_minutes: null,
        confirmed_minutes: null,
      });
      expect(await createdPayloadOf(f.tenantId, result.order_id)).not.toHaveProperty(
        'quoted_minutes',
      );
    });
  });

  // Zwei Restaurants mit verschiedener Abholzeit: Jede Bestellung traegt die Minuten, die ihr eigenes Restaurant
  // vorgelesen hat.
  describe('two restaurants', () => {
    it('an order of A carries the minutes of A, one of B those of B', async () => {
      const a = await seedQuoteFixture(migrator, 'Minuten zwei A (erfunden)');
      const b = await seedQuoteFixture(migrator, 'Minuten zwei B (erfunden)');
      await setPickupMinutes(a, 25);
      await setPickupMinutes(b, 55);

      const ofA = await quoteAndOrder(a, pickupDraft([{ dish: a.pizza }]));
      const ofB = await quoteAndOrder(b, pickupDraft([{ dish: b.pizza }]));

      expect(await minutesOf(a.tenantId, ofA.orderId)).toMatchObject({ quoted_minutes: 25 });
      expect(await minutesOf(b.tenantId, ofB.orderId)).toMatchObject({ quoted_minutes: 55 });
      expect(await minutesOf(b.tenantId, ofA.orderId)).toBeUndefined();
    });
  });
});
