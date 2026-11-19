import { amendOrder, createOrder, freezeOrderLines, type OrderLineInput } from '@fluvo/core';
import type { AmendOrderInput, AmendOrderResult, CreateOrderResult } from '@fluvo/schemas';
import { sql, withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { revisionLinesFrom, writeOrderRevision } from '../src/order-revision-write.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  type OrderableItem,
  runAsTenant,
  seedAlwaysOpen,
  seedDailyPriceOffer,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Der eingefrorene Angebotsstand einer Position (ADR 0065 Punkte 4 und 5) geht beim Aendern mit: Eine uebernommene
// Zeile behaelt Angebots-ID, Angebotsnamen, Kartenpreis und Einzelpreis wortgleich (ADR 0022, Nachtrag 2026-11-13),
// auch beim reinen Wechsel der Bestellart. Eine Bestellung mit Angebotszeile entsteht hier ueber den einen Schreibweg
// einer Fassung als Laufzeitrolle, damit der eingefrorene Angebotsstand unabhaengig von der Preisregel feststeht. Das
// hier angelegte Angebot waehlt kein Gericht aus (weder Kategorie noch Eintraege) und trifft deshalb auf keine neu
// bepreiste Position zu; die Preisregel beim Aendern pruefen amend-order-daily-price.db.test.ts. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-0000000000af';
const MENU_PRICE = 900;
const OFFER_PRICE = 700;

interface LineRow {
  readonly position_no: number;
  readonly item_name_snapshot: string;
  readonly quantity: number;
  readonly unit_price_cents: number;
  readonly line_total_cents: number;
  readonly offer_id: string | null;
  readonly offer_name_snapshot: string | null;
  readonly list_price_cents: number | null;
}

type AmendItems = NonNullable<AmendOrderInput['items']>;

describe('amendOrder keeps the frozen offer snapshot of a position', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let categoryId: string;
  let offerId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    ({ categoryId } = await seedMenuTree(migrator, tenant.id));
    offerId = await seedDailyPriceOffer(migrator, tenant.id, {
      name: 'Pizzatag (erfunden)',
      priceCents: OFFER_PRICE,
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function dish(priceCents: number): Promise<OrderableItem & { readonly name: string }> {
    const name = `Gericht ${randomUUID()} (erfunden)`;
    return seedOrderableItem(migrator, tenant.id, categoryId, { name, priceCents }).then(
      (item) => ({ ...item, name }),
    );
  }

  // Eine abgeholte Bestellung in Fassung 1, deren erste Position zum Angebotspreis eingefroren ist.
  async function orderWithOfferLine(dishName: string, quantity: number): Promise<string> {
    const orderId = randomUUID();
    const input: OrderLineInput = {
      item_name: dishName,
      item_number: null,
      variant_name: 'klein',
      quantity,
      unit_price_cents: OFFER_PRICE,
      tax_rate: 'reduced',
      offer: { offer_id: offerId, name: 'Pizzatag (erfunden)', list_price_cents: MENU_PRICE },
    };
    const frozen = freezeOrderLines([input]);
    await withTenant(tenant.id, async (tx) => {
      await tx.execute(sql`
        insert into orders
          (id, tenant_id, order_number, order_type, status, current_revision, business_date,
           is_preorder, is_test, channel, subtotal_cents, total_cents, idempotency_key, created_at)
        values
          (${orderId}, ${tenant.id}, ${`angebot-${randomUUID()}`}, 'pickup', 'received', 1, '2026-10-06',
           false, false, 'manual', ${frozen.subtotal_cents}, ${frozen.total_cents},
           ${`offer-${randomUUID()}`}, ${TUESDAY_NOON_BERLIN})
      `);
      await writeOrderRevision(tx, deps, {
        orderId,
        revision: 1,
        lines: revisionLinesFrom(frozen.lines),
        comboGroups: [],
        positionNotes: [],
        orderType: 'pickup',
        subtotalCents: frozen.subtotal_cents,
        deliveryFeeCents: null,
        totalCents: frozen.total_cents,
        manualTotalCents: null,
        deliveryZoneId: null,
        actor: ANNAHME,
        now: TUESDAY_NOON_BERLIN,
      });
    });
    return orderId;
  }

  function amend(
    orderId: string,
    change: Pick<AmendOrderInput, 'items'> | { readonly order_type: 'takeaway' },
  ): Promise<AmendOrderResult> {
    return withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `offer-op-${randomUUID()}`,
          expected_revision: 1,
          ...change,
        },
        deps,
      ),
    );
  }

  async function lines(orderId: string, revision: number): Promise<readonly LineRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<LineRow>(
        `select position_no, item_name_snapshot, quantity, unit_price_cents, line_total_cents,
                offer_id, offer_name_snapshot, list_price_cents
           from order_items where order_id = $1 and revision = $2 order by position_no`,
        [orderId, revision],
      );
      return res.rows;
    });
  }

  // Was eine Angebotszeile traegt, unabhaengig von Fassung, Menge und Zeilenbetrag.
  function offered() {
    return {
      offer_id: offerId,
      offer_name_snapshot: 'Pizzatag (erfunden)',
      list_price_cents: MENU_PRICE,
      unit_price_cents: OFFER_PRICE,
    };
  }

  function offerOf(row: LineRow | undefined) {
    if (row === undefined) throw new Error('Zeile fehlt');
    return {
      offer_id: row.offer_id,
      offer_name_snapshot: row.offer_name_snapshot,
      list_price_cents: row.list_price_cents,
      unit_price_cents: row.unit_price_cents,
    };
  }

  it('the write path stores the offer snapshot of a frozen line', async () => {
    const pizza = await dish(MENU_PRICE);
    const orderId = await orderWithOfferLine(pizza.name, 2);

    const [stored] = await lines(orderId, 1);

    expect(offerOf(stored)).toEqual(offered());
  });

  it('a carried position keeps its offer word for word; a new position the offer does not select carries none', async () => {
    const pizza = await dish(MENU_PRICE);
    const drink = await dish(250);
    const orderId = await orderWithOfferLine(pizza.name, 2);
    const items: AmendItems = [
      { from_position_no: 1, quantity: 2 },
      { item_id: drink.itemId, variant_id: drink.variantId, quantity: 1 },
    ];

    const result = await amend(orderId, { items });

    expect(result).toMatchObject({ ok: true, revision: 2 });
    const [before] = await lines(orderId, 1);
    const [kept, added] = await lines(orderId, 2);
    expect(offerOf(before)).toEqual(offered());
    expect(offerOf(kept)).toEqual(offered());
    expect(kept).toMatchObject({ quantity: 2, line_total_cents: 2 * OFFER_PRICE });
    expect(offerOf(added)).toEqual({
      offer_id: null,
      offer_name_snapshot: null,
      list_price_cents: null,
      unit_price_cents: 250,
    });
  });

  it('a carried position with another quantity keeps its offer and its offer price', async () => {
    const pizza = await dish(MENU_PRICE);
    const orderId = await orderWithOfferLine(pizza.name, 2);

    const result = await amend(orderId, { items: [{ from_position_no: 1, quantity: 3 }] });

    expect(result).toMatchObject({ ok: true, revision: 2 });
    const [before] = await lines(orderId, 1);
    const [kept] = await lines(orderId, 2);
    expect(offerOf(before)).toEqual(offered());
    expect(offerOf(kept)).toEqual(offered());
    expect(kept).toMatchObject({ quantity: 3, line_total_cents: 3 * OFFER_PRICE });
  });

  it('switching only the order type copies the offer snapshot into the new revision', async () => {
    const pizza = await dish(MENU_PRICE);
    const orderId = await orderWithOfferLine(pizza.name, 2);

    const result = await amend(orderId, { order_type: 'takeaway' });

    expect(result).toMatchObject({ ok: true, revision: 2 });
    const [before] = await lines(orderId, 1);
    const [copied] = await lines(orderId, 2);
    expect(offerOf(before)).toEqual(offered());
    expect(offerOf(copied)).toEqual(offered());
    expect(copied?.line_total_cents).toBe(before?.line_total_cents);
  });

  it('an order taken without an offer stores and carries all three fields empty', async () => {
    const pizza = await dish(MENU_PRICE);
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `plain-${randomUUID()}`,
          items: [{ item_id: pizza.itemId, variant_id: pizza.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error}`);

    const result = await amend(created.order_id, {
      items: [{ from_position_no: 1, quantity: 1 }],
    });

    expect(result).toMatchObject({ ok: true, revision: 2 });

    const empty = {
      offer_id: null,
      offer_name_snapshot: null,
      list_price_cents: null,
      unit_price_cents: MENU_PRICE,
    };
    const [first] = await lines(created.order_id, 1);
    const [second] = await lines(created.order_id, 2);
    expect(offerOf(first)).toEqual(empty);
    expect(offerOf(second)).toEqual(empty);
  });
});
