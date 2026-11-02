import { amendOrder, createOrder } from '@fluvo/core';
import type {
  AmendOrderInput,
  AmendOrderResult,
  Cents,
  CreateOrderInput,
  CreateOrderResult,
} from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { POSTAL, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';

// Gesamtpreis von Hand und spaetere Aenderung (ADR 0046): Wird eine Bestellung mit gesetztem Preis
// geaendert, entfaellt der gesetzte Preis ausdruecklich. Die neue Fassung traegt die berechnete Summe,
// der Kopf verliert `manual_total_cents`, Fassung 1 bleibt unveraendert (nur anfuegen, ADR 0022).
// `order.amended` vermerkt das mit `manual_total_cleared: true`; `from_total_cents`/`to_total_cents`
// sind die zahlbaren Betraege vorher und nachher. Einen neuen Preis beim Aendern gibt es noch nicht.
// Nachgelesen wird mit der Laufzeitrolle `fluvo_app`.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000078';

interface HeadRow {
  readonly current_revision: number;
  readonly order_type: string;
  readonly subtotal_cents: number;
  readonly total_cents: number;
  readonly delivery_fee_cents: number | null;
  readonly manual_total_cents: number | null;
}

interface RevisionRow {
  readonly revision: number;
  readonly subtotal_cents: number;
  readonly total_cents: number;
  readonly manual_total_cents: number | null;
}

describe('amendOrder — amending an order with a set total clears the set total', () => {
  let migrator: DbClient;
  let app: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedQuoteFixture(migrator, 'Preis von Hand aendern');
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  // Eine Pizza zu 1200 Cent zum Abholen.
  async function pickupOrder(manualTotalCents?: Cents): Promise<string> {
    const input: CreateOrderInput = {
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `amend-manual-${randomUUID()}`,
      items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
      ...(manualTotalCents === undefined ? {} : { manual_total_cents: manualTotalCents }),
    };
    return created(input);
  }

  // Zwei Pizzen (2400 Cent) in die Zone Mitte, Gebuehr 250 → berechnet 2650.
  async function deliveryOrder(manualTotalCents: Cents): Promise<string> {
    return created({
      order_type: 'delivery',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `amend-manual-${randomUUID()}`,
      items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 2 }],
      delivery_address: {
        street: 'Erfundene Gasse',
        house_number: '1',
        postal_code: POSTAL.centre,
      },
      manual_total_cents: manualTotalCents,
    });
  }

  async function created(input: CreateOrderInput): Promise<string> {
    const result = await withTenant<CreateOrderResult>(a.tenantId, (tx) =>
      createOrder(tx, input, deps),
    );
    if (!result.ok) throw new Error(`createOrder lehnte ab: ${result.error}`);
    return result.order_id;
  }

  function amend(input: AmendOrderInput): Promise<AmendOrderResult> {
    return withTenant<AmendOrderResult>(a.tenantId, (tx) => amendOrder(tx, input, deps));
  }

  function twoPizzas(orderId: string, idempotencyKey: string): AmendOrderInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: idempotencyKey,
      items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 2 }],
    };
  }

  async function head(orderId: string): Promise<HeadRow | undefined> {
    return runAsTenant(app, a.tenantId, async () => {
      const res = await app.query<HeadRow>(
        `select current_revision::int as current_revision, order_type,
                subtotal_cents::int as subtotal_cents, total_cents::int as total_cents,
                delivery_fee_cents::int as delivery_fee_cents,
                manual_total_cents::int as manual_total_cents
           from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function revisions(orderId: string): Promise<readonly RevisionRow[]> {
    return runAsTenant(app, a.tenantId, async () => {
      const res = await app.query<RevisionRow>(
        `select revision::int as revision, subtotal_cents::int as subtotal_cents,
                total_cents::int as total_cents, manual_total_cents::int as manual_total_cents
           from order_revisions where order_id = $1 order by revision`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function amendedEvents(
    orderId: string,
  ): Promise<ReadonlyArray<{ readonly actor: string; readonly payload: Record<string, unknown> }>> {
    return runAsTenant(app, a.tenantId, async () => {
      const res = await app.query<{ actor: string; payload: Record<string, unknown> }>(
        `select actor, payload from order_events
          where order_id = $1 and type = 'order.amended' order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('changing the positions: the new revision carries the computed total, the set total is gone', async () => {
    const orderId = await pickupOrder(1000);

    const result = await amend(twoPizzas(orderId, `amend-manual-op-${randomUUID()}`));
    expect(result).toMatchObject({ ok: true, revision: 2, changed: true });

    expect(await head(orderId)).toEqual({
      current_revision: 2,
      order_type: 'pickup',
      subtotal_cents: 2400,
      total_cents: 2400,
      delivery_fee_cents: null,
      manual_total_cents: null,
    });
    // Fassung 1 behaelt den gesetzten Preis; nichts wird ueberschrieben.
    expect(await revisions(orderId)).toEqual([
      { revision: 1, subtotal_cents: 1200, total_cents: 1000, manual_total_cents: 1000 },
      { revision: 2, subtotal_cents: 2400, total_cents: 2400, manual_total_cents: null },
    ]);

    const events = await amendedEvents(orderId);
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toBe(STAFF);
    expect(events[0]?.payload).toMatchObject({
      from_revision: 1,
      to_revision: 2,
      from_total_cents: 1000,
      to_total_cents: 2400,
      manual_total_cleared: true,
    });
  });

  it('even amending to the same positions clears the set total and charges the computed total', async () => {
    const orderId = await pickupOrder(1000);

    const result = await amend({
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `amend-manual-op-${randomUUID()}`,
      items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
    });
    expect(result).toMatchObject({ ok: true, revision: 2, changed: true });

    expect(await head(orderId)).toMatchObject({ total_cents: 1200, manual_total_cents: null });
    expect((await amendedEvents(orderId))[0]?.payload).toMatchObject({
      from_total_cents: 1000,
      to_total_cents: 1200,
      manual_total_cleared: true,
    });
  });

  it('a pure order-type switch of a delivery with a set total clears it as well', async () => {
    const orderId = await deliveryOrder(2000);

    const result = await amend({
      order_id: orderId,
      role: 'owner',
      actor: STAFF,
      idempotency_key: `amend-manual-op-${randomUUID()}`,
      order_type: 'pickup',
    });
    expect(result).toMatchObject({ ok: true, revision: 2, changed: true });

    expect(await head(orderId)).toEqual({
      current_revision: 2,
      order_type: 'pickup',
      subtotal_cents: 2400,
      total_cents: 2400,
      delivery_fee_cents: null,
      manual_total_cents: null,
    });
    expect((await amendedEvents(orderId))[0]?.payload).toMatchObject({
      from_total_cents: 2000,
      to_total_cents: 2400,
      manual_total_cleared: true,
    });
  });

  it('a replay of the amendment writes no second revision, no second event and keeps the set total cleared', async () => {
    const orderId = await pickupOrder(1000);
    const key = `amend-manual-op-${randomUUID()}`;
    expect(await amend(twoPizzas(orderId, key))).toMatchObject({ ok: true, changed: true });

    expect(await amend(twoPizzas(orderId, key))).toMatchObject({
      ok: true,
      revision: 2,
      changed: false,
    });
    expect(await revisions(orderId)).toHaveLength(2);
    expect(await amendedEvents(orderId)).toHaveLength(1);
    expect(await head(orderId)).toMatchObject({ total_cents: 2400, manual_total_cents: null });
  });

  it('an order without a set total is amended as before and records manual_total_cleared = false', async () => {
    const orderId = await pickupOrder();

    expect(await amend(twoPizzas(orderId, `amend-manual-op-${randomUUID()}`))).toMatchObject({
      ok: true,
      changed: true,
    });

    expect(await head(orderId)).toMatchObject({ total_cents: 2400, manual_total_cents: null });
    const payload = (await amendedEvents(orderId))[0]?.payload;
    expect(payload).toMatchObject({ from_total_cents: 1200, to_total_cents: 2400 });
    expect(payload?.['manual_total_cleared']).toBe(false);
  });

  it('an amendment cannot set a new total yet — the field is rejected and nothing changes', async () => {
    const orderId = await pickupOrder(1000);
    const input: unknown = {
      ...twoPizzas(orderId, `amend-manual-op-${randomUUID()}`),
      manual_total_cents: 900,
    };
    const result = await withTenant<AmendOrderResult>(a.tenantId, (tx) =>
      // Bewusst ausserhalb des Eingabetyps: der Befehl prueft die Eingabe selbst am Schema.
      amendOrder(tx, input as AmendOrderInput, deps),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await head(orderId)).toMatchObject({
      current_revision: 1,
      total_cents: 1000,
      manual_total_cents: 1000,
    });
    expect(await amendedEvents(orderId)).toHaveLength(0);
  });
});
