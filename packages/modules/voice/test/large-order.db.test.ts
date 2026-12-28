import { setLargeOrderSettings, updateMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCall,
} from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import {
  OrderCheckAnswerSchema,
  type LargeOrderSettings,
  type OrderCheckAnswer,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Eine grosse Bestellung am Telefon (FA-01 9b): Fuer sofort uebergibt die KI an einen Menschen und legt nichts an, als
// Vorbestellung mit einem Tag Vorlauf nimmt sie sie selbst auf. Echte Datenbank, Laufzeitrolle, erfundene Daten.

// Dienstag, 11:00 Uhr in Berlin.
const NOW = new Date('2026-12-01T10:00:00.000Z');
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000541';
const HANDED_OVER = {
  ok: true,
  result: { outcome: 'large_order', next_step: 'hand_to_human' },
  next_step: 'hand_to_human',
  say: 'Eine so große Bestellung nimmt das Restaurant lieber selbst auf. Ich verbinde Sie mit dem Restaurant.',
};

interface Shop {
  readonly tenantId: string;
  readonly item: OrderableItem;
}

let migrator: DbClient;

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

async function seedShop(name: string): Promise<Shop> {
  const tenantId = (await seedTenant(migrator, { name: `Test-Pizzeria ${name} (erfunden)` })).id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  const { categoryId } = await seedMenuTree(migrator, tenantId);
  const item = await seedOrderableItem(migrator, tenantId, categoryId, {
    name: 'Pizza Gross (erfunden)',
    priceCents: 990,
  });
  return { tenantId, item };
}

function conversation(shop: Shop) {
  const callId = fakeProviderId('call_large');
  const reports: OrderCheckReport[] = [];
  const repeats = createCallRepeats().of(shop.tenantId, callId);
  const call = async (
    name: CheckCall['name'],
    args: unknown,
    now: Date = NOW,
  ): Promise<OrderCheckAnswer> => {
    let clock = 0;
    const answer = await handleFunctionCall(
      { name, args },
      { callId, now, callerPhone: '+49 30 23125 492' },
      {
        checks: tenantCheckPort(shop.tenantId),
        report: (entry) => reports.push(entry),
        elapsedMs: () => (clock += 1),
        startedMs: 0,
        checkAnswer: checkAnswerBySchema,
        expired: () => false,
        repeats,
      },
    );
    if ('unavailable' in answer) throw new Error('expected an answer');
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
    return answer;
  };
  const quote = (quantity: number, said: Record<string, unknown> = {}) =>
    call('quote_order', {
      order_type: 'pickup',
      items: [{ item_id: shop.item.itemId, variant_id: shop.item.variantId, quantity }],
      contact_name: 'Testkund',
      ...said,
    });
  return { call, quote, reports, callId };
}

function quoteIdOf(answer: OrderCheckAnswer): string {
  if (!answer.ok || answer.tool !== 'quote_order' || answer.result.outcome !== 'ok') {
    throw new Error(`expected a quote, got ${JSON.stringify(answer)}`);
  }
  return answer.result.quote_id;
}

async function countOf(shop: Shop, table: 'orders' | 'order_quotes'): Promise<number> {
  return runAsTenant(migrator, shop.tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      table === 'orders'
        ? 'select count(*)::int as n from orders'
        : 'select count(*)::int as n from order_quotes where superseded_at is null',
    );
    return res.rows[0]?.n ?? -1;
  });
}

async function bounds(shop: Shop, values: LargeOrderSettings): Promise<void> {
  const set = await withTenant(shop.tenantId, (tx) =>
    setLargeOrderSettings(tx, { ...values, role: 'owner', actor: OWNER }),
  );
  expect(set).toEqual({ ok: true, changed: true });
}

describe('a large order on the phone', () => {
  it('goes to a human right away, without a quote and with one report', async () => {
    const shop = await seedShop('Gross sofort');
    const { quote, reports, callId } = conversation(shop);
    const answer = await quote(31);
    expect(answer).toMatchObject(HANDED_OVER);
    expect(answer).not.toHaveProperty('summary');
    expect(await countOf(shop, 'order_quotes')).toBe(0);
    expect(reports).toEqual([
      { tool: 'quote_order', outcome: 'large_order', ms: expect.any(Number), call_id: callId },
    ]);
    // Weniger geht wieder: Der Gast hat seine Bestellung geaendert.
    expect(await quote(30)).toMatchObject({ result: { outcome: 'ok' } });
  });

  it('is taken as a pre-order a day ahead, up to the intake to acknowledge', async () => {
    const shop = await seedShop('Gross mit Vorlauf');
    const { call, quote } = conversation(shop);
    expect(await quote(40, { requested_day: 'today', requested_time: '19:00' })).toMatchObject(
      HANDED_OVER,
    );
    const quote_id = quoteIdOf(
      await quote(40, { requested_day: 'tomorrow', requested_time: '19:00' }),
    );
    expect(await call('create_order', { quote_id })).toMatchObject({
      result: { outcome: 'ordered', requested_time: { date: '2026-12-02', time: '19:00' } },
    });
    const orders = await runAsTenant(
      migrator,
      shop.tenantId,
      async () => (await migrator.query('select is_preorder, acknowledged from orders')).rows,
    );
    expect(orders).toEqual([{ is_preorder: true, acknowledged: false }]);
  });

  it('is not placed at the yes when the owner has lowered the threshold', async () => {
    const shop = await seedShop('Gross gesenkt');
    const { call, quote } = conversation(shop);
    const quote_id = quoteIdOf(await quote(5));
    await bounds(shop, { threshold_items: 4, lead_hours: 24 });
    expect(await call('create_order', { quote_id })).toMatchObject(HANDED_OVER);
    expect(await countOf(shop, 'orders')).toBe(0);
  });

  it('is not quoted anew after a price change when the lead time is over', async () => {
    const shop = await seedShop('Gross neuer Preis');
    const { call, quote } = conversation(shop);
    const quote_id = quoteIdOf(
      await quote(31, { requested_day: 'tomorrow', requested_time: '11:00' }),
    );
    const changed = await withTenant(shop.tenantId, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: shop.item.itemId,
          variant_prices: [{ variant_id: shop.item.variantId, price_cents: 1090 }],
        },
        { now: () => NOW },
      ),
    );
    expect(changed).toEqual({ ok: true, changed: true });
    const later = new Date(NOW.getTime() + 60_000);
    expect(await call('create_order', { quote_id }, later)).toMatchObject(HANDED_OVER);
    expect(await countOf(shop, 'orders')).toBe(0);
  });
});
