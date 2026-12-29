import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCall,
  type CheckCallDeps,
} from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import { OrderCheckAnswerSchema, type OrderCheckAnswer } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Ein Anruf mit einem Kombi-Angebot bis zur Bestellung (ADR 0065, Nachtrag zur Akteur-Art `voice`): Der Gast nennt das
// Angebot, oder der Server weist einmal darauf hin. Die KI schickt nur die Kennung bzw. das Ja; Zuordnung, Preis und
// Ersparnis kommen vom Server. Echte Datenbank, Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const PHONE = '+49 30 23125 492';
const PIZZA_CENTS = 1000;
const COLA_CENTS = 300;
const DUO_CENTS = 1100;
const SAVING_CENTS = PIZZA_CENTS + COLA_CENTS - DUO_CENTS;
const DUO = 'Abendrunde (erfunden)';

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const euro = (cents: number): string => EURO.format(cents / 100);

interface Shop {
  readonly tenantId: string;
  readonly pizza: OrderableItem;
  readonly cola: OrderableItem;
  readonly duo: string;
}

let migrator: DbClient;
let a: Shop;
let b: Shop;

async function seedShop(name: string): Promise<Shop> {
  const tenantId = (await seedTenant(migrator, { name })).id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  const { categoryId } = await seedMenuTree(migrator, tenantId);
  const pizza = await seedOrderableItem(migrator, tenantId, categoryId, {
    name: 'Pizza Kombianruf (erfunden)',
    priceCents: PIZZA_CENTS,
  });
  const cola = await seedOrderableItem(migrator, tenantId, categoryId, {
    name: 'Limo Kombianruf (erfunden)',
    priceCents: COLA_CENTS,
  });
  const duo = await seedComboOffer(migrator, tenantId, { name: DUO, priceCents: DUO_CENTS });
  for (const [sortOrder, item] of [pizza, cola].entries()) {
    const componentId = await seedComboComponent(migrator, tenantId, { offerId: duo, sortOrder });
    await seedComboComponentItem(migrator, tenantId, { componentId, itemId: item.itemId });
  }
  return { tenantId, pizza, cola, duo };
}

function deps(tenantId: string, change: Partial<CheckCallDeps> = {}): CheckCallDeps {
  let clock = 0;
  return {
    checks: tenantCheckPort(tenantId),
    report: () => undefined,
    elapsedMs: () => (clock += 1),
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats: createCallRepeats().of('tenant', 'call'),
    ...change,
  };
}

async function answerOf(
  call: CheckCall,
  callId: string,
  shop: Shop = a,
  change: Partial<CheckCallDeps> = {},
): Promise<OrderCheckAnswer> {
  const ctx = { callId, now: NOW, callerPhone: PHONE };
  let failure: unknown;
  const report: CheckCallDeps['report'] = (_, error) => (failure = error);
  const answer = await handleFunctionCall(call, ctx, deps(shop.tenantId, { report, ...change }));
  if ('unavailable' in answer) {
    throw new Error(`expected an answer, got ${answer.unavailable}`, { cause: failure });
  }
  expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
  return answer;
}

const position = (item: OrderableItem, quantity = 1) => ({
  item_id: item.itemId,
  variant_id: item.variantId,
  quantity,
});
const quoteCall = (shop: Shop, extra: Readonly<Record<string, unknown>> = {}): CheckCall => ({
  name: 'quote_order',
  args: {
    order_type: 'pickup',
    items: [position(shop.pizza), position(shop.cola)],
    contact_name: 'Testkund',
    // Wie die Vorlage: ohne Hinweis leer.
    combo_answer: '',
    ...extra,
  },
});

function savedOf(answer: OrderCheckAnswer) {
  if (!answer.ok || answer.tool !== 'quote_order' || answer.result.outcome !== 'ok') {
    throw new Error(`kein Angebot: ${JSON.stringify(answer)}`);
  }
  const summary: unknown = Reflect.get(answer, 'summary');
  if (typeof summary !== 'string') throw new Error('Antwort ohne Zusammenfassung');
  return { ...answer.result, summary };
}

interface OrderRow {
  readonly total_cents: number;
  readonly actor: string;
  readonly combos: number;
}

async function ordersOfCall(shop: Shop, callId: string): Promise<readonly OrderRow[]> {
  return runAsTenant(migrator, shop.tenantId, async () => {
    const res = await migrator.query<OrderRow>(
      `select o.total_cents::int as total_cents,
              (select e.actor from order_events e
                where e.order_id = o.id and e.tenant_id = $2 order by e.seq limit 1) as actor,
              (select count(*)::int from order_combo_groups k
                where k.order_id = o.id and k.tenant_id = $2) as combos
         from orders o join voice_calls c on c.order_id = o.id and c.tenant_id = $2
        where c.provider_call_id = $1 and o.tenant_id = $2`,
      [callId, shop.tenantId],
    );
    return res.rows;
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = await seedShop('Test-Pizzeria Kombianruf A (erfunden)');
  b = await seedShop('Test-Pizzeria Kombianruf B (erfunden)');
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('a call with a combo', () => {
  it('the guest names it: the summary says it, the total is the one of the server, and a repeat orders nothing twice', async () => {
    const callId = fakeProviderId('call_combo_named');
    const checked = await answerOf(
      { name: 'check_menu_item', args: { query: 'das Angebot Abendrunde', order_type: 'pickup' } },
      callId,
    );
    expect(checked).toMatchObject({
      ok: true,
      say: '',
      result: { outcome: 'combo_found', offer_id: a.duo },
    });

    const saved = savedOf(await answerOf(quoteCall(a, { combos: [{ offer_id: a.duo }] }), callId));
    expect(saved.total_cents).toBe(DUO_CENTS);
    expect(saved.combos).toEqual([{ name: DUO, item_indexes: [0, 1] }]);
    expect(saved.summary).toContain(
      `Angebot ${DUO} mit 1 Pizza Kombianruf (erfunden) klein und 1 Limo Kombianruf (erfunden) klein`,
    );
    expect(saved.summary).toContain(euro(DUO_CENTS));

    for (const _attempt of ['first', 'repeated']) {
      const ordered = await answerOf(
        { name: 'create_order', args: { quote_id: saved.quote_id } },
        callId,
      );
      expect(ordered).toMatchObject({ ok: true, result: { outcome: 'ordered' } });
    }
    expect(await ordersOfCall(a, callId)).toEqual([
      { total_cents: DUO_CENTS, actor: 'voice', combos: 1 },
    ]);
  });

  it('the server hints once, with the real saving, and a yes orders the combo', async () => {
    const callId = fakeProviderId('call_combo_hint');
    const hint = await answerOf(quoteCall(a), callId);
    expect(hint).toEqual({
      ok: true,
      tool: 'quote_order',
      result: {
        outcome: 'combo_hint',
        next_step: 'offer_combo',
        name: DUO,
        saving_cents: SAVING_CENTS,
      },
      say: `Als Angebot ${DUO} kostet das zusammen ${euro(SAVING_CENTS)} weniger.`,
    });
    // Aus dem Hinweis allein entsteht nichts.
    expect(await ordersOfCall(a, callId)).toEqual([]);

    const saved = savedOf(await answerOf(quoteCall(a, { combo_answer: 'ja' }), callId));
    expect(saved.total_cents).toBe(DUO_CENTS);
    expect(saved.summary).toContain(`Angebot ${DUO}`);
    await answerOf({ name: 'create_order', args: { quote_id: saved.quote_id } }, callId);
    expect(await ordersOfCall(a, callId)).toEqual([
      { total_cents: DUO_CENTS, actor: 'voice', combos: 1 },
    ]);
  });

  it('a no keeps the menu prices, and the server does not ask again', async () => {
    const callId = fakeProviderId('call_combo_no');
    await answerOf(quoteCall(a), callId);
    const answers = [{ combo_answer: 'nein' }, { combo_answer: 'nein' }, {}];
    for (const answer of answers) {
      const saved = savedOf(await answerOf(quoteCall(a, answer), callId));
      expect(saved.total_cents).toBe(PIZZA_CENTS + COLA_CENTS);
      expect(saved.summary).not.toContain('Angebot');
    }
  });

  it('a hint for two combos: a yes takes both, even when the AI also sends the combo once', async () => {
    const callId = fakeProviderId('call_combo_twice');
    const items = [position(a.pizza, 2), position(a.cola, 2)];
    expect(await answerOf(quoteCall(a, { items }), callId)).toMatchObject({
      result: { outcome: 'combo_hint', saving_cents: 2 * SAVING_CENTS },
    });
    const saved = savedOf(
      await answerOf(
        quoteCall(a, { items, combo_answer: 'ja', combos: [{ offer_id: a.duo }] }),
        callId,
      ),
    );
    expect(saved.total_cents).toBe(2 * DUO_CENTS);
    expect(saved.summary).toContain(`2 mal Angebot ${DUO}`);
  });

  describe('when the owner changes the combo between the summary and the yes', () => {
    async function changedAfterQuote(
      change: string,
    ): Promise<{ answer: OrderCheckAnswer; shop: Shop; callId: string }> {
      const shop = await seedShop('Test-Pizzeria Kombiwechsel (erfunden)');
      const callId = fakeProviderId('call_combo_changed');
      const saved = savedOf(
        await answerOf(quoteCall(shop, { combos: [{ offer_id: shop.duo }] }), callId, shop),
      );
      await runAsTenant(migrator, shop.tenantId, async () => {
        await migrator.query(`update offers set ${change} where id = $1`, [shop.duo]);
      });
      const answer = await answerOf(
        { name: 'create_order', args: { quote_id: saved.quote_id } },
        callId,
        shop,
      );
      return { answer, shop, callId };
    }

    it('a higher price gives a new summary that still names the combo, and no order', async () => {
      const { answer, shop, callId } = await changedAfterQuote('price_cents = price_cents + 100');
      expect(answer).toMatchObject({
        ok: true,
        result: {
          outcome: 'total_changed',
          next_step: 'requote',
          total_cents: DUO_CENTS + 100,
        },
      });
      const summary: unknown = Reflect.get(answer, 'summary');
      expect(summary).toContain(`Angebot ${DUO}`);
      expect(summary).toContain(euro(DUO_CENTS + 100));
      expect(await ordersOfCall(shop, callId)).toEqual([]);
    });

    it.each([
      ['switched off', 'active = false'],
      ['no longer cheaper', 'price_cents = 5000'],
    ])('a combo %s orders nothing', async (_name, change) => {
      const { answer, shop, callId } = await changedAfterQuote(change);
      expect(answer).toMatchObject({ ok: true, result: { outcome: 'order_rejected' } });
      expect(await ordersOfCall(shop, callId)).toEqual([]);
    });
  });

  it('a hint the AI could not say is not counted as said', async () => {
    const callId = fakeProviderId('call_combo_unsealed');
    const failed = await answerOf(quoteCall(a), callId, a, { checkAnswer: () => undefined });
    expect(failed).toMatchObject({ ok: false, error: 'check_failed' });
    expect(await answerOf(quoteCall(a), callId)).toMatchObject({
      result: { outcome: 'combo_hint' },
    });
  });

  it('takes no price and no saving from the AI', async () => {
    const callId = fakeProviderId('call_combo_price');
    const answer = await answerOf(
      quoteCall(a, { combos: [{ offer_id: a.duo, combo_price_cents: 1 }] }),
      callId,
    );
    expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
  });

  it('refuses an unknown combo and one of another restaurant alike', async () => {
    for (const offerId of [b.duo, randomUUID()]) {
      const callId = fakeProviderId('call_combo_foreign');
      const answer = await answerOf(quoteCall(a, { combos: [{ offer_id: offerId }] }), callId);
      expect(answer).toMatchObject({
        ok: true,
        result: { outcome: 'combo_unavailable', next_step: 'offer_alternative', combo_index: 0 },
        say: 'Das Angebot gilt gerade leider nicht. Möchten Sie die Gerichte zum normalen Preis?',
      });
      expect(JSON.stringify(answer)).not.toContain(DUO);
    }
  });

  it('asks for what is missing, and gives no quote to order', async () => {
    const callId = fakeProviderId('call_combo_missing');
    const answer = await answerOf(
      quoteCall(a, { items: [position(a.pizza)], combos: [{ offer_id: a.duo }] }),
      callId,
    );
    expect(answer).toMatchObject({
      ok: true,
      result: { outcome: 'combo_incomplete', next_step: 'ask_choice' },
    });
    expect(answer).not.toHaveProperty('summary');
  });
});
