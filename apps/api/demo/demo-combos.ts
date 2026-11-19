import {
  amendOrder,
  createComboOffer,
  createOffer,
  createOrder,
  previewOrder,
  readOrderDetail,
  readOwnerLog,
  readTenantProfile,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { renderReceipt } from '@fluvo/module-printing';
import {
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedIngredient,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';
import {
  OrderCombosPayloadSchema,
  OrderDetailSchema,
  type AmendOrderItem,
  type AmendOrderResult,
  type ComboChoice,
  type CreateComboOfferInput,
  type CreateOrderItem,
  type CreateOrderResult,
  type OrderDetail,
  type OrderPreviewResponse,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Abschnitte „Kombi“ der Vorfuehrung (ADR 0065 Punkte 6 und 7, Nachtrag 2026-11-19): Der Inhaber legt eine Kombi ueber
// den Befehl des Kerns an, die Vorschau schlaegt sie vor, die Annahme waehlt sie ausdruecklich (nur Angebot und
// Positionen, nie ein Betrag), der Server verteilt den Kombipreis und friert die Gruppe ein. Aendern geht nur als
// Ganzes, Aufloesen rechnet frisch. Detail, Ereignis und Bon lesen die eingefrorene Gruppe. Die Karte kommt aus den
// Seed-Helfern; bestellt und gelesen wird als Laufzeitrolle ueber `withTenant`. Feste Uhr, erfundene Gerichte und
// Preise, in der Ausgabe nur gekuerzte IDs.

// November in Europe/Berlin ist UTC+1. 2026-11-15 ist ein Sonntag, 2026-11-16 ein Montag.
const SUNDAY_NOON = new Date('2026-11-15T11:00:00.000Z');
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const SUNDAY_EVENING = new Date('2026-11-15T17:00:00.000Z');
const COMBO_SETUP_AT = new Date('2026-11-14T09:00:00.000Z');
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const MONDAY = 1;

// Erfundene Preise in Cent.
const SUN_32 = 1250;
const FOREST_32 = 1300;
const SALAD = 750;
const COLA = 350;
const LIST_SUM = SUN_32 + FOREST_32 + SALAD + COLA;
const COMBO_PRICE = 2800;
const PIZZA_DAY = 900;
const EXTRA_CHEESE = 150;
const NO_MUSHROOMS = 100;
const NO_ONIONS = 50;
const COMBO_NAME = 'Familienabend (erfunden)';
const PIZZA_DAY_NAME = 'Waldpilz-Montag (erfunden)';
// Belaege der Pizzen in 32 cm; der teuerste der fuenf kostet bei vier inklusiven den Kartenaufpreis.
const TOPPINGS = [
  ['Schinken', 150],
  ['Paprika', 120],
  ['Pilze', 100],
  ['Oliven', 90],
  ['Zwiebeln', 80],
] as const;

// Erfundene Person der Annahme und erfundener Inhaber; nur die Kennungen.
const STAFF = 'user:0a11ce00-0000-4000-8000-00000000c065';
const OWNER = 'user:0a11ce00-0000-4000-8000-00000000d065';

interface Dish {
  readonly itemId: string;
  readonly variantId: string;
}

interface ComboShop {
  readonly id: string;
  readonly pizza: string;
  readonly size32: string;
  readonly sun: Dish;
  readonly forest: Dish;
  readonly salad: Dish;
  readonly cola: Dish;
  // Je Pizza die Belaege in der Reihenfolge von TOPPINGS und extra Kaese.
  readonly sunToppings: readonly string[];
  readonly forestToppings: readonly string[];
  readonly sunCheese: string;
  readonly forestCheese: string;
  readonly noMushrooms: string;
  readonly noOnions: string;
}

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

function short(id: string): string {
  return `${id.slice(0, 8)}…`;
}

function deps(now: Date) {
  return { now: (): Date => now, newId: (): string => randomUUID() };
}

// Pizza mit 32 cm, fuenf Belaege und extra Kaese als Extras; Salat und Cola ohne Groesse. Jedes Restaurant bekommt
// dieselbe Karte, damit der Vergleich fair ist.
async function seedComboShop(migrator: Migrator, name: string): Promise<ComboShop> {
  const tenant = await seedTenant(migrator, { name, timezone: 'Europe/Berlin' });
  const t = tenant.id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza' });
  const size32 = await seedCategorySize(migrator, t, pizza, { name: '32 cm' });
  const sides = await seedCategory(migrator, t, menuId, { name: 'Beilagen', sortOrder: 1 });
  const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 2 });
  const dish = async (category: string, itemName: string, variant: string, price: number) => {
    const itemId = await seedItem(migrator, t, category, { name: itemName });
    return {
      itemId,
      variantId: await seedVariant(migrator, t, itemId, { name: variant, priceCents: price }),
    };
  };
  const sun = await dish(pizza, 'Pizza Sonnenschein (erfunden)', '32 cm', SUN_32);
  const forest = await dish(pizza, 'Pizza Waldpilz (erfunden)', '32 cm', FOREST_32);
  const salad = await dish(sides, 'Salat Bunt (erfunden)', 'Schale', SALAD);
  const cola = await dish(drinks, 'Cola (erfunden)', '1,0 l', COLA);
  const extras = async (pizzaDish: Dish) => {
    const ids: string[] = [];
    for (const [index, [toppingName, price]] of [
      ...TOPPINGS,
      ['extra Käse', EXTRA_CHEESE] as const,
    ].entries()) {
      const optionId = await seedOption(migrator, t, pizzaDish.itemId, {
        name: toppingName,
        sortOrder: index,
      });
      await seedOptionVariantPrice(migrator, t, {
        itemId: pizzaDish.itemId,
        optionId,
        variantId: pizzaDish.variantId,
        surchargeCents: price,
      });
      ids.push(optionId);
    }
    return ids;
  };
  const sunExtras = await extras(sun);
  const forestExtras = await extras(forest);
  return {
    id: t,
    pizza,
    size32,
    sun,
    forest,
    salad,
    cola,
    sunToppings: sunExtras.slice(0, TOPPINGS.length),
    forestToppings: forestExtras.slice(0, TOPPINGS.length),
    sunCheese: sunExtras[TOPPINGS.length] ?? '',
    forestCheese: forestExtras[TOPPINGS.length] ?? '',
    noMushrooms: await seedIngredient(migrator, t, forest.itemId, {
      name: 'Champignons',
      creditCents: NO_MUSHROOMS,
    }),
    noOnions: await seedIngredient(migrator, t, salad.itemId, {
      name: 'Zwiebeln',
      creditCents: NO_ONIONS,
    }),
  };
}

// „Familienabend“: zwei Pizzen in 32 cm mit je bis zu vier Belaegen, ein Salat, eine Cola, 28,00 €, jeden Tag.
function comboInput(shop: ComboShop, role: 'owner' | 'annahme' = 'owner'): CreateComboOfferInput {
  return {
    role,
    actor: role === 'owner' ? OWNER : STAFF,
    name: COMBO_NAME,
    price_cents: COMBO_PRICE,
    weekdays: ALL_DAYS,
    order_types: ['pickup', 'takeaway', 'delivery'],
    active: true,
    components: [
      {
        quantity: 2,
        included_topping_count: 4,
        included_toppings: TOPPINGS.map(([name]) => name),
        selection: {
          mode: 'category',
          category_id: shop.pizza,
          size_id: shop.size32,
          excluded_item_ids: [],
        },
      },
      ...[shop.salad, shop.cola].map((dish) => ({
        quantity: 1,
        included_topping_count: 0,
        included_toppings: [],
        selection: { mode: 'items' as const, items: [{ item_id: dish.itemId, size_id: null }] },
      })),
    ],
    idempotency_key: `demo-combo-${randomUUID()}`,
  };
}

function plainItems(shop: ComboShop): CreateOrderItem[] {
  return [shop.sun, shop.forest, shop.salad, shop.cola].map((dish) => ({
    item_id: dish.itemId,
    variant_id: dish.variantId,
    quantity: 1,
  }));
}

// Sonnenschein mit allen fuenf Belaegen und extra Kaese; Waldpilz mit Oliven, extra Kaese und ohne Champignons; Salat
// ohne Zwiebeln; Cola.
function richItems(shop: ComboShop): CreateOrderItem[] {
  const [sun, forest, salad, cola] = plainItems(shop);
  if (sun === undefined || forest === undefined || salad === undefined || cola === undefined) {
    throw new Error('Gerichte fehlen');
  }
  return [
    { ...sun, option_ids: [...shop.sunToppings, shop.sunCheese] },
    {
      ...forest,
      option_ids: [shop.forestToppings[3] ?? '', shop.forestCheese],
      removed_ingredient_ids: [shop.noMushrooms],
    },
    { ...salad, removed_ingredient_ids: [shop.noOnions] },
    cola,
  ];
}

function itemAt(items: readonly CreateOrderItem[], index: number): CreateOrderItem {
  const item = items[index];
  if (item === undefined) throw new Error('Gericht fehlt');
  return item;
}

function choice(offerId: string, indexes: readonly number[] = [0, 1, 2, 3]): ComboChoice {
  return { offer_id: offerId, item_indexes: indexes };
}

function preview(
  shop: ComboShop,
  items: readonly CreateOrderItem[],
  now: Date,
  combos: readonly ComboChoice[] = [],
): Promise<OrderPreviewResponse> {
  return withTenant(shop.id, (tx) =>
    previewOrder(
      tx,
      { order_type: 'pickup', items, ...(combos.length === 0 ? {} : { combos }) },
      now,
      { actor: STAFF },
    ),
  );
}

function create(
  shop: ComboShop,
  items: readonly CreateOrderItem[],
  combos: readonly ComboChoice[],
  now: Date,
): Promise<CreateOrderResult> {
  return withTenant<CreateOrderResult>(shop.id, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel: 'manual',
        actor: STAFF,
        idempotency_key: `demo-combo-order-${randomUUID()}`,
        items,
        combos,
      },
      deps(now),
    ),
  );
}

async function created(
  shop: ComboShop,
  items: readonly CreateOrderItem[],
  combos: readonly ComboChoice[],
  now: Date,
): Promise<string> {
  const result = await create(shop, items, combos, now);
  if (!result.ok) throw new Error(`Bestellung nicht angelegt (${result.error})`);
  return result.order_id;
}

function amend(
  shop: ComboShop,
  orderId: string,
  expectedRevision: number,
  items: readonly AmendOrderItem[],
): Promise<AmendOrderResult> {
  return withTenant<AmendOrderResult>(shop.id, (tx) =>
    amendOrder(
      tx,
      {
        order_id: orderId,
        role: 'annahme',
        actor: STAFF,
        idempotency_key: `demo-combo-amend-${randomUUID()}`,
        expected_revision: expectedRevision,
        items,
      },
      deps(SUNDAY_EVENING),
    ),
  );
}

async function detailOf(shop: ComboShop, orderId: string): Promise<OrderDetail> {
  const read = await withTenant(shop.id, (tx) => readOrderDetail(tx, orderId));
  if (!read.ok) throw new Error('Bestellung nicht lesbar');
  return read.detail;
}

function printGroups(ui: DemoUi, detail: OrderDetail): void {
  for (const group of detail.combo_groups) {
    ui.print(
      `       Kombi ${group.group_no} „${group.name}“ (Angebot ${short(group.offer_id)}): ${euro(group.combo_price_cents)} statt ${euro(group.list_price_sum_cents)} Karte`,
    );
    for (const part of group.positions) {
      const position = detail.positions.find((p) => p.position_no === part.position_no);
      ui.print(
        `         Position ${part.position_no} ${position?.item_name ?? '?'}: Anteil ${euro(part.share_cents)} (Karte ${euro(part.list_price_cents)}), Zeile ${euro(position?.line_total_cents ?? 0)}`,
      );
    }
  }
}

// Abschnitt 41: Der Inhaber legt die Kombi ueber den Befehl des Kerns an; die Annahme darf es nicht, eine Kombi ohne
// Bestandteil wird abgelehnt.
async function demoCreateCombo(ui: DemoUi, shop: ComboShop): Promise<string> {
  ui.heading(
    41,
    'Kombi anlegen: zwei Pizzen 32 cm mit je bis zu vier Belägen, Salat und Cola',
    'Der Inhaber legt die Kombi über den Befehl des Kerns an: Bestandteile, Kombipreis, inklusive Beläge je Pizza. Die Annahme darf das nicht, eine Kombi ohne Bestandteil wird mit Grund abgelehnt.',
  );
  const asDesk = await withTenant(shop.id, (tx) =>
    createComboOffer(tx, comboInput(shop, 'annahme'), deps(COMBO_SETUP_AT)),
  );
  ui.check(!asDesk.ok && asDesk.error === 'forbidden', 'Die Annahme darf keine Kombi anlegen');
  const empty = await withTenant(shop.id, (tx) =>
    createComboOffer(tx, { ...comboInput(shop), components: [] }, deps(COMBO_SETUP_AT)),
  );
  ui.check(
    !empty.ok && empty.error === 'no_components',
    'Eine Kombi ohne Bestandteil wird abgelehnt (no_components), es entsteht nichts',
  );
  const made = await withTenant(shop.id, (tx) =>
    createComboOffer(tx, comboInput(shop), deps(COMBO_SETUP_AT)),
  );
  if (!made.ok) throw new Error(`Kombi nicht angelegt (${made.error})`);
  ui.print(
    `       „${COMBO_NAME}“ angelegt (${short(made.offerId)}): ${euro(COMBO_PRICE)}, Karte zusammen ${euro(LIST_SUM)}`,
  );
  const daily = await withTenant(shop.id, (tx) =>
    createOffer(
      tx,
      {
        role: 'owner',
        actor: OWNER,
        name: PIZZA_DAY_NAME,
        price_cents: PIZZA_DAY,
        weekdays: [MONDAY],
        order_types: ['pickup', 'takeaway', 'delivery'],
        active: true,
        selection: { mode: 'items', items: [{ item_id: shop.forest.itemId, size_id: null }] },
        idempotency_key: `demo-combo-daily-${randomUUID()}`,
      },
      deps(COMBO_SETUP_AT),
    ),
  );
  ui.check(
    daily.ok,
    `Kombi und Tagespreis „${PIZZA_DAY_NAME}“ (montags Waldpilz ${euro(PIZZA_DAY)}) sind angelegt`,
  );
  return made.offerId;
}

// Abschnitt 42: Die Vorschau schlaegt die Kombi vor, ohne einen Preis zu aendern.
async function demoSuggest(ui: DemoUi, shop: ComboShop, comboId: string): Promise<void> {
  ui.heading(
    42,
    'Vorschlag in der Vorschau',
    'Passen die Positionen, schlägt die Vorschau die Kombi mit Ersparnis vor. Ohne ausdrückliche Wahl ändert sich kein Preis.',
  );
  const shown = await preview(shop, plainItems(shop), SUNDAY_NOON);
  const suggestion = shown.combo_suggestions.find((s) => s.offer_id === comboId);
  ui.print(
    `       Vorschlag: „${suggestion?.name ?? '—'}“ für Positionen ${suggestion?.item_indexes.map((i) => i + 1).join(', ') ?? '—'}: ${euro(suggestion?.combo_total_cents ?? 0)} statt ${euro(suggestion?.regular_total_cents ?? 0)}, spart ${euro(suggestion?.saving_cents ?? 0)}`,
  );
  ui.check(
    suggestion?.saving_cents === LIST_SUM - COMBO_PRICE &&
      shown.quote.charge?.computed_total_cents === LIST_SUM,
    `Vorgeschlagen mit ${euro(LIST_SUM - COMBO_PRICE)} Ersparnis; die Summe bleibt ohne Wahl ${euro(LIST_SUM)}`,
  );
}

// Abschnitt 43: Bestellung mit gewaehlter Kombi: Anteile, fuenfter Belag mit Aufpreis, Extra obendrauf, „Ohne“-Ausgleich.
async function demoChoose(ui: DemoUi, shop: ComboShop, comboId: string): Promise<string> {
  ui.heading(
    43,
    'Bestellung mit gewählter Kombi',
    'Die Annahme nennt nur Angebot und Positionen. Der Server verteilt den Kombipreis im Verhältnis der Kartenpreise; von fünf Belägen sind die vier billigsten inklusive, der fünfte kostet den Kartenaufpreis; extra Käse kommt obendrauf; „ohne“ gleicht nur gegen Extras aus, nie unter den Anteil.',
  );
  const items = richItems(shop);
  const shown = await preview(shop, items, SUNDAY_NOON, [choice(comboId)]);
  const orderId = await created(shop, items, [choice(comboId)], SUNDAY_NOON);
  const detail = await detailOf(shop, orderId);
  printGroups(ui, detail);
  const [group] = detail.combo_groups;
  const [sun, forest, salad] = detail.positions;
  const shares = group?.positions.reduce((sum, part) => sum + part.share_cents, 0);
  ui.check(
    group !== undefined && shares === COMBO_PRICE && group.list_price_sum_cents === LIST_SUM,
    `Die Anteile ergeben genau ${euro(COMBO_PRICE)}; die Gruppe hält ${euro(LIST_SUM)} als Summe der Kartenpreise fest`,
  );
  const paid = sun?.options.filter((option) => option.included !== true) ?? [];
  ui.print(
    `       Sonnenschein: inklusive ${
      sun?.options
        .filter((o) => o.included === true)
        .map((o) => o.name)
        .join(', ') ?? '—'
    }; bezahlt ${paid.map((o) => `${o.name} ${euro(o.surcharge_cents)}`).join(', ')}`,
  );
  ui.check(
    paid.length === 2 &&
      paid[0]?.name === 'Schinken' &&
      paid[0].surcharge_cents === 150 &&
      paid[1]?.surcharge_cents === EXTRA_CHEESE,
    'Von fünf Belägen sind die vier billigsten inklusive; Schinken kostet 1,50 €, extra Käse kommt obendrauf',
  );
  ui.check(
    forest?.credit_cents === NO_MUSHROOMS && salad?.credit_cents === 0,
    `„Ohne Champignons“ gleicht beim Waldpilz ${euro(NO_MUSHROOMS)} gegen den extra Käse aus; „ohne Zwiebeln“ beim Salat nichts, er hat kein Extra`,
  );
  const expected = COMBO_PRICE + 150 + EXTRA_CHEESE + EXTRA_CHEESE - NO_MUSHROOMS;
  ui.check(
    detail.subtotal_cents === expected &&
      shown.quote.charge?.computed_total_cents === expected &&
      OrderDetailSchema.safeParse(detail).success,
    `Vorschau und Bestellung nennen dieselbe Summe ${euro(expected)}; das Detail besteht das Lese-Schema`,
  );
  return orderId;
}

// Abschnitt 44: Ein Gericht mit Tagespreis in der Kombi rechnet mit dem Kartenpreis.
async function demoDailyPriceInCombo(ui: DemoUi, shop: ComboShop, comboId: string): Promise<void> {
  ui.heading(
    44,
    'Tagespreis-Gericht in der Kombi',
    'Montags kostet die Pizza Waldpilz allein den Tagespreis. In der Kombi ersetzt die Kombi den Tagespreis: Verteilt wird über den Kartenpreis. Vorgeschlagen wird die Kombi nur, wenn sie trotzdem billiger ist.',
  );
  const alone = await preview(shop, [itemAt(plainItems(shop), 1)], MONDAY_NOON);
  const aloneLine = alone.quote.goods.ok ? alone.quote.goods.lines[0] : undefined;
  ui.print(
    `       Montag, Waldpilz allein: ${euro(aloneLine?.unit_price_cents ?? 0)} (${aloneLine?.offer?.name ?? 'kein Angebot'})`,
  );
  const shown = await preview(shop, plainItems(shop), MONDAY_NOON);
  const suggestion = shown.combo_suggestions.find((s) => s.offer_id === comboId);
  const regular = SUN_32 + PIZZA_DAY + SALAD + COLA;
  ui.check(
    aloneLine?.unit_price_cents === PIZZA_DAY &&
      suggestion?.regular_total_cents === regular &&
      suggestion.saving_cents === regular - COMBO_PRICE,
    `Ohne Kombi kosten die vier Gerichte montags ${euro(regular)} (mit Tagespreis); die Kombi spart noch ${euro(regular - COMBO_PRICE)}`,
  );
  const orderId = await created(shop, plainItems(shop), [choice(comboId)], MONDAY_NOON);
  const detail = await detailOf(shop, orderId);
  const forest = detail.combo_groups[0]?.positions.find((part) => part.position_no === 2);
  ui.print(
    `       In der Kombi: Waldpilz Anteil ${euro(forest?.share_cents ?? 0)} auf Karte ${euro(forest?.list_price_cents ?? 0)}`,
  );
  ui.check(
    forest?.list_price_cents === FOREST_32 &&
      detail.positions[1]?.offer === null &&
      detail.subtotal_cents === COMBO_PRICE,
    `In der Kombi gilt kein Tagespreis: Der Anteil rechnet mit der Karte ${euro(FOREST_32)}, die Summe ist ${euro(COMBO_PRICE)}`,
  );
}

const carry = (positionNo: number): AmendOrderItem => ({
  from_position_no: positionNo,
  quantity: 1,
});

// Abschnitt 45: Aendern als Ganzes, Teiluebernahme abgelehnt, Aufloesen.
async function demoAmend(ui: DemoUi, shop: ComboShop, orderId: string): Promise<void> {
  ui.heading(
    45,
    'Ändern: die Kombi nur als Ganzes',
    'Werden alle Positionen der Kombi übernommen, kommt die Gruppe eingefroren mit. Nur ein Teil davon wird abgelehnt. Als neue Positionen gesendet, ist die Kombi aufgelöst und alles rechnet frisch.',
  );
  const before = await detailOf(shop, orderId);
  const extraCola = { item_id: shop.cola.itemId, variant_id: shop.cola.variantId, quantity: 1 };
  const whole = await amend(shop, orderId, 1, [carry(1), carry(2), carry(3), carry(4), extraCola]);
  const after = await detailOf(shop, orderId);
  ui.check(
    whole.ok &&
      after.current_revision === 2 &&
      after.combo_groups.length === 1 &&
      after.combo_groups[0]?.positions.map((p) => p.share_cents).join() ===
        before.combo_groups[0]?.positions.map((p) => p.share_cents).join() &&
      after.subtotal_cents === before.subtotal_cents + COLA,
    `Übernommen als Ganzes: dieselbe Gruppe mit denselben Anteilen, die zweite Cola kostet ${euro(COLA)} dazu`,
  );
  const loggedWhole = await amendedCombosInLog(shop);
  ui.check(
    loggedWhole.length === 1 && loggedWhole[0]?.join() === COMBO_NAME,
    `Das Inhaber-Protokoll nennt bei der Änderung die Kombi „${COMBO_NAME}“ (Name live aus den Stammdaten, gespeichert ist nur die ID)`,
  );
  const items = richItems(shop);
  const partial = await amend(shop, orderId, 2, [carry(1), carry(2), carry(3), itemAt(items, 3)]);
  ui.check(
    !partial.ok && partial.error === 'combo_partially_carried',
    'Nur drei der vier Positionen übernehmen wird abgelehnt (combo_partially_carried); es entsteht keine Fassung',
  );
  const dissolved = await amend(shop, orderId, 2, items);
  const fresh = await detailOf(shop, orderId);
  // Frisch gegen die Karte am Sonntag: alle fuenf Belaege und extra Kaese bezahlt; Oliven und extra Kaese beim Waldpilz,
  // davon „ohne Champignons“ abgezogen; der Salat ohne Extra bekommt keinen Ausgleich.
  const allToppings = TOPPINGS.reduce((sum, [, price]) => sum + price, 0);
  const olives = TOPPINGS[3][1];
  const expected =
    SUN_32 +
    allToppings +
    EXTRA_CHEESE +
    FOREST_32 +
    olives +
    EXTRA_CHEESE -
    NO_MUSHROOMS +
    SALAD +
    COLA;
  ui.check(
    dissolved.ok &&
      fresh.current_revision === 3 &&
      fresh.combo_groups.length === 0 &&
      fresh.subtotal_cents === expected,
    `Als neue Positionen gesendet ist die Kombi aufgelöst: Kartenpreise, alle Beläge bezahlt, ${euro(expected)}`,
  );
  const loggedAll = await amendedCombosInLog(shop);
  ui.check(
    loggedAll.length === 2 && loggedAll[0]?.length === 0,
    'Das Protokoll nennt bei der Auflösung keine Kombi mehr; die abgelehnte Teilübernahme steht nicht darin',
  );
}

// Je Aenderung im Protokoll des Inhabers die genannten Kombis, neueste zuerst.
async function amendedCombosInLog(
  shop: ComboShop,
): Promise<readonly (readonly (string | null)[])[]> {
  const log = await withTenant(shop.id, (tx) => readOwnerLog(tx, { limit: 50 }));
  return log.page.entries.flatMap((entry) =>
    entry.change.type === 'order.amended' ? [entry.change.combos] : [],
  );
}

// Abschnitt 46: Ein zweites Restaurant hat keine Kombi; die Kombi des ersten ist dort unbekannt.
async function demoSecondShop(migrator: Migrator, ui: DemoUi, comboId: string): Promise<void> {
  ui.heading(
    46,
    'Zweites Restaurant ohne Kombi',
    'Dieselbe Karte, aber keine Kombi: Die Vorschau schlägt nichts vor, und die Kombi des ersten Restaurants ist hier unbekannt.',
  );
  const other = await seedComboShop(migrator, 'Pizzeria Ohne Kombi (erfunden)');
  const shown = await preview(other, plainItems(other), SUNDAY_NOON);
  ui.check(
    shown.combo_suggestions.length === 0,
    'Die Vorschau des zweiten Restaurants schlägt keine Kombi vor',
  );
  const foreign = await create(other, plainItems(other), [choice(comboId)], SUNDAY_NOON);
  ui.check(
    !foreign.ok && foreign.error === 'combo_not_found',
    'Die Kombi des ersten Restaurants ist hier unbekannt (combo_not_found); es entsteht keine Bestellung',
  );
}

// Der Positionsblock des Bons zwischen den ersten beiden Trennlinien.
function receiptPositions(lines: ReturnType<typeof renderReceipt>): string[] {
  const rules = lines.flatMap((line, index) => (line.kind === 'rule' ? [index] : []));
  return lines
    .slice((rules[0] ?? 0) + 1, rules[1] ?? lines.length)
    .flatMap((line) => (line.kind === 'text' ? [line.text] : []));
}

// Summe der rechtsbuendigen Betraege eines Positionsblocks in Cent (deutsche Schreibweise, „+“ vor dem Betrag eines
// Bestandteils).
function amountsOf(block: readonly string[]): number {
  return block
    .flatMap((text) => {
      const amount = /\+?(\d{1,3}(?:\.\d{3})*),(\d{2}) €$/.exec(text);
      return amount === null
        ? []
        : [Number(`${(amount[1] ?? '').replace(/\./g, '')}${amount[2] ?? ''}`)];
    })
    .reduce((sum, cents) => sum + cents, 0);
}

// Abschnitt 47: Detail, Ereignis und Bon lesen die eingefrorene Gruppe.
async function demoReadBack(ui: DemoUi, shop: ComboShop, comboId: string): Promise<void> {
  ui.heading(
    47,
    'Detail, Ereignis und Bon der Kombi',
    'Das Detail nennt die Gruppe mit Anteilen und Kartenpreisen, das Ereignis nur Zahl und Angebots-ID, der Bon eine Kombi-Zeile mit Kombipreis und die Bestandteile darunter; inklusive Beläge mit „(inkl.)“.',
  );
  const orderId = await created(shop, richItems(shop), [choice(comboId)], SUNDAY_NOON);
  const detail = await detailOf(shop, orderId);
  printGroups(ui, detail);
  const payload = await withTenant(shop.id, async (tx) => {
    const res = await tx.execute<{ payload: unknown }>(
      sql`select payload from order_events
           where tenant_id = ${shop.id} and order_id = ${orderId} and type = 'order.created'`,
    );
    return res.rows[0]?.payload;
  });
  const combos = OrderCombosPayloadSchema.safeParse(payload);
  ui.print(
    `       Ereignis order.created: ${combos.success ? `${combos.data.combo_groups.count} Kombi-Gruppe(n), Angebot ${combos.data.combo_groups.offer_ids.map(short).join(', ')}` : 'unlesbar'}`,
  );
  ui.check(
    combos.success &&
      combos.data.combo_groups.count === 1 &&
      combos.data.combo_groups.offer_ids[0] === comboId &&
      !JSON.stringify(payload).includes(COMBO_NAME),
    'Das Ereignis trägt Zahl und Angebots-ID der Gruppe, keinen Namen',
  );
  const restaurant = await withTenant(shop.id, (tx) => readTenantProfile(tx));
  const lines = renderReceipt({ order: detail, restaurant, bon_type: 'initial', copy: 'single' });
  const block = receiptPositions(lines);
  ui.print('       Bon, Positionen (48 Zeichen breit):');
  for (const text of block) ui.print(`       |${text}`);
  const total = lines.find((line) => line.kind === 'text' && line.text.startsWith('GESAMT'));
  ui.check(
    block[0]?.startsWith(`Kombi ${COMBO_NAME}`) === true &&
      block[0].endsWith(euro(COMBO_PRICE)) &&
      block.filter((text) => text.includes('(inkl.)')).length === 5 &&
      block.every((text) => text.length <= 48) &&
      total?.kind === 'text' &&
      total.text.endsWith(euro(detail.total_cents)),
    `Der Bon zeigt „Kombi ${COMBO_NAME}“ zu ${euro(COMBO_PRICE)}, die Bestandteile darunter, fünf inklusive Beläge mit „(inkl.)“, und als Summe die gespeicherte ${euro(detail.total_cents)}`,
  );
  const visible = amountsOf(block);
  ui.print(
    `       Beträge im Positionsblock zusammen: ${euro(visible)}, Warenwert der Bestellung: ${euro(detail.subtotal_cents)}`,
  );
  ui.check(
    visible === detail.subtotal_cents,
    'Die rechtsbündigen Beträge des Positionsblocks ergeben zusammen genau den gespeicherten Warenwert; der Bon rechnet nichts',
  );
}

export async function demoCombos(migrator: Migrator, ui: DemoUi): Promise<void> {
  const shop = await seedComboShop(migrator, 'Pizzeria Familienabend (erfunden)');
  const comboId = await demoCreateCombo(ui, shop);
  await demoSuggest(ui, shop, comboId);
  const orderId = await demoChoose(ui, shop, comboId);
  await demoDailyPriceInCombo(ui, shop, comboId);
  await demoAmend(ui, shop, orderId);
  await demoSecondShop(migrator, ui, comboId);
  await demoReadBack(ui, shop, comboId);
}
