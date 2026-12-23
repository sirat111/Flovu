import {
  checkDeliveryAddress,
  checkMenuItem,
  checkOpeningState,
  checkOrderQuote,
  findKnownCustomer,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { importStreets } from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedDeliveryZone,
  seedIngredient,
  seedOption,
  seedOptionVariantPrice,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Mandantentrennung der Pruef-Funktionen: Restaurant B findet nie Artikel, Zone, Strasse oder Kunde von Restaurant A,
// auch nicht mit dessen IDs. Gelesen wird ueber `withTenant` als `fluvo_app` unter RLS. Erfundene Daten.

const NOW = TUESDAY_NOON_BERLIN;
const CTX = { now: NOW, callerPhone: null } as const;
const PHONE_A = '+49 30 23125 051';
const POSTAL_A = '99191';
const POSTAL_B = '99192';
const STREET_A = 'Mandantengasse (erfunden)';
// Liegt bei A in zwei Orten: ohne PLZ fragt die Pruefung nach dem Ortsteil.
const STREET_TWO_PLACES = 'Zweiortweg (erfunden)';
const POSTAL_A2 = '99193';

let migrator: DbClient;
let a: string;
let b: string;
// Ein zweites Restaurant B, rund um die Uhr geoeffnet: Sonst urteilte die Rechnung schon `closed`, bevor sie die
// Position sucht. B selbst bleibt ohne Zeiten, das braucht der Oeffnungsfall.
let bOpen: string;
let itemBOpen: OrderableItem;
// Ein eigenes Extra von B und ein ausgeschaltetes Gericht von B.
let extraB: string;
let itemBOff: OrderableItem;
let itemA: OrderableItem;
let customerA: string;
// Extra und Zutat an der Pizza von A.
let extraA: string;
let ingredientA: string;
// Die Sorte steht in der Kategorie, nicht im Namen: A fuehrt eine Kategorie „Pizza“ mit zwei Gerichten, B (geoeffnet)
// eine mit der „Vesuvio“.
let pizzaKindA: readonly string[];
let vesuvioB: OrderableItem;

beforeAll(async () => {
  migrator = await connectMigrator();
  await importStreets(
    migrator,
    buildStreetCsv([
      { street: STREET_A, district: 'Viertel A (erfunden)', postalCode: POSTAL_A },
      { street: STREET_TWO_PLACES, district: 'Viertel A (erfunden)', postalCode: POSTAL_A },
      { street: STREET_TWO_PLACES, district: 'Viertel A2 (erfunden)', postalCode: POSTAL_A2 },
    ]),
  );

  a = (await seedTenant(migrator, { name: 'Restaurant A Prüfung (erfunden)' })).id;
  b = (await seedTenant(migrator, { name: 'Restaurant B Prüfung (erfunden)' })).id;
  // A ist rund um die Uhr geoeffnet, B pflegt keine Zeiten.
  await seedAlwaysOpen(migrator, a);

  const treeA = await seedMenuTree(migrator, a);
  itemA = await seedOrderableItem(migrator, a, treeA.categoryId, {
    name: 'Pizza Mandant A',
    priceCents: 950,
  });
  const treeB = await seedMenuTree(migrator, b);
  await seedOrderableItem(migrator, b, treeB.categoryId, { name: 'Lasagne Gegenstück' });
  bOpen = (await seedTenant(migrator, { name: 'Restaurant B Prüfung geöffnet (erfunden)' })).id;
  await seedAlwaysOpen(migrator, bOpen);
  const treeBOpen = await seedMenuTree(migrator, bOpen);
  itemBOpen = await seedOrderableItem(migrator, bOpen, treeBOpen.categoryId, {
    name: 'Lasagne Gegenstück',
  });
  extraB = await seedOption(migrator, bOpen, itemBOpen.itemId, { name: 'Hauskäse B' });
  await seedOptionVariantPrice(migrator, bOpen, {
    itemId: itemBOpen.itemId,
    optionId: extraB,
    variantId: itemBOpen.variantId,
    surchargeCents: 90,
  });
  itemBOff = await seedOrderableItem(migrator, bOpen, treeBOpen.categoryId, {
    name: 'Lasagne Gegenstück aus',
    available: false,
  });

  const pizzaA = await seedCategory(migrator, a, treeA.menuId, { name: 'Pizza', sortOrder: 1 });
  const kindA: string[] = [];
  for (const name of ['Rustica Mandant A', 'Capri Mandant A']) {
    kindA.push((await seedOrderableItem(migrator, a, pizzaA, { name })).itemId);
  }
  pizzaKindA = [itemA.itemId, ...kindA];
  const pizzaB = await seedCategory(migrator, bOpen, treeBOpen.menuId, {
    name: 'Pizza',
    sortOrder: 1,
  });
  vesuvioB = await seedOrderableItem(migrator, bOpen, pizzaB, { name: 'Vesuvio' });

  extraA = await seedOption(migrator, a, itemA.itemId, { name: 'Mandantenkäse A' });
  await seedOptionVariantPrice(migrator, a, {
    itemId: itemA.itemId,
    optionId: extraA,
    variantId: itemA.variantId,
    surchargeCents: 120,
  });
  ingredientA = await seedIngredient(migrator, a, itemA.itemId, {
    name: 'Mandantenzwiebel A',
    creditCents: 40,
  });

  await seedDeliveryZone(migrator, a, { name: 'Viertel A (erfunden)', postalCode: POSTAL_A });
  await seedDeliveryZone(migrator, a, { name: 'Viertel A2 (erfunden)', postalCode: POSTAL_A2 });
  await seedDeliveryZone(migrator, b, { name: 'Viertel B (erfunden)', postalCode: POSTAL_B });

  customerA = randomUUID();
  await runAsTenant(migrator, a, async () => {
    await migrator.query(
      `insert into customers
         (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
          city_district, floor, consent_logged_at, last_order_at)
       values ($1, $2, $3, '493023125051', 'Testkunde bei A (erfunden)', $4, '51Z', $5,
               null, null, now(), now())`,
      [customerA, a, PHONE_A, STREET_A, POSTAL_A],
    );
  });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('order checks between two restaurants', () => {
  it('checkMenuItem: B never finds an item of A', async () => {
    const forA = await withTenant(a, (tx) => checkMenuItem(tx, { query: 'Pizza Mandant A' }, CTX));
    const forB = await withTenant(b, (tx) => checkMenuItem(tx, { query: 'Pizza Mandant A' }, CTX));
    expect(forA).toMatchObject({ outcome: 'found', item_id: itemA.itemId, price_cents: 950 });
    expect(forB).toEqual({ outcome: 'not_found', next_step: 'offer_alternative' });
    const byIdForB = await withTenant(b, (tx) =>
      checkMenuItem(tx, { item_id: itemA.itemId, variant_id: itemA.variantId }, CTX),
    );
    expect(byIdForB).toEqual({ outcome: 'not_found', next_step: 'offer_alternative' });
  });

  it('checkMenuItem: a dish named with the category of B is never found for A', async () => {
    const forB = await withTenant(bOpen, (tx) =>
      checkMenuItem(tx, { query: 'Pizza Vesuvio' }, CTX),
    );
    const forA = await withTenant(a, (tx) => checkMenuItem(tx, { query: 'Pizza Vesuvio' }, CTX));
    expect(forB).toMatchObject({ outcome: 'found', item_id: vesuvioB.itemId });
    expect(forA).toEqual({ outcome: 'not_found', next_step: 'offer_alternative' });
  });

  it('checkMenuItem: a misheard name offers only dishes of the own menu', async () => {
    const args = { query: 'Vesufio' };
    const forB = await withTenant(bOpen, (tx) => checkMenuItem(tx, args, CTX));
    const forA = await withTenant(a, (tx) => checkMenuItem(tx, args, CTX));
    expect(forB).toEqual({
      outcome: 'similar',
      next_step: 'ask_which_item',
      candidates: [{ item_id: vesuvioB.itemId, name: 'Vesuvio' }],
    });
    expect(forA).toEqual({ outcome: 'not_found', next_step: 'offer_alternative' });
  });

  it('checkMenuItem: a name next to an ID of the other restaurant goes by the own menu', async () => {
    const forA = await withTenant(a, (tx) =>
      checkMenuItem(tx, { query: 'Pizza Mandant A', item_id: vesuvioB.itemId }, CTX),
    );
    expect(forA).toMatchObject({ outcome: 'found', item_id: itemA.itemId });
  });

  it('checkMenuItem: only the kind gives A only dishes of A', async () => {
    const forA = await withTenant(a, (tx) => checkMenuItem(tx, { query: 'Pizza' }, CTX));
    expect(forA).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_which_item' });
    if (forA.outcome !== 'ambiguous') return;
    expect(new Set(forA.candidates.map((c) => c.item_id))).toEqual(new Set(pizzaKindA));
    expect(forA.candidates.map((c) => c.item_id)).not.toContain(vesuvioB.itemId);
  });

  it('checkOrderQuote: an item ID of A is not found for B while B is open', async () => {
    const args = {
      order_type: 'pickup',
      items: [{ item_id: itemA.itemId, variant_id: itemA.variantId, quantity: 1 }],
    } as const;
    const forA = await withTenant(a, (tx) => checkOrderQuote(tx, args, CTX));
    const forB = await withTenant(bOpen, (tx) => checkOrderQuote(tx, args, CTX));
    expect(forA).toMatchObject({ outcome: 'ok', total_cents: 950 });
    expect(forB).toEqual({
      outcome: 'item_rejected',
      next_step: 'offer_alternative',
      error: 'not_found',
      item_index: 0,
    });
  });

  it('own item of B with a size ID of A: both checks hand over to a person', async () => {
    const mixed = { item_id: itemBOpen.itemId, variant_id: itemA.variantId };
    const item = await withTenant(bOpen, (tx) => checkMenuItem(tx, mixed, CTX));
    const quote = await withTenant(bOpen, (tx) =>
      checkOrderQuote(tx, { order_type: 'pickup', items: [{ ...mixed, quantity: 1 }] }, CTX),
    );
    expect(item).toEqual({ outcome: 'part_not_on_item', next_step: 'hand_to_human' });
    expect(quote).toEqual({
      outcome: 'part_not_on_item',
      next_step: 'hand_to_human',
      item_index: 0,
    });
  });

  it('checkMenuItem: B never takes an extra or an ingredient of A, neither by ID nor by name', async () => {
    const byNameForA = await withTenant(a, (tx) =>
      checkMenuItem(
        tx,
        { query: 'Pizza Mandant A', extras: ['Mandantenkäse A'], without: ['Mandantenzwiebel A'] },
        CTX,
      ),
    );
    expect(byNameForA).toMatchObject({
      outcome: 'found',
      option_ids: [extraA],
      removed_ingredient_ids: [ingredientA],
      price_cents: 950 + 120 - 40,
    });
    const own = { item_id: itemBOpen.itemId, variant_id: itemBOpen.variantId };
    for (const args of [
      { ...own, option_ids: [extraA] },
      { ...own, removed_ingredient_ids: [ingredientA] },
    ]) {
      expect(await withTenant(bOpen, (tx) => checkMenuItem(tx, args, CTX))).toEqual({
        outcome: 'part_not_on_item',
        next_step: 'hand_to_human',
      });
    }
    // Der Name eines Extras von A fuehrt bei B nur zu den Extras von B.
    expect(
      await withTenant(bOpen, (tx) =>
        checkMenuItem(tx, { ...own, extras: ['Mandantenkäse A'] }, CTX),
      ),
    ).toMatchObject({
      outcome: 'extra_unknown',
      candidates: [{ option_id: extraB, name: 'Hauskäse B' }],
    });
    expect(
      await withTenant(bOpen, (tx) =>
        checkMenuItem(tx, { ...own, without: ['Mandantenzwiebel A'] }, CTX),
      ),
    ).toMatchObject({ outcome: 'part_not_offered', part: 'without' });
  });

  it('checkOrderQuote: an extra or an ingredient of A on an item of B hands over to a person', async () => {
    const forA = await withTenant(a, (tx) =>
      checkOrderQuote(
        tx,
        {
          order_type: 'pickup',
          items: [
            {
              item_id: itemA.itemId,
              variant_id: itemA.variantId,
              quantity: 1,
              option_ids: [extraA],
              removed_ingredient_ids: [ingredientA],
            },
          ],
        },
        CTX,
      ),
    );
    expect(forA).toMatchObject({ outcome: 'ok', total_cents: 950 + 120 - 40 });
    const own = { item_id: itemBOpen.itemId, variant_id: itemBOpen.variantId, quantity: 1 };
    // Auch ein ausgeschaltetes Gericht von B: Die fremde Kennung hat Vorrang vor „aus“.
    const off = { item_id: itemBOff.itemId, variant_id: itemBOff.variantId, quantity: 1 };
    for (const position of [
      { ...own, option_ids: [extraA] },
      { ...own, removed_ingredient_ids: [ingredientA] },
      { ...off, option_ids: [extraA] },
    ]) {
      const forB = await withTenant(bOpen, (tx) =>
        checkOrderQuote(tx, { order_type: 'pickup', items: [position] }, CTX),
      );
      expect(forB).toEqual({
        outcome: 'part_not_on_item',
        next_step: 'hand_to_human',
        item_index: 0,
      });
    }
  });

  it('checkDeliveryAddress: B never finds a zone or a street of A', async () => {
    const byPostalA = await withTenant(a, (tx) =>
      checkDeliveryAddress(tx, { postal_code: POSTAL_A }),
    );
    const byPostalB = await withTenant(b, (tx) =>
      checkDeliveryAddress(tx, { postal_code: POSTAL_A }),
    );
    const byStreetA = await withTenant(a, (tx) => checkDeliveryAddress(tx, { street: STREET_A }));
    const byStreetB = await withTenant(b, (tx) => checkDeliveryAddress(tx, { street: STREET_A }));
    expect(byPostalA).toMatchObject({ outcome: 'in_area', zone_name: 'Viertel A (erfunden)' });
    expect(byStreetA).toMatchObject({ outcome: 'in_area', postal_code: POSTAL_A });
    expect(byPostalB).toEqual({ outcome: 'outside_area', next_step: 'offer_alternative' });
    expect(byStreetB).toEqual({ outcome: 'street_not_found', next_step: 'ask_postal_code' });
  });

  it('checkDeliveryAddress: B never sees the places of A for a street without postal code', async () => {
    const forA = await withTenant(a, (tx) =>
      checkDeliveryAddress(tx, { street: STREET_TWO_PLACES }),
    );
    const forB = await withTenant(b, (tx) =>
      checkDeliveryAddress(tx, { street: STREET_TWO_PLACES }),
    );
    expect(forA).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_district' });
    expect(forB).toEqual({ outcome: 'street_not_found', next_step: 'ask_postal_code' });
  });

  it('checkOrderQuote: B never delivers into a zone of A while B is open', async () => {
    const forB = await withTenant(bOpen, (tx) =>
      checkOrderQuote(
        tx,
        {
          order_type: 'delivery',
          items: [{ item_id: itemA.itemId, variant_id: itemA.variantId, quantity: 1 }],
          delivery_address: { postal_code: POSTAL_A },
        },
        CTX,
      ),
    );
    expect(forB).toEqual({ outcome: 'outside_area', next_step: 'offer_alternative' });
  });

  it('checkOpeningState: each restaurant reads only its own hours', async () => {
    expect(await withTenant(a, (tx) => checkOpeningState(tx, CTX))).toMatchObject({
      outcome: 'open',
    });
    expect(await withTenant(b, (tx) => checkOpeningState(tx, CTX))).toEqual({
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at: null,
      timezone: 'Europe/Berlin',
    });
  });

  it('findKnownCustomer: B never finds a customer of A by the same number', async () => {
    const ctx = { callerPhone: PHONE_A };
    expect(await withTenant(a, (tx) => findKnownCustomer(tx, ctx))).toMatchObject({
      outcome: 'found',
      street: STREET_A,
    });
    expect(await withTenant(b, (tx) => findKnownCustomer(tx, ctx))).toEqual({
      outcome: 'not_found',
      next_step: 'proceed',
    });
  });
});
