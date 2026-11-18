import { amendOrder, createOrder, previewOrder } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedDailyPriceOffer,
  seedItem,
  seedMenu,
  seedOfferItem,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';
import type {
  AmendOrderResult,
  CreateOrderInput,
  CreateOrderItem,
  CreateOrderResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Abschnitt „Pizzatag“ der Vorfuehrung (ADR 0065): Ein Tagespreis gilt am Betriebstag, an dem das Essen rausgeht, und
// wird auf der Bestellzeile mit Namen und Kartenpreis eingefroren. Angebote lassen sich noch nicht ueber einen Befehl
// anlegen; die Vorfuehrung legt sie deshalb wie die uebrigen Stammdaten ueber die Seed-Helfer an und schaltet das
// Angebot ebenso aus. Bestellt, geaendert und gelesen wird ueber den Kern und `withTenant` als Laufzeitrolle. Die Uhr
// ist fest; die Ausgabe nennt nur Betraege, erfundene Gerichte und gekuerzte IDs.

// November in Europe/Berlin ist UTC+1. 2026-11-15 ist ein Sonntag, 2026-11-16 ein Montag, 2026-11-17 ein Dienstag.
const TIMEZONE = 'Europe/Berlin';
const SUNDAY_NOON = new Date('2026-11-15T11:00:00.000Z');
const MONDAY_0030 = new Date('2026-11-15T23:30:00.000Z');
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const MONDAY_EVENING = new Date('2026-11-16T18:00:00.000Z');
const TUESDAY_0030 = new Date('2026-11-16T23:30:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');
const MONDAY = 1;

// Erfundene Beispielpreise in Cent.
const SUN_28 = 950;
const SUN_32 = 1250;
const FOREST_28 = 1000;
const FOREST_32 = 1300;
const FIRE_28 = 1050;
const FIRE_32 = 1350;
const EXTRA_CHEESE_28 = 150;
const PIZZA_DAY = 700;
const OFFER_NAME = 'Pizzatag (erfunden)';

// Erfundene Person der Annahme; nur die Kennung, kein Name.
const STAFF = 'user:0a11ce00-0000-4000-8000-00000000a065';

interface Dish {
  readonly itemId: string;
  readonly variantId: string;
}

interface PizzaShop {
  readonly id: string;
  readonly categoryId: string;
  readonly size28: string;
  readonly sun28: Dish;
  readonly sun32: Dish;
  readonly forest28: Dish;
  readonly fire28: Dish;
  readonly extraCheese: string;
}

// Typ-Aliase statt Interfaces: `tx.execute` verlangt Zeilentypen mit Index-Signatur.
type StoredLine = {
  readonly position_no: number;
  readonly item_name_snapshot: string;
  readonly variant_name_snapshot: string | null;
  readonly quantity: number;
  readonly unit_price_cents: number;
  readonly line_total_cents: number;
  readonly offer_name_snapshot: string | null;
  readonly list_price_cents: number | null;
};

type StoredOrder = {
  readonly total_cents: number;
  readonly business_date: string;
  readonly current_revision: number;
};

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

// Betriebstag aus der Datenbank (JJJJ-MM-TT) so, wie man ihn liest.
function germanDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${day ?? '?'}.${month ?? '?'}.${year ?? '?'}`;
}

function euroOrNone(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '—' : euro(cents);
}

// Kategorie „Pizza" mit den Groessen 28 cm und 32 cm und drei Pizzen mit Artikelnummer; die 28-cm-Sonnenschein hat
// ein Extra. Jedes Restaurant bekommt dieselbe Karte, damit der Vergleich zwischen zwei Restaurants fair ist.
async function seedPizzaShop(migrator: Migrator, name: string): Promise<PizzaShop> {
  const tenant = await seedTenant(migrator, { name, timezone: TIMEZONE });
  await seedAlwaysOpen(migrator, tenant.id);
  const menuId = await seedMenu(migrator, tenant.id);
  const categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pizza' });
  const size28 = await seedCategorySize(migrator, tenant.id, categoryId, { name: '28 cm' });
  await seedCategorySize(migrator, tenant.id, categoryId, { name: '32 cm', sortOrder: 1 });

  const pizza = async (itemName: string, itemNumber: string, price28: number, price32: number) => {
    const itemId = await seedItem(migrator, tenant.id, categoryId, { name: itemName, itemNumber });
    const v28 = await seedVariant(migrator, tenant.id, itemId, {
      name: '28 cm',
      priceCents: price28,
    });
    const v32 = await seedVariant(migrator, tenant.id, itemId, {
      name: '32 cm',
      priceCents: price32,
      sortOrder: 1,
    });
    return { small: { itemId, variantId: v28 }, large: { itemId, variantId: v32 } };
  };
  const sun = await pizza('Pizza Sonnenschein (erfunden)', '10', SUN_28, SUN_32);
  const forest = await pizza('Pizza Waldpilz (erfunden)', '12', FOREST_28, FOREST_32);
  const fire = await pizza('Pizza Feuerrot (erfunden)', '21', FIRE_28, FIRE_32);

  const extraCheese = await seedOption(migrator, tenant.id, sun.small.itemId, {
    name: 'extra Käse (erfunden)',
  });
  await seedOptionVariantPrice(migrator, tenant.id, {
    itemId: sun.small.itemId,
    optionId: extraCheese,
    variantId: sun.small.variantId,
    surchargeCents: EXTRA_CHEESE_28,
  });

  return {
    id: tenant.id,
    categoryId,
    size28,
    sun28: sun.small,
    sun32: sun.large,
    forest28: forest.small,
    fire28: fire.small,
    extraCheese,
  };
}

// „Pizzatag": montags jede Pizza in 28 cm zu 7,00 €, ausser der Feuerrot; fuer Lieferung, Abholung und Mitnahme.
async function seedPizzaDay(migrator: Migrator, shop: PizzaShop): Promise<string> {
  const offerId = await seedDailyPriceOffer(migrator, shop.id, {
    name: OFFER_NAME,
    priceCents: PIZZA_DAY,
    weekdays: [MONDAY],
    orderTypes: ['delivery', 'pickup', 'takeaway'],
    categoryId: shop.categoryId,
    sizeId: shop.size28,
  });
  await seedOfferItem(migrator, shop.id, {
    offerId,
    itemId: shop.fire28.itemId,
    role: 'exclude',
  });
  return offerId;
}

function one(dish: Dish, quantity = 1): CreateOrderItem {
  return { item_id: dish.itemId, variant_id: dish.variantId, quantity };
}

function pickup(
  items: readonly CreateOrderItem[],
  requested?: { readonly date: string; readonly time: string },
): CreateOrderInput {
  return {
    order_type: 'pickup',
    channel: 'manual',
    actor: STAFF,
    idempotency_key: `demo-pizzatag-${randomUUID()}`,
    items,
    ...(requested === undefined ? {} : { requested_time: requested }),
  };
}

function deps(now: Date) {
  return { now: (): Date => now, newId: (): string => randomUUID() };
}

async function create(shop: PizzaShop, input: CreateOrderInput, now: Date): Promise<string> {
  const result = await withTenant<CreateOrderResult>(shop.id, (tx) =>
    createOrder(tx, input, deps(now)),
  );
  if (!result.ok) throw new Error(`Bestellung nicht angelegt (${result.error})`);
  return result.order_id;
}

async function previewTotal(
  shop: PizzaShop,
  items: readonly CreateOrderItem[],
  now: Date,
): Promise<number | null> {
  const preview = await withTenant(shop.id, (tx) =>
    previewOrder(tx, { order_type: 'pickup', items }, now),
  );
  return preview.quote.charge?.computed_total_cents ?? null;
}

async function storedLines(
  shop: PizzaShop,
  orderId: string,
  revision = 1,
): Promise<readonly StoredLine[]> {
  return withTenant(shop.id, async (tx) => {
    const res = await tx.execute<StoredLine>(
      sql`select position_no::int as position_no, item_name_snapshot, variant_name_snapshot,
                 quantity::int as quantity, unit_price_cents::int as unit_price_cents,
                 line_total_cents::int as line_total_cents, offer_name_snapshot,
                 list_price_cents::int as list_price_cents
            from order_items where order_id = ${orderId} and revision = ${revision}
           order by position_no`,
    );
    return res.rows;
  });
}

async function storedOrder(shop: PizzaShop, orderId: string): Promise<StoredOrder> {
  return withTenant(shop.id, async (tx) => {
    const res = await tx.execute<StoredOrder>(
      sql`select total_cents::int as total_cents, business_date::text as business_date,
                 current_revision::int as current_revision
            from orders where id = ${orderId}`,
    );
    const row = res.rows[0];
    if (row === undefined) throw new Error('Bestellung nicht lesbar');
    return row;
  });
}

// Eine Bestellzeile in Alltagssprache: Menge, Gericht, Groesse, Preis und, falls ein Angebot galt, welches.
function describeLine(line: StoredLine): string {
  const size = line.variant_name_snapshot === null ? '' : ` ${line.variant_name_snapshot}`;
  const offer =
    line.offer_name_snapshot === null
      ? 'kein Angebot'
      : `Angebot „${line.offer_name_snapshot}“, Kartenpreis ${euroOrNone(line.list_price_cents)}`;
  return (
    `Zeile ${line.position_no}: ${line.quantity} × ${line.item_name_snapshot}${size} zu ` +
    `${euro(line.unit_price_cents)} = ${euro(line.line_total_cents)} (${offer})`
  );
}

function printLines(ui: DemoUi, lines: readonly StoredLine[]): void {
  for (const line of lines) ui.print(`       ${describeLine(line)}`);
}

// Einzelpreis einer neuen Abholung mit genau einer Pizza Sonnenschein 28 cm.
async function unitPriceOfSingle(
  ui: DemoUi,
  shop: PizzaShop,
  now: Date,
  requested?: { readonly date: string; readonly time: string },
): Promise<{ readonly orderId: string; readonly unit: number | undefined }> {
  const orderId = await create(shop, pickup([one(shop.sun28)], requested), now);
  const lines = await storedLines(shop, orderId);
  printLines(ui, lines);
  return { orderId, unit: lines[0]?.unit_price_cents };
}

export async function demoOffers(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    36,
    'Pizzatag: ein Tagespreis gilt am richtigen Tag von selbst',
    'Ein Restaurant bietet montags jede Pizza in 28 cm für 7,00 € an — außer der Pizza Feuerrot (Nr. 21). Niemand in der Annahme ändert dafür einen Preis: fluvo rechnet ihn selbst, und zwar für den Tag, an dem das Essen rausgeht. Ein Tag dauert dabei bis 04:00 nachts. Auf der Bestellung steht später, welches Angebot galt und was die Pizza laut Karte gekostet hätte.',
  );
  const shop = await seedPizzaShop(migrator, 'Pizzeria Pizzatag (erfunden)');
  const offerId = await seedPizzaDay(migrator, shop);
  ui.print(
    `\n   Restaurant ${shop.id.slice(0, 8)}… angelegt. Karte „Pizza“ (Kartenpreise 28 cm / 32 cm):` +
      `\n       Nr. 10 Pizza Sonnenschein ${euro(SUN_28)} / ${euro(SUN_32)}, extra Käse auf 28 cm ${euro(EXTRA_CHEESE_28)}` +
      `\n       Nr. 12 Pizza Waldpilz ${euro(FOREST_28)} / ${euro(FOREST_32)}` +
      `\n       Nr. 21 Pizza Feuerrot ${euro(FIRE_28)} / ${euro(FIRE_32)}` +
      `\n   Angebot „${OFFER_NAME}“: montags, alle Pizzen in 28 cm außer Nr. 21, ${euro(PIZZA_DAY)}, für Lieferung, Abholung und Mitnahme.`,
  );

  // (1) Montag mittags: Vorschau und angelegte Bestellung
  ui.print('\n   (1) Montag 12:00 — 2 × Pizza Sonnenschein 28 cm zum Abholen:');
  const twoSun = [one(shop.sun28, 2)];
  const mondayPreview = await previewTotal(shop, twoSun, MONDAY_NOON);
  ui.print(`       Vorschau in der Annahme: ${euroOrNone(mondayPreview)}`);
  const mondayOrder = await create(shop, pickup(twoSun), MONDAY_NOON);
  const mondayLines = await storedLines(shop, mondayOrder);
  const mondayHead = await storedOrder(shop, mondayOrder);
  printLines(ui, mondayLines);
  ui.print(`       Gespeicherte Bestellung: ${euro(mondayHead.total_cents)}`);
  ui.check(
    mondayLines[0]?.unit_price_cents === PIZZA_DAY,
    `Montag 12:00: Pizza Sonnenschein 28 cm kostet ${euro(PIZZA_DAY)} statt ${euro(SUN_28)}`,
  );
  ui.check(
    mondayPreview === 2 * PIZZA_DAY && mondayHead.total_cents === mondayPreview,
    `Vorschau und gespeicherte Bestellung nennen denselben Betrag: ${euro(2 * PIZZA_DAY)}`,
  );

  // (2) Dieselbe Bestellung am Dienstag
  ui.print('\n   (2) Dienstag 12:00 — dieselbe Bestellung:');
  const tuesdayPreview = await previewTotal(shop, twoSun, TUESDAY_NOON);
  const tuesdayOrder = await create(shop, pickup(twoSun), TUESDAY_NOON);
  const tuesdayLines = await storedLines(shop, tuesdayOrder);
  const tuesdayHead = await storedOrder(shop, tuesdayOrder);
  printLines(ui, tuesdayLines);
  ui.print(
    `       Vorschau ${euroOrNone(tuesdayPreview)}, gespeichert ${euro(tuesdayHead.total_cents)}`,
  );
  ui.check(
    tuesdayLines[0]?.unit_price_cents === SUN_28 &&
      tuesdayLines[0]?.offer_name_snapshot === null &&
      tuesdayHead.total_cents === 2 * SUN_28 &&
      tuesdayPreview === tuesdayHead.total_cents,
    `Dienstag 12:00: Pizza Sonnenschein 28 cm kostet wieder ${euro(SUN_28)}, zusammen ${euro(2 * SUN_28)}`,
  );

  // (3) Ausnahme und andere Groesse
  ui.print(
    '\n   (3) Montag 12:00 — Pizza Feuerrot 28 cm, Pizza Sonnenschein 32 cm und Pizza Waldpilz 28 cm:',
  );
  const mixedOrder = await create(
    shop,
    pickup([one(shop.fire28), one(shop.sun32), one(shop.forest28)]),
    MONDAY_NOON,
  );
  const mixedLines = await storedLines(shop, mixedOrder);
  printLines(ui, mixedLines);
  ui.check(
    mixedLines[0]?.unit_price_cents === FIRE_28 && mixedLines[0]?.offer_name_snapshot === null,
    `Pizza Feuerrot ist ausgenommen: ${euro(FIRE_28)} wie auf der Karte`,
  );
  ui.check(
    mixedLines[1]?.unit_price_cents === SUN_32 && mixedLines[1]?.offer_name_snapshot === null,
    `Pizza Sonnenschein in 32 cm gehört nicht zum Angebot: ${euro(SUN_32)} wie auf der Karte`,
  );
  ui.check(
    mixedLines[2]?.unit_price_cents === PIZZA_DAY,
    `Pizza Waldpilz 28 cm ist dabei: ${euro(PIZZA_DAY)} statt ${euro(FOREST_28)}`,
  );

  // (4) Nach Mitternacht zaehlt der Tag bis 04:00 weiter
  ui.print('\n   (4) Nach Mitternacht — der Tag geht bis 04:00 nachts weiter:');
  ui.print('       Bestellt Dienstag 00:30:');
  const lateMonday = await unitPriceOfSingle(ui, shop, TUESDAY_0030);
  const lateMondayDate = (await storedOrder(shop, lateMonday.orderId)).business_date;
  ui.print(`       zählt zum Montag, ${germanDate(lateMondayDate)}`);
  ui.check(
    lateMonday.unit === PIZZA_DAY && lateMondayDate === '2026-11-16',
    `Dienstag 00:30 gehört noch zum Montag: ${euro(PIZZA_DAY)}`,
  );
  ui.print('       Bestellt Montag 00:30:');
  const lateSunday = await unitPriceOfSingle(ui, shop, MONDAY_0030);
  const lateSundayDate = (await storedOrder(shop, lateSunday.orderId)).business_date;
  ui.print(`       zählt zum Sonntag, ${germanDate(lateSundayDate)}`);
  ui.check(
    lateSunday.unit === SUN_28 && lateSundayDate === '2026-11-15',
    `Montag 00:30 gehört noch zum Sonntag: ${euro(SUN_28)}`,
  );

  // (5) Vorbestellung: es zaehlt der Tag, an dem das Essen rausgeht
  ui.print('\n   (5) Sonntag 12:00 — einmal sofort, einmal vorbestellt für Montag 12:00:');
  ui.print('       Sofort:');
  const sundayNow = await unitPriceOfSingle(ui, shop, SUNDAY_NOON);
  ui.check(sundayNow.unit === SUN_28, `Sonntag sofort abgeholt: ${euro(SUN_28)}`);
  ui.print('       Vorbestellt für Montag 12:00:');
  const preOrder = await unitPriceOfSingle(ui, shop, SUNDAY_NOON, {
    date: '2026-11-16',
    time: '12:00',
  });
  const preOrderDate = (await storedOrder(shop, preOrder.orderId)).business_date;
  ui.print(`       zählt zum Montag, ${germanDate(preOrderDate)}`);
  ui.check(
    preOrder.unit === PIZZA_DAY && preOrderDate === '2026-11-16',
    `Am Sonntag für Montag vorbestellt: ${euro(PIZZA_DAY)}, weil das Essen am Montag rausgeht`,
  );

  // (6) Was auf der gespeicherten Bestellzeile steht
  ui.print('\n   (6) So steht die Montags-Bestellung aus (1) gespeichert in der Datenbank:');
  const frozen = await storedLines(shop, mondayOrder);
  printLines(ui, frozen);
  ui.check(
    frozen[0]?.offer_name_snapshot === OFFER_NAME && frozen[0]?.list_price_cents === SUN_28,
    `Auf der Zeile stehen der Angebotsname „${OFFER_NAME}“ und der Kartenpreis ${euro(SUN_28)}`,
  );

  // (7) Extras kommen obendrauf
  ui.print('\n   (7) Montag 12:00 — Pizza Sonnenschein 28 cm mit extra Käse:');
  const cheeseOrder = await create(
    shop,
    pickup([{ ...one(shop.sun28), option_ids: [shop.extraCheese] }]),
    MONDAY_NOON,
  );
  const cheeseLines = await storedLines(shop, cheeseOrder);
  printLines(ui, cheeseLines);
  ui.check(
    cheeseLines[0]?.line_total_cents === PIZZA_DAY + EXTRA_CHEESE_28,
    `Extra Käse kommt auf den Angebotspreis obendrauf: ${euro(PIZZA_DAY)} + ${euro(EXTRA_CHEESE_28)} = ${euro(PIZZA_DAY + EXTRA_CHEESE_28)}`,
  );

  // (8) Spaeter aendern: die neue Pizza gilt am Tag der Bestellung
  ui.print(
    '\n   (8) Montag 19:00 bestellt (1 × Pizza Sonnenschein 28 cm), am Dienstag 12:00 kommt eine Pizza Waldpilz 28 cm dazu:',
  );
  const amendedOrder = await create(shop, pickup([one(shop.sun28)]), MONDAY_EVENING);
  const amended = await withTenant<AmendOrderResult>(shop.id, (tx) =>
    amendOrder(
      tx,
      {
        order_id: amendedOrder,
        role: 'annahme',
        actor: STAFF,
        idempotency_key: `demo-pizzatag-aendern-${randomUUID()}`,
        expected_revision: 1,
        items: [{ from_position_no: 1, quantity: 1 }, one(shop.forest28)],
      },
      deps(TUESDAY_NOON),
    ),
  );
  if (!amended.ok) throw new Error(`Änderung abgelehnt (${amended.error})`);
  const amendedLines = await storedLines(shop, amendedOrder, 2);
  const amendedHead = await storedOrder(shop, amendedOrder);
  printLines(ui, amendedLines);
  ui.print(`       Bestellung jetzt: ${euro(amendedHead.total_cents)}`);
  ui.check(
    amendedLines[1]?.unit_price_cents === PIZZA_DAY &&
      amendedLines[1]?.offer_name_snapshot === OFFER_NAME &&
      amendedHead.total_cents === 2 * PIZZA_DAY,
    `Die neue Pizza kostet ${euro(PIZZA_DAY)}, weil die Bestellung vom Montag ist — auch wenn sie am Dienstag geändert wird`,
  );

  // (9) Zweites Restaurant mit gleicher Karte, ohne Angebot — vor dem Ausschalten, damit das Angebot hier noch gilt.
  ui.print('\n   (9) Ein zweites Restaurant mit derselben Karte, aber ohne Angebot, Montag 12:00:');
  const neighbour = await seedPizzaShop(migrator, 'Pizzeria Nachbar (erfunden)');
  const neighbourOrder = await create(neighbour, pickup([one(neighbour.sun28, 2)]), MONDAY_NOON);
  const neighbourLines = await storedLines(neighbour, neighbourOrder);
  const neighbourHead = await storedOrder(neighbour, neighbourOrder);
  printLines(ui, neighbourLines);
  ui.check(
    neighbourLines[0]?.unit_price_cents === SUN_28 &&
      neighbourLines[0]?.offer_name_snapshot === null &&
      neighbourHead.total_cents === 2 * SUN_28,
    `Das Angebot des ersten Restaurants wirkt hier nicht: ${euro(2 * SUN_28)} statt ${euro(2 * PIZZA_DAY)}`,
  );

  // (10) Ausschalten: neue Bestellungen zahlen den Kartenpreis, alte bleiben, wie sie sind
  ui.print(
    '\n   (10) Das Restaurant schaltet den Pizzatag aus; danach eine neue Bestellung am Montag 12:00:',
  );
  await runAsTenant(migrator, shop.id, async () => {
    await migrator.query(`update offers set active = false where id = $1`, [offerId]);
  });
  const afterOff = await create(shop, pickup(twoSun), MONDAY_NOON);
  const afterOffLines = await storedLines(shop, afterOff);
  const afterOffHead = await storedOrder(shop, afterOff);
  printLines(ui, afterOffLines);
  ui.check(
    afterOffLines[0]?.unit_price_cents === SUN_28 &&
      afterOffLines[0]?.offer_name_snapshot === null &&
      afterOffHead.total_cents === 2 * SUN_28,
    `Neue Montags-Bestellung nach dem Ausschalten: ${euro(2 * SUN_28)} zum Kartenpreis`,
  );
  ui.print('       Die alte Montags-Bestellung aus (1):');
  const oldLines = await storedLines(shop, mondayOrder);
  const oldHead = await storedOrder(shop, mondayOrder);
  printLines(ui, oldLines);
  ui.check(
    JSON.stringify(oldLines) === JSON.stringify(mondayLines) &&
      oldHead.total_cents === 2 * PIZZA_DAY &&
      oldHead.current_revision === 1,
    `Die alte Bestellung steht unverändert da: ${euro(2 * PIZZA_DAY)}, mit Angebotsname und Kartenpreis`,
  );
}
