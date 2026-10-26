import { previewOrder, quoteOrder } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { OrderPreviewResponseSchema, type OrderPreviewResponse } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Vorschau einer Bestellung fuer die Annahme: dieselbe Rechnung wie `createOrder`, das Urteil nur als
// ok oder Fehlercode. Die Zeitzone kommt aus dem Tenant, die Uhr wird hereingereicht; die Vorschau
// laeuft in einer Nur-Lese-Transaktion, in der PostgreSQL jeden Schreibversuch ablehnt.

describe('previewOrder — quote and verdict for the preview', () => {
  let migrator: DbClient;
  let berlin: QuoteFixture;
  let newYork: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    berlin = await seedQuoteFixture(migrator, 'Vorschau Berlin');
    // Dieselben Oeffnungszeiten (Di 11–22 Ortszeit); um 12:00 Berlin ist es in New York 06:00.
    newYork = await seedQuoteFixture(migrator, 'Vorschau New York', 'America/New_York');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function draftFor(f: QuoteFixture, itemCount = 2) {
    return {
      order_type: 'delivery',
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: itemCount }],
      delivery_address: { postal_code: POSTAL.centre },
    } as const;
  }

  it('returns the same quote as quoteOrder and an ok verdict without the frozen order', async () => {
    const draft = draftFor(berlin);
    const preview = await withTenant(berlin.tenantId, (tx) =>
      previewOrder(tx, draft, TUESDAY_NOON_BERLIN),
    );
    const quote = await withTenant(berlin.tenantId, (tx) =>
      quoteOrder(tx, draft, 'Europe/Berlin', TUESDAY_NOON_BERLIN),
    );
    expect(preview).toEqual({ quote, verdict: { ok: true } });
  });

  it('judges a rejection as its code only', async () => {
    const preview = await withTenant(berlin.tenantId, (tx) =>
      previewOrder(tx, draftFor(berlin, 1), TUESDAY_NOON_BERLIN),
    );
    expect(preview.verdict).toEqual({ ok: false, error: 'below_minimum_order' });
  });

  it('takes the timezone from the tenant, never from the caller', async () => {
    const preview = await withTenant(newYork.tenantId, (tx) =>
      previewOrder(tx, draftFor(newYork), TUESDAY_NOON_BERLIN),
    );
    expect(preview.verdict).toEqual({ ok: false, error: 'closed' });
  });

  it('runs read-only: a write in the same transaction is rejected', async () => {
    const before = await orderTableCounts(migrator, berlin.tenantId);
    await expect(
      withTenant(berlin.tenantId, async (tx) => {
        await previewOrder(tx, draftFor(berlin), TUESDAY_NOON_BERLIN);
        await tx.execute(sql`insert into order_counters (tenant_id) values (${berlin.tenantId})`);
      }),
    ).rejects.toMatchObject({ cause: { code: '25006' } });
    expect(await orderTableCounts(migrator, berlin.tenantId)).toEqual(before);
  });

  it('fits the response schema of the preview route', async () => {
    const preview = await withTenant(berlin.tenantId, (tx) =>
      previewOrder(tx, draftFor(berlin), TUESDAY_NOON_BERLIN),
    );
    // Typpruefung: die Kern-Form ist der Antwort-Form zuweisbar.
    const typed: OrderPreviewResponse = preview;
    expect(OrderPreviewResponseSchema.safeParse(typed).success).toBe(true);
  });
});
