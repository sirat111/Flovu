import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderItem, CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Absicherung des Schreibwegs: Bei gueltiger Karte gewinnt eine Lieferablehnung weiterhin vor jedem
// Positionsproblem, und ein spaeter Replay mit bekanntem Idempotenz-Schluessel liefert die bestehende
// Bestellung, bevor die Karte erneut gerechnet wird (Artikel inzwischen archiviert).

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';

describe('createOrder — rejection order and replay stay unchanged', () => {
  let migrator: DbClient;
  let f: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedQuoteFixture(migrator, 'Schreibweg');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function deliver(
    postalCode: string,
    items: readonly CreateOrderItem[],
    now: Date = TUESDAY_NOON_BERLIN,
    key = `rejection-order-${randomUUID()}`,
  ): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: USER,
          idempotency_key: key,
          items,
          contact_name: 'Testkunde (erfunden)',
          contact_phone: '+49 30 23125 002',
          delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: postalCode },
        },
        fixedDeps(now),
      ),
    );
  }

  const soldOut = () => ({
    item_id: f.soldOut.itemId,
    variant_id: f.soldOut.variantId,
    quantity: 1,
  });

  it('returns outside_delivery_area even when a position is unknown', async () => {
    const result = await deliver(POSTAL.outside, [
      { item_id: f.pizza.itemId, variant_id: f.drink.variantId, quantity: 1 },
    ]);
    expect(result).toEqual({ ok: false, error: 'outside_delivery_area' });
  });

  it('returns delivery_unavailable even when an extra has no surcharge', async () => {
    const result = await deliver(POSTAL.noFee, [
      {
        item_id: f.priceless.itemId,
        variant_id: f.priceless.variantId,
        quantity: 1,
        option_ids: [f.pricelessOption],
      },
    ]);
    expect(result).toEqual({ ok: false, error: 'delivery_unavailable' });
  });

  it('returns closed even when a position is sold out', async () => {
    const result = await deliver(POSTAL.centre, [soldOut()], TUESDAY_BEFORE_OPEN_BERLIN);
    expect(result).toEqual({ ok: false, error: 'closed' });
  });

  it('returns item_unavailable rather than below_minimum_order for a known zone', async () => {
    const result = await deliver(POSTAL.centre, [
      { item_id: f.small.itemId, variant_id: f.small.variantId, quantity: 1 },
      soldOut(),
    ]);
    expect(result).toEqual({ ok: false, error: 'item_unavailable' });
  });

  it('replays the existing order for a known key after its item was archived', async () => {
    // Eigener Artikel nur fuer diesen Fall, damit das Archivieren keinen anderen Fall beruehrt.
    const own = await seedOrderableItem(migrator, f.tenantId, f.categoryId, {
      name: 'Pizza Wiederholung (erfunden)',
      priceCents: 1600,
    });
    const key = `rejection-order-replay-${randomUUID()}`;
    const items = [{ item_id: own.itemId, variant_id: own.variantId, quantity: 1 }];
    const first = await deliver(POSTAL.centre, items, TUESDAY_NOON_BERLIN, key);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(`update menu_items set archived_at = now() where id = $1`, [own.itemId]);
    });

    // Spaeter, ausserhalb der Oeffnungszeit und mit inzwischen archiviertem Artikel.
    const replay = await deliver(POSTAL.centre, items, TUESDAY_BEFORE_OPEN_BERLIN, key);
    expect(replay).toEqual({
      ok: true,
      order_id: first.order_id,
      order_number: first.order_number,
      status: first.status,
    });
  });
});
