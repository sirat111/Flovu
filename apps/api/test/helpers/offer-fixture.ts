import {
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { seedSignedInSession, type SessionFixture } from './auth-fixture.js';

// Kleine Karte fuer die Routen der Angebote: Pizza in 28 und 32 cm (Salami nur in 28 cm), Pasta ohne Groessen und eine
// Cola in 0,5 l, dazu ein angemeldeter Inhaber und eine angemeldete Annahme. Erfundene, erkennbar unechte Testdaten.

export interface OfferFixture {
  readonly tenantId: string;
  readonly owner: SessionFixture;
  readonly desk: SessionFixture;
  readonly pizza: string;
  readonly pasta: string;
  readonly s28: string;
  readonly s32: string;
  readonly sDrink: string;
  readonly margherita: string;
  readonly margherita32: string;
  readonly salami: string;
  readonly penne: string;
  readonly cola: string;
}

// `now`: Zeitpunkt der Sitzungen, wenn die App im Test eine feste Uhr bekommt; ohne Angabe die echte Uhr.
export async function seedOfferFixture(
  migrator: DbClient,
  label: string,
  now?: Date,
): Promise<OfferFixture> {
  const tenant = await seedTenant(migrator, { name: `Pizzeria Angebote ${label} (erfunden)` });
  const t = tenant.id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza', sortOrder: 0 });
  const pasta = await seedCategory(migrator, t, menuId, { name: 'Pasta', sortOrder: 1 });
  const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 2 });
  const s28 = await seedCategorySize(migrator, t, pizza, { name: '28 cm', sortOrder: 0 });
  const s32 = await seedCategorySize(migrator, t, pizza, { name: '32 cm', sortOrder: 1 });
  const sDrink = await seedCategorySize(migrator, t, drinks, { name: '0,5 l' });
  const margherita = await seedItem(migrator, t, pizza, { name: 'Pizza Margherita (erfunden)' });
  await seedVariant(migrator, t, margherita, { name: '28 cm', priceCents: 950 });
  const margherita32 = await seedVariant(migrator, t, margherita, {
    name: '32 cm',
    priceCents: 1250,
  });
  const salami = await seedItem(migrator, t, pizza, { name: 'Pizza Salami (erfunden)' });
  await seedVariant(migrator, t, salami, { name: '28 cm', priceCents: 1050 });
  const penne = await seedItem(migrator, t, pasta, { name: 'Penne Testfall (erfunden)' });
  await seedVariant(migrator, t, penne, { name: 'Standard', priceCents: 890 });
  const cola = await seedItem(migrator, t, drinks, { name: 'Cola (erfunden)' });
  await seedVariant(migrator, t, cola, { name: '0,5 l', priceCents: 300 });
  const at = now === undefined ? {} : { now };
  const owner = await seedSignedInSession(migrator, { role: 'owner', tenant, ...at });
  const desk = await seedSignedInSession(migrator, { role: 'annahme', tenant, ...at });
  return {
    tenantId: t,
    owner,
    desk,
    pizza,
    pasta,
    s28,
    s32,
    sDrink,
    margherita,
    margherita32,
    salami,
    penne,
    cola,
  };
}

// „Lieblinge“: Margherita in 28 cm und Cola in jeder Groesse, montags, 2,50 €.
export function favouritesBody(f: OfferFixture, change: Record<string, unknown> = {}) {
  return {
    name: 'Lieblinge (erfunden)',
    price_cents: 250,
    weekdays: [1],
    order_types: ['pickup', 'delivery'],
    active: true,
    selection: {
      mode: 'items',
      items: [
        { item_id: f.margherita, size_id: f.s28 },
        { item_id: f.cola, size_id: null },
      ],
    },
    idempotency_key: `offer-${randomUUID()}`,
    ...change,
  };
}

// „Pizzatag“: Pizza in 28 cm ausser der Salami, montags, 7,00 €.
export function pizzaDayBody(f: OfferFixture, change: Record<string, unknown> = {}) {
  return favouritesBody(f, {
    name: 'Pizzatag (erfunden)',
    price_cents: 700,
    selection: {
      mode: 'category',
      category_id: f.pizza,
      size_id: f.s28,
      excluded_item_ids: [f.salami],
    },
    ...change,
  });
}

// „Pizza-Abend“ als Kombi: zwei Pizzen in 32 cm (je zwei Belaege inklusive, Schinken und Pilze), Penne und Cola 0,5 l,
// montags, 28,00 €. Auf der Karte kostet die guenstigste Wahl 2 × 12,50 + 8,90 + 3,00 = 36,90 €.
export function pizzaEveningBody(f: OfferFixture, change: Record<string, unknown> = {}) {
  return {
    name: 'Pizza-Abend (erfunden)',
    price_cents: 2800,
    weekdays: [1],
    order_types: ['pickup', 'delivery'],
    active: true,
    components: [
      {
        quantity: 2,
        included_topping_count: 2,
        included_toppings: ['Schinken', 'Pilze'],
        selection: {
          mode: 'category',
          category_id: f.pizza,
          size_id: f.s32,
          excluded_item_ids: [],
        },
      },
      {
        quantity: 1,
        included_topping_count: 0,
        included_toppings: [],
        selection: { mode: 'items', items: [{ item_id: f.penne, size_id: null }] },
      },
      {
        quantity: 1,
        included_topping_count: 0,
        included_toppings: [],
        selection: { mode: 'items', items: [{ item_id: f.cola, size_id: f.sDrink }] },
      },
    ],
    idempotency_key: `combo-${randomUUID()}`,
    ...change,
  };
}
