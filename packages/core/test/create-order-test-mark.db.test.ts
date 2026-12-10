import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderResult } from '@fluvo/schemas';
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
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  saveQuote,
  savedQuote,
} from './helpers/stored-quotes.js';

// Testmarke an der Bestellung (ADR 0069 Messvorgabe, ADR 0070 Punkt 6): Jede Bestellung in einem Test-Restaurant
// zaehlt als Test. Die Anlage uebernimmt `tenants.is_test` in `orders.is_test`, von Hand wie aus einem Angebot; in
// einem Restaurant ohne Marke bleibt sie `false`. Die Marke setzt nur die Eigentuemer-Rolle, gelesen wird als
// `fluvo_app` unter RLS. Uhr hereingereicht, erfundene Daten.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000330';

describe('createOrder — the test mark of the restaurant', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let marked: QuoteFixture;
  let unmarked: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    marked = await seedQuoteFixture(migrator, 'Testmarke Bestellung A (erfunden)');
    unmarked = await seedQuoteFixture(migrator, 'Testmarke Bestellung B (erfunden)');
    await runAsTenant(migrator, marked.tenantId, () =>
      migrator.query('update tenants set is_test = true where id = $1', [marked.tenantId]),
    );
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function isTestOf(tenantId: string, orderId: string): Promise<boolean | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ is_test: boolean }>(
        'select is_test from orders where id = $1',
        [orderId],
      );
      return res.rows[0]?.is_test;
    });
  }

  async function byHand(f: QuoteFixture): Promise<string> {
    const result = await withTenant<CreateOrderResult>(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          ...pickupDraft([{ dish: f.pizza }]),
          actor: STAFF,
          channel: 'manual',
          idempotency_key: `testmarke-${randomUUID()}`,
          acknowledged: true,
        },
        fixedDeps(TUESDAY_NOON_BERLIN),
      ),
    );
    if (!result.ok) throw new Error(`createOrder lehnte ab: ${result.error}`);
    return result.order_id;
  }

  async function fromQuote(f: QuoteFixture): Promise<string> {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(
        f.tenantId,
        conversation,
        pickupDraft([{ dish: f.pizza }]),
        TUESDAY_NOON_BERLIN,
      ),
    );
    const created = createdFromQuote(
      await orderFromQuote(
        f.tenantId,
        quote.quote_id,
        conversation,
        minutesAfter(TUESDAY_NOON_BERLIN, 1),
      ),
    );
    return created.order_id;
  }

  it('an order by hand in the marked restaurant is a test, one in the other is not', async () => {
    const inMarked = await byHand(marked);
    const inUnmarked = await byHand(unmarked);

    expect(await isTestOf(marked.tenantId, inMarked)).toBe(true);
    expect(await isTestOf(unmarked.tenantId, inUnmarked)).toBe(false);
  });

  it('an order from a quote in the marked restaurant is a test, one in the other is not', async () => {
    const inMarked = await fromQuote(marked);
    const inUnmarked = await fromQuote(unmarked);

    expect(await isTestOf(marked.tenantId, inMarked)).toBe(true);
    expect(await isTestOf(unmarked.tenantId, inUnmarked)).toBe(false);
  });

  it('neither restaurant sees the order of the other', async () => {
    const inMarked = await byHand(marked);
    expect(await isTestOf(unmarked.tenantId, inMarked)).toBeUndefined();
  });
});
