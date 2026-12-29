import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCall,
  type CheckCallContext,
  type CheckCallDeps,
} from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedIngredient,
  seedMenuTree,
  seedOption,
  seedOptionVariantPrice,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import { OrderCheckAnswerSchema, type OrderCheckAnswer } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Ein Anruf mit Extra und „ohne“ bis zur Bestellung: `check_menu_item` ordnet beides per Namen zu, `quote_order` nimmt
// die IDs, die Zusammenfassung nennt „extra …“ und „ohne …“, und nach dem Ja friert die Bestellung Aufpreis und
// Ausgleich ein. Eine Wiederholung derselben Nummer legt keine zweite Bestellung an. Aendert sich ein Aufpreis nach dem
// Vorlesen, legt der Server ein neues Angebot an, dessen Zusammenfassung Extras und „ohne“ wieder nennt. Echte
// Datenbank, Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const PHONE = '+49 30 23125 491';
const NAME = 'Testkund';

const PIZZA_CENTS = 900;
const CHEESE_CENTS = 150;
const ONION_CREDIT = 50;

let migrator: DbClient;
let tenantId: string;
let categoryId: string;

interface Dish extends OrderableItem {
  readonly cheese: string;
  readonly onions: string;
}

function ctxOf(callId: string): CheckCallContext {
  return { callId, now: NOW, callerPhone: PHONE };
}

function deps(): CheckCallDeps {
  let clock = 0;
  return {
    checks: tenantCheckPort(tenantId),
    report: () => undefined,
    elapsedMs: () => (clock += 1),
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats: createCallRepeats().of('tenant', 'call'),
  };
}

async function answerOf(call: CheckCall, callId: string): Promise<OrderCheckAnswer> {
  const answer = await handleFunctionCall(call, ctxOf(callId), deps());
  if ('unavailable' in answer) throw new Error('expected an answer');
  expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
  return answer;
}

async function newDish(name: string): Promise<Dish> {
  const dish = await seedOrderableItem(migrator, tenantId, categoryId, {
    name,
    priceCents: PIZZA_CENTS,
  });
  const cheese = await seedOption(migrator, tenantId, dish.itemId, { name: 'Käse (erfunden)' });
  await seedOptionVariantPrice(migrator, tenantId, {
    itemId: dish.itemId,
    optionId: cheese,
    variantId: dish.variantId,
    surchargeCents: CHEESE_CENTS,
  });
  const onions = await seedIngredient(migrator, tenantId, dish.itemId, {
    name: 'Zwiebeln (erfunden)',
    creditCents: ONION_CREDIT,
  });
  return { ...dish, cheese, onions };
}

// Die Pruefung des Gerichts, wie die KI sie aufruft, und daraus die Argumente des Angebots.
async function quoteArgsOf(dish: Dish, callId: string, query: string): Promise<unknown> {
  const checked = await answerOf(
    {
      name: 'check_menu_item',
      args: { query, extras: ['extra Käse'], without: ['ohne Zwiebeln'], order_type: 'pickup' },
    },
    callId,
  );
  if (!checked.ok || checked.tool !== 'check_menu_item' || checked.result.outcome !== 'found') {
    throw new Error('Gericht nicht gefunden');
  }
  const found = checked.result;
  expect(found).toMatchObject({
    option_ids: [dish.cheese],
    removed_ingredient_ids: [dish.onions],
    price_cents: PIZZA_CENTS + CHEESE_CENTS - ONION_CREDIT,
  });
  return {
    order_type: 'pickup',
    items: [
      {
        item_id: found.item_id,
        variant_id: found.variant_id,
        quantity: 2,
        option_ids: found.option_ids,
        removed_ingredient_ids: found.removed_ingredient_ids,
      },
    ],
    contact_name: NAME,
  };
}

function summaryOf(answer: OrderCheckAnswer): string {
  const summary: unknown = Reflect.get(answer, 'summary');
  if (typeof summary !== 'string') throw new Error('Antwort ohne Zusammenfassung');
  return summary;
}

interface FrozenLine {
  readonly options_snapshot: unknown;
  readonly removals_snapshot: unknown;
  readonly unit_price_cents: number;
  readonly quantity: number;
}

async function linesOfCall(callId: string): Promise<readonly FrozenLine[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<FrozenLine>(
      `select i.options_snapshot, i.removals_snapshot, i.unit_price_cents::int as unit_price_cents,
              i.quantity::int as quantity
         from voice_calls c
         join order_items i on i.order_id = c.order_id
        where c.provider_call_id = $1 and c.tenant_id = $2 and i.tenant_id = $2`,
      [callId, tenantId],
    );
    return res.rows;
  });
}

async function ordersOfCall(callId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(distinct o.id)::int as n
         from orders o join voice_calls c on c.order_id = o.id
        where c.provider_call_id = $1 and c.tenant_id = $2 and o.tenant_id = $2`,
      [callId, tenantId],
    );
    return res.rows[0]?.n ?? -1;
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Extras (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  categoryId = (await seedMenuTree(migrator, tenantId)).categoryId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('a call with an extra and a removed ingredient', () => {
  it('reads both in the summary and freezes surcharge and credit in the order after the yes', async () => {
    const dish = await newDish('Pizza Extraanruf (erfunden)');
    const callId = fakeProviderId('call_extras_order');
    const quoted = await answerOf(
      { name: 'quote_order', args: await quoteArgsOf(dish, callId, 'Pizza Extraanruf') },
      callId,
    );
    expect(quoted).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: {
        outcome: 'ok',
        total_cents: 2 * (PIZZA_CENTS + CHEESE_CENTS - ONION_CREDIT),
        lines: [{ option_names: ['Käse (erfunden)'], removed_names: ['Zwiebeln (erfunden)'] }],
      },
    });
    const summary = summaryOf(quoted);
    expect(summary).toContain('extra Käse (erfunden)');
    expect(summary).toContain('ohne Zwiebeln (erfunden)');
    if (!quoted.ok || quoted.tool !== 'quote_order' || quoted.result.outcome !== 'ok') return;

    const quoteId = quoted.result.quote_id;
    const ordered = await answerOf({ name: 'create_order', args: { quote_id: quoteId } }, callId);
    expect(ordered).toMatchObject({ ok: true, result: { outcome: 'ordered' } });
    expect(await linesOfCall(callId)).toEqual([
      {
        options_snapshot: [{ name: 'Käse (erfunden)', surcharge_cents: CHEESE_CENTS }],
        removals_snapshot: [{ name: 'Zwiebeln (erfunden)', credit_cents: ONION_CREDIT }],
        unit_price_cents: PIZZA_CENTS,
        quantity: 2,
      },
    ]);

    // Dieselbe Nummer noch einmal: dieselbe Antwort, keine zweite Bestellung.
    const again = await answerOf({ name: 'create_order', args: { quote_id: quoteId } }, callId);
    expect(again).toEqual(ordered);
    expect(await ordersOfCall(callId)).toBe(1);
  });

  it('a surcharge changed after the summary gives a new quote that names extra and removal again', async () => {
    const dish = await newDish('Pizza Aufpreiswechsel (erfunden)');
    const callId = fakeProviderId('call_extras_requote');
    const quoted = await answerOf(
      { name: 'quote_order', args: await quoteArgsOf(dish, callId, 'Pizza Aufpreiswechsel') },
      callId,
    );
    if (!quoted.ok || quoted.tool !== 'quote_order' || quoted.result.outcome !== 'ok') {
      throw new Error('kein Angebot');
    }
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `update menu_option_variant_prices set surcharge_cents = $1 where option_id = $2`,
        [CHEESE_CENTS + 100, dish.cheese],
      );
    });

    const changed = await answerOf(
      { name: 'create_order', args: { quote_id: quoted.result.quote_id } },
      callId,
    );
    expect(changed).toMatchObject({
      ok: true,
      tool: 'create_order',
      result: {
        outcome: 'total_changed',
        next_step: 'requote',
        total_cents: 2 * (PIZZA_CENTS + CHEESE_CENTS + 100 - ONION_CREDIT),
      },
    });
    const summary = summaryOf(changed);
    expect(summary).toContain('extra Käse (erfunden)');
    expect(summary).toContain('ohne Zwiebeln (erfunden)');
    expect(await ordersOfCall(callId)).toBe(0);
  });
});
