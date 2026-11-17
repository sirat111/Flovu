import { createOrder, createOrderVerdict, quoteOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import type { CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';

// Stückpreis und Summe je Gericht stehen nur für die Anzeige in der Rechnung (ADR 0040, Nachtrag
// 2026-11-03). `createOrder` rechnet über dieselbe Rechnung, schreibt beide aber weder in die Position noch
// ins Ereignis: Beleg und Audit-Trail bleiben, wie sie sind. Das Urteil gibt sie gar nicht erst als
// Bestell-Zeile weiter. Erfundene Testdaten.

const TZ = 'Europe/Berlin';
const USER = 'user:0a11ce00-0000-4000-8000-000000000002';

const DISPLAY_FIELDS = ['piece_total_cents', 'item_totals'];

describe('createOrder — display fields of the quote stay out of the record', () => {
  let migrator: DbClient;
  let f: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedQuoteFixture(migrator, 'Anzeige');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function items() {
    return [
      {
        item_id: f.pizza.itemId,
        variant_id: f.pizza.variantId,
        quantity: 2,
        option_ids: [f.pizzaOptions.basil],
      },
      { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 },
    ];
  }

  it('hands the verdict no totals per item', async () => {
    const quote = await withTenant(f.tenantId, (tx) =>
      quoteOrder(tx, { order_type: 'pickup', items: items() }, TZ, TUESDAY_NOON_BERLIN, '04:00'),
    );

    const verdict = createOrderVerdict(quote);

    if (!verdict.ok) throw new Error('test: expected an accepted quote');
    expect(Object.keys(verdict.order).sort()).toEqual([
      'computed_total_cents',
      'lines',
      'subtotal_cents',
      'tax_cents',
    ]);
  });

  it('writes neither field into the order items or the event', async () => {
    const result: CreateOrderResult = await withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          contact_name: 'Testgast (erfunden)',
          items: items(),
          idempotency_key: randomUUID(),
        },
        fixedDeps(TUESDAY_NOON_BERLIN),
      ),
    );
    if (!result.ok) throw new Error(`test: expected a created order, got ${result.error}`);

    const stored = await runAsTenant(migrator, f.tenantId, async () => {
      const rows = await migrator.query<Record<string, unknown>>(
        `select * from order_items where order_id = $1 order by position_no`,
        [result.order_id],
      );
      const events = await migrator.query<{ payload: unknown }>(
        `select payload from order_events where order_id = $1`,
        [result.order_id],
      );
      return { rows: rows.rows, events: events.rows };
    });

    expect(stored.rows).toHaveLength(2);
    expect(stored.events.length).toBeGreaterThan(0);
    const written = JSON.stringify(stored);
    for (const field of DISPLAY_FIELDS) expect(written).not.toContain(field);
  });
});
