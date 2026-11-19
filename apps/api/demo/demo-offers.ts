import {
  addOfferHoliday,
  amendOrder,
  archiveOffer,
  createOffer,
  createOrder,
  previewOrder,
  readOwnerLog,
  readOrderDetail,
  readOwnerOffers,
  readTenantProfile,
  removeCategorySize,
  removeOfferHoliday,
  setOfferActive,
  updateOffer,
  type CreateOfferResult,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { renderReceipt } from '@fluvo/module-printing';
import {
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedUser,
  seedVariant,
} from '@fluvo/db/testing';
import type {
  AmendOrderResult,
  CreateOfferInput,
  CreateOrderInput,
  CreateOrderItem,
  CreateOrderResult,
  OrderDetail,
  OrderType,
  OwnerLogChange,
  OwnerOfferProblem,
  OwnerOffersResponse,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { demoCombos } from './demo-combos.js';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Abschnitte „Angebote“ der Vorfuehrung (ADR 0065): Der Inhaber legt Tagespreis-Angebote an, aendert, schaltet und
// entfernt sie ueber die Befehle des Kerns; ein Tagespreis gilt am Betriebstag, an dem das Essen rausgeht, und wird auf
// der Bestellzeile mit Namen und Kartenpreis eingefroren. Die Karte selbst kommt wie die uebrigen Stammdaten aus den
// Seed-Helfern. Gepflegt, bestellt und gelesen wird ueber den Kern und `withTenant` als Laufzeitrolle. Die Uhr der
// Bestellungen ist fest; die Ausgabe nennt nur Betraege, erfundene Gerichte und gekuerzte IDs.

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
const PIZZA_DAY_LATER = 650;
const OFFER_NAME = 'Pizzatag (erfunden)';
const TUESDAY = 2;
const PASTA_NORMAL = 890;
const PASTA_LARGE = 1190;
const PENNE = 950;
const TAGLIATELLE = 880;
const PASTA_DAY = 900;
const PASTA_OFFER_NAME = 'Nudeltag (erfunden)';

// Erfundene Person der Annahme und erfundener Inhaber; nur die Kennungen, keine Namen.
const STAFF = 'user:0a11ce00-0000-4000-8000-00000000a065';
const OWNER = 'user:0a11ce00-0000-4000-8000-00000000b065';
const asOwner = { role: 'owner', actor: OWNER } as const;
const asDesk = { role: 'annahme', actor: STAFF } as const;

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
  readonly pastaId: string;
  readonly pastaLarge: string;
  readonly spaghettiNormal: Dish;
  readonly spaghettiLarge: Dish;
  readonly penne: Dish;
  readonly tagliatelle: Dish;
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

  // Nudeln in „normal“ und „groß“; nur die Spaghetti gibt es in beiden Größen.
  const pastaId = await seedCategory(migrator, tenant.id, menuId, { name: 'Nudeln', sortOrder: 1 });
  await seedCategorySize(migrator, tenant.id, pastaId, { name: 'normal' });
  const pastaLarge = await seedCategorySize(migrator, tenant.id, pastaId, {
    name: 'groß',
    sortOrder: 1,
  });
  const pasta = async (itemName: string, itemNumber: string, price: number) => {
    const itemId = await seedItem(migrator, tenant.id, pastaId, { name: itemName, itemNumber });
    const variantId = await seedVariant(migrator, tenant.id, itemId, {
      name: 'normal',
      priceCents: price,
    });
    return { itemId, variantId };
  };
  const spaghettiNormal = await pasta('Spaghetti Probelauf (erfunden)', '30', PASTA_NORMAL);
  const spaghettiLarge = {
    itemId: spaghettiNormal.itemId,
    variantId: await seedVariant(migrator, tenant.id, spaghettiNormal.itemId, {
      name: 'groß',
      priceCents: PASTA_LARGE,
      sortOrder: 1,
    }),
  };
  const penne = await pasta('Penne Musterfall (erfunden)', '31', PENNE);
  const tagliatelle = await pasta('Tagliatelle Beispiel (erfunden)', '32', TAGLIATELLE);

  return {
    id: tenant.id,
    categoryId,
    size28,
    sun28: sun.small,
    sun32: sun.large,
    forest28: forest.small,
    fire28: fire.small,
    extraCheese,
    pastaId,
    pastaLarge,
    spaghettiNormal,
    spaghettiLarge,
    penne,
    tagliatelle,
  };
}

// „Pizzatag“: montags jede Pizza in 28 cm zu 7,00 €, außer der Feuerrot; für Lieferung, Abholung und Mitnahme.
function pizzaDayInput(shop: PizzaShop): CreateOfferInput {
  return {
    ...asOwner,
    name: OFFER_NAME,
    price_cents: PIZZA_DAY,
    weekdays: [MONDAY],
    order_types: ['delivery', 'pickup', 'takeaway'],
    active: true,
    selection: {
      mode: 'category',
      category_id: shop.categoryId,
      size_id: shop.size28,
      excluded_item_ids: [shop.fire28.itemId],
    },
    idempotency_key: `demo-angebot-${randomUUID()}`,
  };
}

// „Nudeltag“: dienstags Spaghetti nur in „groß“, Penne und Tagliatelle in jeder Größe, 9,00 €.
function pastaDayInput(shop: PizzaShop): CreateOfferInput {
  return {
    ...asOwner,
    name: PASTA_OFFER_NAME,
    price_cents: PASTA_DAY,
    weekdays: [TUESDAY],
    order_types: ['delivery', 'pickup', 'takeaway'],
    active: true,
    selection: {
      mode: 'items',
      items: [
        { item_id: shop.spaghettiLarge.itemId, size_id: shop.pastaLarge },
        { item_id: shop.penne.itemId, size_id: null },
        { item_id: shop.tagliatelle.itemId, size_id: null },
      ],
    },
    idempotency_key: `demo-angebot-${randomUUID()}`,
  };
}

// Feste Uhr der Pflege wie bei den Bestellungen: angelegt am Samstag vor der Woche der Bestellungen, gepflegt am
// Dienstagnachmittag nach den Bestellungen aus Abschnitt 37. Die Reihenfolge im Protokoll haengt nicht daran, sondern an
// dem Zeitpunkt, den die Datenbank beim Schreiben jedes Ereignisses vergibt.
const OFFERS_CREATED_AT = new Date('2026-11-14T09:00:00.000Z');
const OFFERS_MAINTAINED_AT = new Date('2026-11-17T15:00:00.000Z');

async function offerCommand(shop: PizzaShop, input: CreateOfferInput): Promise<CreateOfferResult> {
  return withTenant<CreateOfferResult>(shop.id, (tx) =>
    createOffer(tx, input, deps(OFFERS_CREATED_AT)),
  );
}

async function offerCount(shop: PizzaShop): Promise<number> {
  return withTenant(shop.id, async (tx) => {
    const res = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from offers where archived_at is null`,
    );
    return res.rows[0]?.n ?? -1;
  });
}

async function ownerOffers(shop: PizzaShop): Promise<OwnerOffersResponse> {
  return withTenant(shop.id, (tx) => readOwnerOffers(tx, OFFERS_MAINTAINED_AT));
}

type CreateOfferRejection = Exclude<CreateOfferResult, { readonly ok: true }>['error'];

// Was eine Ablehnung bedeutet, so wie der Inhaber es lesen soll. Jeder Code des Kerns hat einen Text; ein neuer Code
// oder ein Tippfehler faellt beim Uebersetzen auf.
const REJECTION_TEXT = {
  forbidden: 'nur der Inhaber darf Angebote anlegen',
  invalid_input: 'die Eingabe ist unvollständig oder ungültig',
  not_found: 'eine Kategorie, Größe oder ein Gericht gibt es nicht',
  no_items: 'die Liste enthält kein Gericht',
  idempotency_key_reused: 'dieselbe Anfrage-Kennung gehört schon zu einer anderen Eingabe',
  size_not_in_category: 'die gewählte Größe gehört nicht zu dieser Kategorie',
  size_not_priced: 'ein Gericht hat in der gewählten Größe keinen Preis',
  exclude_outside_category: 'ein ausgenommenes Gericht gehört nicht zu dieser Kategorie',
  overlapping_sizes:
    'ein Gericht steht zugleich mit „jede Größe“ und mit einer bestimmten Größe darin — welcher Preis gälte, wäre unklar',
  item_duplicate: 'ein Gericht steht zweimal darin',
  no_days: 'es gilt an keinem Tag: weder ein Wochentag noch Feiertage',
} as const satisfies Record<CreateOfferRejection, string>;

function rejectionText(result: CreateOfferResult): string {
  if (result.ok) return 'unerwartet angenommen';
  return `abgelehnt — ${REJECTION_TEXT[result.error]}`;
}

const WEEKDAY_TEXT = [
  'sonntags',
  'montags',
  'dienstags',
  'mittwochs',
  'donnerstags',
  'freitags',
  'samstags',
] as const;

function weekdayText(weekdays: readonly number[]): string {
  return weekdays.map((day) => WEEKDAY_TEXT[day] ?? '?').join(', ');
}

// Was der Inhaber-Liste nach nicht mehr stimmt, in Alltagssprache; jede Art hat einen Text.
const PROBLEM_TEXT = {
  size_archived: 'eine Größe darin steht nicht mehr auf der Karte',
  category_archived: 'die Kategorie steht nicht mehr auf der Karte',
  item_archived: 'ein Gericht darin steht nicht mehr auf der Karte',
  no_effective_item: 'es trifft heute kein Gericht der Karte',
  never_cheaper: 'es ist für kein Gericht günstiger als die Karte',
  invalid_offer: 'es lässt sich nicht mehr lesen',
  size_not_in_item_category: 'ein Gericht wurde in eine andere Kategorie verschoben',
  no_upcoming_holiday: 'es gilt nur an Feiertagen, aber es ist keiner mehr eingetragen',
} as const satisfies Record<OwnerOfferProblem, string>;

// Protokollzeilen im Wortlaut der App (Inhaber-Protokoll), hier nachgebildet, weil die Vorfuehrung die App nicht
// einbindet.
type OfferChange = Extract<OwnerLogChange, { readonly type: `menu_offer.${string}` }>;
type OfferUpdated = Extract<OwnerLogChange, { readonly type: 'menu_offer.updated' }>;

function isOfferChange(change: OwnerLogChange): change is OfferChange {
  return change.type.startsWith('menu_offer.');
}

const WEEKDAY_NAME = [
  'Sonntag',
  'Montag',
  'Dienstag',
  'Mittwoch',
  'Donnerstag',
  'Freitag',
  'Samstag',
] as const;

const ORDER_TYPE_LABEL = {
  delivery: 'Lieferung',
  pickup: 'Abholung',
  takeaway: 'Mitnehmen',
} as const satisfies Record<OrderType, string>;

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function listText(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} und ${parts.at(-1) ?? ''}`;
}

// Montag zuerst; alle sieben heißen „täglich“, ein einzelner „nur montags“.
function offerDaysText(weekdays: readonly number[]): string {
  if (weekdays.length === 7) return 'täglich';
  const names = [...weekdays]
    .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
    .map((day) => WEEKDAY_NAME[day] ?? '?');
  const [only] = names;
  if (names.length === 1 && only !== undefined) return `nur ${only.toLowerCase()}s`;
  return `Tage ${listText(names)}`;
}

function offerOrderTypesText(types: readonly OrderType[]): string {
  if (types.length === Object.keys(ORDER_TYPE_LABEL).length) return 'für alle Bestellarten';
  return `für ${listText(types.map((type) => ORDER_TYPE_LABEL[type]))}`;
}

function offerUpdateParts(change: OfferUpdated): readonly string[] {
  const dishes = (n: number, done: string): string[] =>
    n === 0 ? [] : [`${counted(n, 'Gericht', 'Gerichte')} ${done}`];
  const exceptions = (n: number, done: string): string[] =>
    n === 0 ? [] : [`${counted(n, 'Ausnahme', 'Ausnahmen')} ${done}`];
  return [
    ...(change.name_changed ? ['umbenannt'] : []),
    ...(change.price === undefined
      ? []
      : [`Preis ${euro(change.price.from_cents)} → ${euro(change.price.to_cents)}`]),
    ...(change.weekdays === undefined ? [] : [offerDaysText(change.weekdays.to)]),
    ...(change.order_types === undefined ? [] : [offerOrderTypesText(change.order_types.to)]),
    ...dishes(change.dishes_added, 'hinzugefügt'),
    ...dishes(change.dishes_removed, 'entfernt'),
    ...(change.dishes_resized === 0
      ? []
      : [`Größen bei ${counted(change.dishes_resized, 'Gericht', 'Gerichten')} geändert`]),
    ...exceptions(change.exceptions_added, 'hinzugefügt'),
    ...exceptions(change.exceptions_removed, 'zurückgenommen'),
  ];
}

// Eine Zeile des Inhaber-Protokolls zu einem Angebot; der Name ist der heutige aus den Stammdaten.
function offerLogLine(change: OfferChange): string {
  const offer = change.offer === null ? 'Ein Angebot' : `Angebot ${change.offer}`;
  switch (change.type) {
    case 'menu_offer.created':
      return `${offer} angelegt: ${euro(change.price_cents)}`;
    case 'menu_offer.updated': {
      const parts = offerUpdateParts(change);
      return parts.length === 0 ? `${offer} geändert` : `${offer} geändert: ${parts.join(', ')}`;
    }
    case 'menu_offer.active_changed':
      return `${offer} ${change.active ? 'eingeschaltet' : 'ausgeschaltet'}`;
    case 'menu_offer.archived':
      return `${offer} entfernt`;
  }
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

// Abschnitt 36: Der Inhaber legt die Angebote an; was nicht stimmt, wird abgelehnt, ohne dass etwas entsteht.
async function demoCreateOffers(ui: DemoUi, shop: PizzaShop): Promise<string> {
  ui.heading(
    36,
    'Angebote anlegen: der Inhaber legt „Pizzatag“ und „Nudeltag“ selbst an',
    'Ein Restaurant möchte montags jede Pizza in 28 cm für 7,00 € anbieten — außer der Pizza Feuerrot (Nr. 21) —, und dienstags einzelne Nudelgerichte für 9,00 €. Der Inhaber legt beides selbst an. flovu prüft dabei, ob alles zur Karte passt, und lehnt Unklares mit einer verständlichen Begründung ab. Die Annahme darf keine Angebote anlegen.',
  );
  ui.print(
    `\n   Restaurant ${shop.id.slice(0, 8)}… angelegt. Karte „Pizza“ (Kartenpreise 28 cm / 32 cm):` +
      `\n       Nr. 10 Pizza Sonnenschein ${euro(SUN_28)} / ${euro(SUN_32)}, extra Käse auf 28 cm ${euro(EXTRA_CHEESE_28)}` +
      `\n       Nr. 12 Pizza Waldpilz ${euro(FOREST_28)} / ${euro(FOREST_32)}` +
      `\n       Nr. 21 Pizza Feuerrot ${euro(FIRE_28)} / ${euro(FIRE_32)}` +
      `\n   Karte „Nudeln“ (Kartenpreise normal / groß):` +
      `\n       Nr. 30 Spaghetti Probelauf ${euro(PASTA_NORMAL)} / ${euro(PASTA_LARGE)}` +
      `\n       Nr. 31 Penne Musterfall ${euro(PENNE)} (nur normal)` +
      `\n       Nr. 32 Tagliatelle Beispiel ${euro(TAGLIATELLE)} (nur normal)`,
  );

  ui.print(
    `\n   (a) Der Inhaber legt „${OFFER_NAME}“ an: montags, alle Pizzen in 28 cm außer Nr. 21, ${euro(PIZZA_DAY)}, für Lieferung, Abholung und Mitnahme.`,
  );
  const pizzaDay = await offerCommand(shop, pizzaDayInput(shop));
  if (!pizzaDay.ok) throw new Error(`Pizzatag nicht angelegt (${pizzaDay.error})`);
  ui.check(pizzaDay.ok, `„${OFFER_NAME}“ ist angelegt`);

  ui.print(
    `\n   (b) Der Inhaber legt „${PASTA_OFFER_NAME}“ als Liste einzelner Gerichte an: ${weekdayText([TUESDAY])}, Spaghetti nur in „groß“, Penne und Tagliatelle in jeder Größe, ${euro(PASTA_DAY)}.`,
  );
  const pastaInput = pastaDayInput(shop);
  const pastaDay = await offerCommand(shop, pastaInput);
  if (!pastaDay.ok) throw new Error(`Nudeltag nicht angelegt (${pastaDay.error})`);
  ui.check(pastaDay.ok, `„${PASTA_OFFER_NAME}“ ist angelegt`);
  ui.print('       Dienstag 12:00 — Spaghetti groß und Spaghetti normal zum Abholen:');
  const pastaOrder = await create(
    shop,
    pickup([one(shop.spaghettiLarge), one(shop.spaghettiNormal)]),
    TUESDAY_NOON,
  );
  const pastaLines = await storedLines(shop, pastaOrder);
  printLines(ui, pastaLines);
  ui.check(
    pastaLines[0]?.unit_price_cents === PASTA_DAY &&
      pastaLines[1]?.unit_price_cents === PASTA_NORMAL &&
      pastaLines[1]?.offer_name_snapshot === null,
    `Spaghetti groß kostet ${euro(PASTA_DAY)} statt ${euro(PASTA_LARGE)}; Spaghetti normal bleibt bei ${euro(PASTA_NORMAL)}, weil nur „groß“ im Angebot ist`,
  );

  ui.print('\n   (c) Die Annahme versucht, selbst ein Angebot anzulegen:');
  const byDesk = await offerCommand(shop, { ...pizzaDayInput(shop), ...asDesk });
  ui.print(`       Antwort: ${rejectionText(byDesk)}`);
  ui.check(
    !byDesk.ok && byDesk.error === 'forbidden' && (await offerCount(shop)) === 2,
    'Die Annahme darf kein Angebot anlegen; es entsteht keins',
  );

  ui.print('\n   (d) Zwei falsche Eingaben:');
  const overlapping = await offerCommand(shop, {
    ...pastaDayInput(shop),
    selection: {
      mode: 'items',
      items: [
        { item_id: shop.spaghettiLarge.itemId, size_id: null },
        { item_id: shop.spaghettiLarge.itemId, size_id: shop.pastaLarge },
      ],
    },
  });
  ui.print(
    `       Spaghetti einmal mit „jede Größe“ und einmal mit „groß“: ${rejectionText(overlapping)}`,
  );
  const wrongSize = await offerCommand(shop, {
    ...pizzaDayInput(shop),
    selection: {
      mode: 'category',
      category_id: shop.categoryId,
      size_id: shop.pastaLarge,
      excluded_item_ids: [],
    },
  });
  ui.print(
    `       Kategorie Pizza in der Größe „groß“ (eine Größe der Nudeln): ${rejectionText(wrongSize)}`,
  );
  ui.check(
    !overlapping.ok &&
      overlapping.error === 'overlapping_sizes' &&
      !wrongSize.ok &&
      wrongSize.error === 'size_not_in_category' &&
      (await offerCount(shop)) === 2,
    'Beide Eingaben werden mit Grund abgelehnt; es entsteht kein Angebot',
  );

  ui.print(
    '\n   (e) Dieselbe Anfrage kommt zweimal an (gleicher Schlüssel, etwa nach einem Funkloch):',
  );
  const repeated = await offerCommand(shop, pastaInput);
  ui.check(
    repeated.ok && repeated.offerId === pastaDay.offerId && (await offerCount(shop)) === 2,
    'Es bleibt bei einem „Nudeltag“; die Wiederholung bekommt dasselbe Angebot zurück',
  );
  return pizzaDay.offerId;
}

// Abschnitt 37: Ein Tagespreis gilt am richtigen Tag (Montag/Dienstag, nach Mitternacht, Vorbestellung, Aenderung,
// zweites Restaurant). Gibt die Montags-Bestellung aus (1) und ihre Zeilen zurueck, damit spaeter gezeigt werden kann,
// dass sie bleibt, wie sie ist.
async function demoPizzaDay(
  migrator: Migrator,
  ui: DemoUi,
  shop: PizzaShop,
): Promise<{ readonly mondayOrder: string; readonly mondayLines: readonly StoredLine[] }> {
  ui.heading(
    37,
    'Pizzatag: ein Tagespreis gilt am richtigen Tag von selbst',
    'Niemand in der Annahme ändert für den Pizzatag einen Preis: flovu rechnet ihn selbst, und zwar für den Tag, an dem das Essen rausgeht. Ein Tag dauert dabei bis 04:00 nachts. Auf der Bestellung steht später, welches Angebot galt und was die Pizza laut Karte gekostet hätte.',
  );
  ui.print(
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

  return { mondayOrder, mondayLines };
}

// Einzelpreis einer neuen Montags-Abholung mit genau einem Gericht.
async function mondayUnitPrice(
  ui: DemoUi,
  shop: PizzaShop,
  dish: Dish,
): Promise<StoredLine | undefined> {
  const orderId = await create(shop, pickup([one(dish)]), MONDAY_NOON);
  const lines = await storedLines(shop, orderId);
  printLines(ui, lines);
  return lines[0];
}

// Abschnitt 38: Der Inhaber pflegt die Angebote — aendern, Liste mit Hinweisen, aus- und einschalten, entfernen — und
// das Protokoll zeigt, wer was getan hat, mit dem Angebotsnamen aus den Stammdaten statt aus dem Ereignis.
async function demoMaintainOffers(
  ui: DemoUi,
  shop: PizzaShop,
  pizzaDayId: string,
  monday: { readonly mondayOrder: string; readonly mondayLines: readonly StoredLine[] },
): Promise<void> {
  ui.heading(
    38,
    'Angebote pflegen: ändern, Hinweise lesen, aus- und einschalten, entfernen',
    'Der Inhaber senkt den Preis des Pizzatags und nimmt eine zweite Pizza aus. Neue Bestellungen rechnen sofort mit dem neuen Stand, alte bleiben, wie sie waren. Die Liste der Angebote zeigt, wo ein Angebot nicht günstiger ist als die Karte und welches Angebot nach einer Kartenänderung repariert werden sollte. Ausschalten, Einschalten und Entfernen wirken auf die nächste Bestellung; das Protokoll hält jeden Schritt fest.',
  );
  const twoSun = [one(shop.sun28, 2)];

  // (1) Aendern: Preis und eine zweite Ausnahme
  ui.print(
    `\n   (1) Der Inhaber ändert den Pizzatag: ${euro(PIZZA_DAY)} → ${euro(PIZZA_DAY_LATER)}, dazu ist jetzt auch die Pizza Waldpilz (Nr. 12) ausgenommen.`,
  );
  const changed = await withTenant(shop.id, (tx) =>
    updateOffer(
      tx,
      {
        ...asOwner,
        offer_id: pizzaDayId,
        price_cents: PIZZA_DAY_LATER,
        add_excluded_item_ids: [shop.forest28.itemId],
        idempotency_key: `demo-angebot-aendern-${randomUUID()}`,
      },
      deps(OFFERS_MAINTAINED_AT),
    ),
  );
  ui.check(changed.ok && changed.changed, 'Die Änderung ist gespeichert');
  ui.print('       Neue Bestellung Montag 12:00 — Pizza Sonnenschein 28 cm:');
  const sunAfter = await mondayUnitPrice(ui, shop, shop.sun28);
  ui.check(
    sunAfter?.unit_price_cents === PIZZA_DAY_LATER && sunAfter.offer_name_snapshot === OFFER_NAME,
    `Pizza Sonnenschein 28 cm kostet jetzt ${euro(PIZZA_DAY_LATER)}`,
  );
  ui.print('       Neue Bestellung Montag 12:00 — Pizza Waldpilz 28 cm:');
  const forestAfter = await mondayUnitPrice(ui, shop, shop.forest28);
  ui.check(
    forestAfter?.unit_price_cents === FOREST_28 && forestAfter.offer_name_snapshot === null,
    `Die neu ausgenommene Pizza Waldpilz kostet den Kartenpreis ${euro(FOREST_28)}`,
  );
  const oldAfterChange = await storedLines(shop, monday.mondayOrder);
  ui.print('       Die alte Montags-Bestellung aus Abschnitt 37 (1):');
  printLines(ui, oldAfterChange);
  ui.check(
    JSON.stringify(oldAfterChange) === JSON.stringify(monday.mondayLines) &&
      oldAfterChange[0]?.unit_price_cents === PIZZA_DAY,
    `Die alte Bestellung bleibt bei ${euro(PIZZA_DAY)} je Pizza`,
  );

  // (2) Die Liste der Angebote mit ihren Hinweisen
  ui.print('\n   (2) Die Liste der Angebote, wie der Inhaber sie sieht:');
  const listed = await ownerOffers(shop);
  for (const offer of listed.offers) {
    const notCheaper = offer.not_cheaper_items.map((dish) =>
      dish.item_number === null ? dish.name : `Nr. ${dish.item_number} ${dish.name}`,
    );
    ui.print(
      `       ${offer.name}: ${euro(offer.price_cents)}, ${weekdayText(offer.weekdays)}, ${offer.active ? 'eingeschaltet' : 'ausgeschaltet'}, trifft ${counted(offer.matched_item_count, 'Gericht', 'Gerichte')}` +
        (notCheaper.length === 0
          ? ''
          : ` — Hinweis: nicht günstiger als die Karte bei ${notCheaper.join(', ')}`),
    );
  }
  const pizzaListed = listed.offers.find((o) => o.id === pizzaDayId);
  const pastaListed = listed.offers.find((o) => o.name === PASTA_OFFER_NAME);
  ui.check(
    listed.offers.map((o) => o.name).join(' | ') === `${PASTA_OFFER_NAME} | ${OFFER_NAME}` &&
      pizzaListed?.price_cents === PIZZA_DAY_LATER &&
      pizzaListed.entries.filter((e) => e.role === 'exclude').length === 2,
    `Die Liste zeigt beide Angebote; der Pizzatag mit ${euro(PIZZA_DAY_LATER)} und zwei Ausnahmen`,
  );
  ui.check(
    pastaListed !== undefined &&
      pastaListed.not_cheaper_items.length === 1 &&
      pastaListed.not_cheaper_items[0]?.id === shop.tagliatelle.itemId &&
      pastaListed.not_cheaper_items[0].item_number === '32' &&
      listed.incomplete.length === 0,
    `Beim Nudeltag steht der Hinweis: Die Tagliatelle (${euro(TAGLIATELLE)}) ist für ${euro(PASTA_DAY)} nicht günstiger — dort wirkt das Angebot nicht`,
  );

  ui.print('       Der Inhaber nimmt die Nudel-Größe „groß“ von der Karte. Danach:');
  const removed = await withTenant(shop.id, (tx) =>
    removeCategorySize(tx, { ...asOwner, size_id: shop.pastaLarge }, deps(OFFERS_MAINTAINED_AT)),
  );
  if (!removed.ok) throw new Error(`Größe nicht entfernt (${removed.error})`);
  const afterSize = await ownerOffers(shop);
  for (const issue of afterSize.incomplete) {
    const name = afterSize.offers.find((o) => o.id === issue.offer_id)?.name ?? '(unbekannt)';
    ui.print(`       Unvollständig: ${name} — ${PROBLEM_TEXT[issue.problem]}`);
  }
  ui.check(
    afterSize.incomplete.length === 1 &&
      afterSize.incomplete[0]?.offer_id === pastaListed?.id &&
      afterSize.incomplete[0]?.problem === 'size_archived',
    'Der Nudeltag erscheint als unvollständig: Die Größe „groß“ steht nicht mehr auf der Karte',
  );

  // (3) Ausschalten: neue Bestellungen zahlen den Kartenpreis, alte bleiben, wie sie sind
  ui.print(
    '\n   (3) Das Restaurant schaltet den Pizzatag aus; danach eine neue Bestellung am Montag 12:00:',
  );
  const off = await withTenant(shop.id, (tx) =>
    setOfferActive(
      tx,
      { ...asOwner, offer_id: pizzaDayId, active: false },
      deps(OFFERS_MAINTAINED_AT),
    ),
  );
  if (!off.ok || !off.changed) throw new Error('Pizzatag nicht ausgeschaltet');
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
  ui.print('       Die alte Montags-Bestellung aus Abschnitt 37 (1):');
  const oldLines = await storedLines(shop, monday.mondayOrder);
  const oldHead = await storedOrder(shop, monday.mondayOrder);
  printLines(ui, oldLines);
  ui.check(
    JSON.stringify(oldLines) === JSON.stringify(monday.mondayLines) &&
      oldHead.total_cents === 2 * PIZZA_DAY &&
      oldHead.current_revision === 1,
    `Die alte Bestellung steht unverändert da: ${euro(2 * PIZZA_DAY)}, mit Angebotsname und Kartenpreis`,
  );

  // (4) Wieder einschalten
  ui.print(
    '\n   (4) Der Inhaber schaltet den Pizzatag wieder ein; neue Bestellung am Montag 12:00:',
  );
  const on = await withTenant(shop.id, (tx) =>
    setOfferActive(
      tx,
      { ...asOwner, offer_id: pizzaDayId, active: true },
      deps(OFFERS_MAINTAINED_AT),
    ),
  );
  if (!on.ok || !on.changed) throw new Error('Pizzatag nicht eingeschaltet');
  const sunOn = await mondayUnitPrice(ui, shop, shop.sun28);
  ui.check(
    sunOn?.unit_price_cents === PIZZA_DAY_LATER,
    `Wieder eingeschaltet: Pizza Sonnenschein 28 cm kostet ${euro(PIZZA_DAY_LATER)}`,
  );

  // (5) Entfernen
  ui.print('\n   (5) Der Inhaber entfernt den Pizzatag; neue Bestellung am Montag 12:00:');
  const gone = await withTenant(shop.id, (tx) =>
    archiveOffer(tx, { ...asOwner, offer_id: pizzaDayId }, deps(OFFERS_MAINTAINED_AT)),
  );
  if (!gone.ok || !gone.changed) throw new Error('Pizzatag nicht entfernt');
  const sunGone = await mondayUnitPrice(ui, shop, shop.sun28);
  const afterGone = await ownerOffers(shop);
  ui.check(
    sunGone?.unit_price_cents === SUN_28 &&
      sunGone.offer_name_snapshot === null &&
      !afterGone.offers.some((o) => o.id === pizzaDayId),
    `Entfernt: Pizza Sonnenschein 28 cm kostet wieder ${euro(SUN_28)}, und der Pizzatag steht nicht mehr in der Liste`,
  );

  // (6) Das Protokoll des Inhabers
  ui.print('\n   (6) Das Protokoll des Inhabers zu den Angeboten (älteste Zeile zuerst):');
  const log = await withTenant(shop.id, (tx) => readOwnerLog(tx, { area: 'menu', limit: 50 }));
  const offerChanges = [...log.page.entries]
    .reverse()
    .map((entry) => entry.change)
    .filter(isOfferChange);
  const offerLines = offerChanges.map(offerLogLine);
  for (const line of offerLines) ui.print(`       ${line}`);
  // Geprueft wird, was der Kern liefert, nicht der Text der Vorfuehrung: Art, Name und Werte jedes Eintrags.
  const pizzaChanges = offerChanges.filter((change) => change.offer === OFFER_NAME);
  const expected: readonly OwnerLogChange[] = [
    { type: 'menu_offer.created', offer: OFFER_NAME, price_cents: PIZZA_DAY },
    {
      type: 'menu_offer.updated',
      offer: OFFER_NAME,
      name_changed: false,
      price: { from_cents: PIZZA_DAY, to_cents: PIZZA_DAY_LATER },
      dishes_added: 0,
      dishes_removed: 0,
      dishes_resized: 0,
      exceptions_added: 1,
      exceptions_removed: 0,
    },
    { type: 'menu_offer.active_changed', offer: OFFER_NAME, active: false },
    { type: 'menu_offer.active_changed', offer: OFFER_NAME, active: true },
    { type: 'menu_offer.archived', offer: OFFER_NAME },
  ];
  ui.check(
    isDeepStrictEqual(pizzaChanges, expected),
    `Das Protokoll liefert zum Pizzatag in dieser Reihenfolge: angelegt zu ${euro(PIZZA_DAY)}, Preis ${euro(PIZZA_DAY)} → ${euro(PIZZA_DAY_LATER)} mit einer Ausnahme mehr, aus, ein, entfernt — jeweils mit dem Namen „${OFFER_NAME}“`,
  );
  const stored = await withTenant(shop.id, async (tx) => {
    const res = await tx.execute<{ payload: string }>(
      sql`select payload::text as payload from order_events where type like 'menu_offer.%'`,
    );
    return res.rows.map((row) => row.payload);
  });
  ui.print(
    `       Gespeichert sind ${stored.length} Ereignisse zu Angeboten; darin stehen nur Kennungen und Zahlen.`,
  );
  ui.check(
    stored.length === offerLines.length &&
      stored.every((payload) => !payload.includes('Pizzatag') && !payload.includes('Nudeltag')),
    'Die gespeicherten Ereignisse enthalten keinen Angebotsnamen; den Namen holt das Protokoll beim Lesen',
  );
}

// Wie die Bon-Zeile des Angebots auf dem Erstdruck steht, aus derselben Funktion, die der Drucker bekommt.
async function receiptOfferLines(shop: PizzaShop, detail: OrderDetail): Promise<readonly string[]> {
  const restaurant = await withTenant(shop.id, (tx) => readTenantProfile(tx));
  const texts = renderReceipt({
    order: detail,
    restaurant,
    bon_type: 'initial',
    copy: 'single',
  }).flatMap((line) => (line.kind === 'text' ? [line.text] : []));
  const start = texts.findIndex((text) => text.trimStart().startsWith('Angebot '));
  if (start === -1) return [];
  // Ein langer Name bricht um; die Folgezeilen stehen tiefer eingerueckt unter dem Text nach „Angebot“.
  const hangingIndent = (texts[start] ?? '').indexOf('Angebot ') + 'Angebot '.length;
  const block = [texts[start] ?? ''];
  for (const text of texts.slice(start + 1)) {
    if (!text.startsWith(' '.repeat(hangingIndent))) break;
    block.push(text);
  }
  return block;
}

// Abschnitt 39: Das Angebot an der Position, wie Annahme, Detail und Bon es zeigen, und der Hinweis „Gilt heute nicht“
// in der Liste des Inhabers. Eigenes Restaurant, feste Uhr am Montagmittag.
async function demoOfferOnLines(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    39,
    'Angebot an der Position: Vorschau, Bestellung und Bon nennen dasselbe',
    'An jeder Position steht, welches Angebot den Preis bestimmt, mit Angebotspreis und Kartenpreis je Stück. Das kommt vom Server, die Annahme rechnet nichts. Die Liste des Inhabers sagt, wenn ein Angebot heute nicht gilt.',
  );
  const shop = await seedPizzaShop(migrator, 'Pizzeria Angebotszeile (erfunden)');
  const created = await offerCommand(shop, pizzaDayInput(shop));
  const pasta = await offerCommand(shop, pastaDayInput(shop));
  ui.check(
    created.ok && pasta.ok,
    `„${OFFER_NAME}“ (montags) und „${PASTA_OFFER_NAME}“ (dienstags) sind angelegt`,
  );

  ui.print('\n   Montag 12:00 — 2 × Pizza Sonnenschein 28 cm zum Abholen:');
  const twoSun = [one(shop.sun28, 2)];
  const preview = await withTenant(shop.id, (tx) =>
    previewOrder(tx, { order_type: 'pickup', items: twoSun }, MONDAY_NOON),
  );
  const previewLine = preview.quote.goods.ok ? preview.quote.goods.lines[0] : undefined;
  const previewOffer = previewLine?.offer ?? null;
  ui.print(
    `       Vorschau-Zeile: ${previewLine?.quantity ?? 0} × zu ${euroOrNone(previewLine?.unit_price_cents)}, ` +
      `${previewOffer === null ? 'kein Angebot' : `Angebot „${previewOffer.name}“, Karte je ${euro(previewOffer.list_price_cents)}`}`,
  );
  ui.check(
    previewLine?.unit_price_cents === PIZZA_DAY &&
      previewOffer?.name === OFFER_NAME &&
      previewOffer.list_price_cents === SUN_28,
    `Die Vorschau nennt an der Zeile „${OFFER_NAME}“ zu ${euro(PIZZA_DAY)} statt ${euro(SUN_28)}`,
  );

  const orderId = await create(shop, pickup(twoSun), MONDAY_NOON);
  const read = await withTenant(shop.id, (tx) => readOrderDetail(tx, orderId));
  if (!read.ok) throw new Error('Bestellung nicht lesbar');
  const position = read.detail.positions[0];
  ui.print(
    `       Detail-Zeile: ${position?.quantity ?? 0} × zu ${euroOrNone(position?.unit_price_cents)} = ` +
      `${euroOrNone(position?.line_total_cents)}, ${position?.offer === null || position === undefined ? 'kein Angebot' : `Angebot „${position.offer.name}“, Karte je ${euro(position.offer.list_price_cents)}`}`,
  );
  ui.check(
    isDeepStrictEqual(position?.offer ?? null, previewOffer) && previewOffer !== null,
    'Die angelegte Bestellung nennt dasselbe Angebot wie die Vorschau, mit derselben Angebots-ID',
  );

  const bon = await receiptOfferLines(shop, read.detail);
  ui.print('       Bon unter der Pizza (48 Zeichen breit):');
  for (const text of bon) ui.print(`       |${text}`);
  const joined = bon.map((text) => text.trim()).join(' ');
  ui.check(
    joined === `Angebot ${OFFER_NAME} (Karte je ${euro(SUN_28)})` &&
      bon.every((text) => text.length <= 48) &&
      bon.some((text) => text.includes(`(Karte je ${euro(SUN_28)})`)),
    'Der Bon nennt unter der Pizza das Angebot und den Kartenpreis je Stück, ohne den Preis zu trennen',
  );

  const owner = await withTenant(shop.id, (tx) => readOwnerOffers(tx, MONDAY_NOON));
  ui.print('\n   Liste der Angebote am Montag 12:00:');
  for (const offer of owner.offers) {
    ui.print(
      `       ${offer.name}: ${weekdayText(offer.weekdays)}${offer.active && !offer.applies_today ? ' · Gilt heute nicht' : ''}`,
    );
  }
  const today = new Map(owner.offers.map((offer) => [offer.name, offer.applies_today]));
  ui.check(
    today.get(OFFER_NAME) === true && today.get(PASTA_OFFER_NAME) === false,
    `Am Montag gilt „${OFFER_NAME}“; „${PASTA_OFFER_NAME}“ (dienstags) gilt heute nicht — das sagt der Server`,
  );
}

// Abschnitt 40: Der Inhaber traegt einen Feiertag ein und legt „Sonntag und Feiertag“ an, beides ueber die Befehle des
// Kerns. Eine Vorbestellung fuer den Feiertag bekommt den Angebotspreis; nach dem Entfernen des Feiertags rechnet eine
// neue Vorschau wieder zum Kartenpreis, die angelegte Bestellung behaelt ihren. Ein Angebot nur fuer Feiertage ohne
// kommenden Eintrag nennt die Liste des Inhabers. Uhr: Sonntag 12:00, der Feiertag ist der Mittwoch danach.
const HOLIDAY_DATE = '2026-11-18';
const HOLIDAY_PRICE = 800;
const HOLIDAY_OFFER_NAME = 'Sonntags- und Feiertagspreis (erfunden)';
const HOLIDAY_ONLY_NAME = 'Nur-Feiertag (erfunden)';

function holidayOfferInput(
  shop: PizzaShop,
  owner: string,
  name: string,
  weekdays: readonly number[],
): CreateOfferInput {
  return {
    role: 'owner',
    actor: owner,
    name,
    price_cents: HOLIDAY_PRICE,
    weekdays,
    holidays: true,
    order_types: ['delivery', 'pickup', 'takeaway'],
    active: true,
    selection: {
      mode: 'category',
      category_id: shop.categoryId,
      size_id: shop.size28,
      excluded_item_ids: [],
    },
    idempotency_key: `demo-feiertag-${randomUUID()}`,
  };
}

// Vorschau einer Abholung von einer Pizza Sonnenschein 28 cm fuer den Feiertag 12:00, am Sonntag davor.
async function holidayPreviewUnit(shop: PizzaShop): Promise<number | undefined> {
  const preview = await withTenant(shop.id, (tx) =>
    previewOrder(
      tx,
      {
        order_type: 'pickup',
        items: [one(shop.sun28)],
        requested_time: { date: HOLIDAY_DATE, time: '12:00' },
      },
      SUNDAY_NOON,
    ),
  );
  return preview.quote.goods.ok ? preview.quote.goods.lines[0]?.unit_price_cents : undefined;
}

async function demoHoliday(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    40,
    'Feiertag: ein Sonntagsangebot gilt auch am eingetragenen Feiertag',
    'Der Inhaber trägt Feiertage auf der Seite der Angebote als Datum ein. Ein Angebot für „Sonntag und Feiertag“ gilt dann auch an diesem Tag, gleich welcher Wochentag es ist. Es zählt der Betriebstag der Bestellung, auch bei einer Vorbestellung. Angelegte Bestellungen behalten ihren Preis, wenn der Feiertag später entfernt wird.',
  );
  const shop = await seedPizzaShop(migrator, 'Pizzeria Feiertag (erfunden)');
  // Ein Feiertag nennt, wer ihn eingetragen hat; dafuer braucht der Inhaber hier eine Person im Restaurant.
  const owner = `user:${await seedUser(migrator, shop.id, { role: 'owner', pinHash: null })}`;
  const sessionOwner = { role: 'owner', actor: owner } as const;
  const deps = { now: (): Date => SUNDAY_NOON, newId: (): string => randomUUID() };

  const added = await withTenant(shop.id, (tx) =>
    addOfferHoliday(
      tx,
      {
        ...sessionOwner,
        holiday_date: HOLIDAY_DATE,
        label: 'Feiertag (erfunden)',
        idempotency_key: `demo-feiertag-${randomUUID()}`,
      },
      deps,
    ),
  );
  const created = await withTenant(shop.id, (tx) =>
    createOffer(tx, holidayOfferInput(shop, owner, HOLIDAY_OFFER_NAME, [0]), deps),
  );
  ui.check(
    added.ok && created.ok,
    `Feiertag Mittwoch ${germanDate(HOLIDAY_DATE)} eingetragen; „${HOLIDAY_OFFER_NAME}“ (sonntags und an Feiertagen, Pizza 28 cm ${euro(HOLIDAY_PRICE)}) angelegt`,
  );
  if (!added.ok) return;

  ui.print(
    `\n   Sonntag 12:00 — Vorbestellung zum Abholen für Mittwoch ${germanDate(HOLIDAY_DATE)} 12:00:`,
  );
  const before = await holidayPreviewUnit(shop);
  const preorder = await unitPriceOfSingle(ui, shop, SUNDAY_NOON, {
    date: HOLIDAY_DATE,
    time: '12:00',
  });
  ui.check(
    before === HOLIDAY_PRICE && preorder.unit === HOLIDAY_PRICE,
    `Vorschau und Vorbestellung für den Feiertag kosten ${euro(HOLIDAY_PRICE)} statt ${euro(SUN_28)}`,
  );

  const removed = await withTenant(shop.id, (tx) =>
    removeOfferHoliday(tx, { ...sessionOwner, holiday_id: added.holidayId }, deps),
  );
  const after = await holidayPreviewUnit(shop);
  const kept = await storedLines(shop, preorder.orderId);
  ui.print(
    '\n   Feiertag entfernt — neue Vorschau für denselben Tag, dazu die schon angelegte Bestellung:',
  );
  printLines(ui, kept);
  ui.check(
    removed.ok &&
      removed.changed &&
      after === SUN_28 &&
      kept[0]?.unit_price_cents === HOLIDAY_PRICE,
    `Ohne Feiertag rechnet die Vorschau wieder ${euro(SUN_28)}; die angelegte Vorbestellung behält ${euro(HOLIDAY_PRICE)}`,
  );

  await demoHolidayOnlyHint(ui, shop, owner, deps);
}

// Ein Angebot nur fuer Feiertage gilt an keinem Tag, solange keiner kommt: Die Liste des Inhabers sagt es.
async function demoHolidayOnlyHint(
  ui: DemoUi,
  shop: PizzaShop,
  owner: string,
  deps: { readonly now: () => Date; readonly newId: () => string },
): Promise<void> {
  const holidayOnly = await withTenant(shop.id, (tx) =>
    createOffer(tx, holidayOfferInput(shop, owner, HOLIDAY_ONLY_NAME, []), deps),
  );
  const read = await withTenant(shop.id, (tx) => readOwnerOffers(tx, SUNDAY_NOON));
  const hints = read.incomplete.filter((issue) => issue.problem === 'no_upcoming_holiday');
  ui.print(
    `\n   „${HOLIDAY_ONLY_NAME}“ angelegt (nur an Feiertagen); kommende Feiertage: ${read.upcoming_holidays.length}`,
  );
  for (const hint of hints) {
    const offer = read.offers.find((o) => o.id === hint.offer_id);
    ui.print(`       ${offer?.name ?? '?'}: ${PROBLEM_TEXT[hint.problem]}`);
  }
  ui.check(
    holidayOnly.ok &&
      read.upcoming_holidays.length === 0 &&
      isDeepStrictEqual(
        hints.map((hint) => hint.offer_id),
        [holidayOnly.offerId],
      ),
    'Die Liste nennt nur das Angebot, das allein an Feiertagen gilt und für das keiner mehr eingetragen ist',
  );
}

export async function demoOffers(migrator: Migrator, ui: DemoUi): Promise<void> {
  const shop = await seedPizzaShop(migrator, 'Pizzeria Pizzatag (erfunden)');
  const pizzaDayId = await demoCreateOffers(ui, shop);
  const monday = await demoPizzaDay(migrator, ui, shop);
  await demoMaintainOffers(ui, shop, pizzaDayId, monday);
  await demoOfferOnLines(migrator, ui);
  await demoHoliday(migrator, ui);
  await demoCombos(migrator, ui);
}
