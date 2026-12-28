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
  seedDailyPriceOffer,
  seedIntakeTablet,
  seedMenuTree,
  seedOfferItem,
  seedOpeningHours,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { OrderCheckAnswer } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Eine Vorbestellung am Telefon, vom gesprochenen Tag bis zur Bestellung: Der Server rechnet das Datum in der Zeitzone
// des Restaurants, fragt nach, was fehlt oder nicht geht, und legt nach dem Ja eine Vorbestellung an, die die Annahme
// noch quittieren muss. Solange geschlossen ist, nimmt sie wie bisher nichts an, auch nicht fuer spaeter. Echte
// Datenbank, Laufzeitrolle, zwei Restaurants mit verschiedenen Zeiten, erfundene Daten.

// Dienstag, 11:00 Uhr in Berlin; beide Restaurants sind offen. Um 8:00 Uhr ist noch keines offen.
const NOW = new Date('2026-12-01T10:00:00.000Z');
const BEFORE_OPENING = new Date('2026-12-01T07:00:00.000Z');
const TUESDAY = 2;
const FRIDAY = 5;

interface Shop {
  readonly tenantId: string;
  readonly item: OrderableItem;
}

let migrator: DbClient;
let a: Shop;
let b: Shop;

async function seedShop(name: string, hours: Parameters<typeof seedOpeningHours>[2][]) {
  const tenantId = (await seedTenant(migrator, { name })).id;
  for (const window of hours) await seedOpeningHours(migrator, tenantId, window);
  await seedIntakeTablet(migrator, tenantId);
  const { categoryId } = await seedMenuTree(migrator, tenantId);
  const item = await seedOrderableItem(migrator, tenantId, categoryId, {
    name: 'Pizza Wunschzeit (erfunden)',
    priceCents: 990,
  });
  return { tenantId, item };
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = await seedShop('Test-Pizzeria Wunschzeit A (erfunden)', [
    { weekday: TUESDAY, openTime: '10:00', closeTime: '22:00' },
    { weekday: FRIDAY, openTime: '17:00', closeTime: '22:00' },
  ]);
  b = await seedShop('Test-Pizzeria Wunschzeit B (erfunden)', [
    { weekday: TUESDAY, openTime: '10:00', closeTime: '14:00' },
  ]);
});

afterAll(async () => {
  await closeQuietly(migrator);
});

function conversation(shop: Shop, now = NOW) {
  const callId = fakeProviderId('call_requested');
  const repeats = createCallRepeats().of(shop.tenantId, callId);
  const call = async (name: CheckCall['name'], args: unknown): Promise<OrderCheckAnswer> => {
    let clock = 0;
    const answer = await handleFunctionCall(
      { name, args },
      { callId, now, callerPhone: '+49 30 23125 491' },
      {
        checks: tenantCheckPort(shop.tenantId),
        report: () => undefined,
        elapsedMs: () => (clock += 1),
        startedMs: 0,
        checkAnswer: checkAnswerBySchema,
        expired: () => false,
        repeats,
      },
    );
    if ('unavailable' in answer) throw new Error('expected an answer');
    return answer;
  };
  const quote = (extra: Record<string, unknown>) =>
    call('quote_order', {
      order_type: 'pickup',
      items: [{ item_id: shop.item.itemId, variant_id: shop.item.variantId, quantity: 1 }],
      contact_name: 'Testkund',
      ...extra,
    });
  return { call, quote };
}

function quoteIdOf(answer: OrderCheckAnswer): string {
  if (!answer.ok || answer.tool !== 'quote_order' || answer.result.outcome !== 'ok') {
    throw new Error(`expected a quote, got ${JSON.stringify(answer)}`);
  }
  return answer.result.quote_id;
}

async function rowsOf<T extends Record<string, unknown>>(shop: Shop, text: string) {
  return runAsTenant(migrator, shop.tenantId, async () => (await migrator.query<T>(text)).rows);
}

const quotesOf = (shop: Shop) =>
  rowsOf<{ valid: boolean }>(
    shop,
    'select superseded_at is null as valid from order_quotes order by created_at, id',
  );

describe('a pre-order on the phone', () => {
  it('goes from the spoken day to an order the intake still has to acknowledge', async () => {
    const { call, quote } = conversation(a);
    const quoted = await quote({ requested_day: 'freitag', requested_time: '19 Uhr' });
    expect(quoted).toMatchObject({ result: { outcome: 'ok', promised_minutes: null } });
    expect('summary' in quoted ? quoted.summary : '').toContain(
      'als Vorbestellung zur Abholung am Freitag, dem vierten Dezember, um 19:00 Uhr',
    );

    const quote_id = quoteIdOf(quoted);
    const ordered = {
      ok: true,
      result: {
        outcome: 'ordered',
        quoted_minutes: null,
        requested_time: { date: '2026-12-04', time: '19:00' },
      },
      say: 'Vielen Dank, Ihre Bestellung ist aufgenommen. Sie ist am Freitag, dem vierten Dezember, um 19:00 Uhr abholbereit.',
    };
    expect(await call('create_order', { quote_id })).toMatchObject(ordered);
    // Die Wiederholung findet dieselbe Bestellung und sagt dasselbe.
    expect(await call('create_order', { quote_id })).toMatchObject(ordered);

    const orders = await rowsOf<Record<string, unknown>>(
      a,
      'select is_preorder, requested_time, quoted_minutes, acknowledged, channel from orders',
    );
    expect(orders).toEqual([
      {
        is_preorder: true,
        requested_time: new Date('2026-12-04T18:00:00.000Z'),
        quoted_minutes: null,
        acknowledged: false,
        channel: 'voice',
      },
    ]);
  });

  it('is not taken while the restaurant is closed, whatever time the guest names', async () => {
    const { quote } = conversation(a, BEFORE_OPENING);
    const closed = await quote({});
    expect(closed).toMatchObject({
      result: {
        outcome: 'closed',
        next_step: 'inform_closed',
        reopens_at: '2026-12-01T09:00:00.000Z',
      },
    });
    for (const said of [
      { requested_day: 'today', requested_time: '19:00' },
      { requested_day: 'freitag', requested_time: '19:00' },
      { requested_day: 'freitag' },
      { requested_day: 'later' },
    ]) {
      expect(await quote(said), JSON.stringify(said)).toEqual(closed);
    }
  });

  it('asks back without a new quote, and the earlier one is no longer valid', async () => {
    const { quote } = conversation(b);
    quoteIdOf(await quote({}));
    for (const [said, outcome] of [
      [{ requested_time: '13:00' }, 'day_missing'],
      [{ requested_day: 'none', requested_time: '13:00' }, 'day_missing'],
      [{ requested_day: 'today' }, 'time_missing'],
      [{ requested_day: 'today', requested_time: '10:30' }, 'time_past'],
      [{ requested_day: 'today', requested_time: '11:05' }, 'time_too_soon'],
      [{ requested_day: 'today', requested_time: '15:00' }, 'closed_at_time'],
      [{ requested_day: 'freitag', requested_time: '19:00' }, 'rest_day'],
    ] as const) {
      expect(await quote(said), JSON.stringify(said)).toMatchObject({
        ok: true,
        result: { outcome, next_step: 'ask_time' },
      });
    }
    expect(await quote({ requested_day: 'later' })).toMatchObject({
      result: { outcome: 'preorder_too_far' },
      next_step: 'hand_to_human',
    });
    expect(await quotesOf(b)).toEqual([{ valid: false }]);
  });

  it('reads „none“ without a time as soon as possible', async () => {
    const { quote } = conversation(b);
    expect(await quote({ requested_day: 'none', requested_time: '' })).toMatchObject({
      result: { outcome: 'ok', promised_minutes: 20 },
    });
  });

  it('costs what the menu costs on the requested day, in the summary and in the order', async () => {
    const offerId = await seedDailyPriceOffer(migrator, a.tenantId, {
      name: 'Freitagspizza (erfunden)',
      priceCents: 700,
      weekdays: [FRIDAY],
    });
    await seedOfferItem(migrator, a.tenantId, { offerId, itemId: a.item.itemId });
    const { quote } = conversation(a);
    expect(await quote({ requested_day: 'today', requested_time: '19:00' })).toMatchObject({
      result: { outcome: 'ok', total_cents: 990 },
    });
    const { call, quote: askFriday } = conversation(a);
    const friday = await askFriday({ requested_day: 'freitag', requested_time: '19:00' });
    expect(friday).toMatchObject({ result: { outcome: 'ok', total_cents: 700 } });
    expect(await call('create_order', { quote_id: quoteIdOf(friday) })).toMatchObject({
      result: { outcome: 'ordered' },
    });
  });

  it('names the dish that is refused, not the time', async () => {
    const { quote } = conversation(a);
    const items = [{ item_id: b.item.itemId, variant_id: b.item.variantId, quantity: 1 }];
    expect(await quote({ items, requested_day: 'freitag', requested_time: '19:00' })).toMatchObject(
      { result: { outcome: 'item_rejected', error: 'not_found', item_index: 0 } },
    );
  });
});
