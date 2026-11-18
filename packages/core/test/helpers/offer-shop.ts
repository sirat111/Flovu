import { createOffer, type CreateOfferResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { fixedDeps } from './clock.js';

// Ein erfundenes Restaurant mit Pizza (Groessen 28 und 32 cm), Pasta (ohne Groessen) und Getraenken, dazu ein
// „Pizzatag“ (Kategorie Pizza in 28 cm ausser der Salami) und „Lieblinge“ (Liste: Margherita in 28 cm, Cola in jeder
// Groesse) ueber den echten Befehl `createOffer`. Fuer die Tests der Angebotspflege; alles erfunden.

export const OFFER_OWNER = 'user:0a11ce00-0000-4000-8000-000000000181';
export const OFFER_DESK = 'user:0a22ce00-0000-4000-8000-000000000181';
export const offerOwner = { role: 'owner', actor: OFFER_OWNER } as const;
export const offerDesk = { role: 'annahme', actor: OFFER_DESK } as const;

// November in Europe/Berlin ist UTC+1. 2026-11-16 ist ein Montag.
export const OFFER_CREATED_AT = new Date('2026-11-15T09:30:00.000Z');
export const OFFER_CHANGED_AT = new Date('2026-11-15T10:45:00.000Z');
export const MONDAY = 1;

export interface OfferShop {
  readonly tenantId: string;
  readonly menuId: string;
  readonly pizza: string;
  readonly pasta: string;
  readonly drinks: string;
  readonly s28: string;
  readonly s32: string;
  readonly sGone: string;
  readonly sDrink: string;
  readonly margherita: string;
  readonly margherita28: string;
  readonly margherita32: string;
  readonly salami: string;
  readonly salami28: string;
  readonly funghi: string;
  readonly funghi28: string;
  readonly funghiGone: string;
  readonly penne: string;
  readonly pennePlain: string;
  readonly cola: string;
  readonly cola05: string;
}

export async function seedOfferShop(
  migrator: DbClient,
  label: string,
  ids: { readonly pizza?: string; readonly pasta?: string } = {},
): Promise<OfferShop> {
  const tenant = await seedTenant(migrator, {
    name: `Pizzeria Angebotspflege ${label} (erfunden)`,
  });
  const t = tenant.id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menuId, {
    ...(ids.pizza === undefined ? {} : { id: ids.pizza }),
    name: 'Pizza',
    sortOrder: 0,
  });
  const pasta = await seedCategory(migrator, t, menuId, {
    ...(ids.pasta === undefined ? {} : { id: ids.pasta }),
    name: 'Pasta',
    sortOrder: 1,
  });
  const drinks = await seedCategory(migrator, t, menuId, { name: 'Getränke', sortOrder: 2 });
  const s28 = await seedCategorySize(migrator, t, pizza, { name: '28 cm', sortOrder: 0 });
  const s32 = await seedCategorySize(migrator, t, pizza, { name: '32 cm', sortOrder: 1 });
  const sGone = await seedCategorySize(migrator, t, pizza, {
    name: '40 cm',
    sortOrder: 2,
    archivedAt: '2026-11-01T10:00:00.000Z',
  });
  const sDrink = await seedCategorySize(migrator, t, drinks, { name: '0,5 l' });
  const margherita = await seedItem(migrator, t, pizza, { name: 'Pizza Margherita (erfunden)' });
  const margherita28 = await seedVariant(migrator, t, margherita, {
    name: '28 cm',
    priceCents: 950,
  });
  const margherita32 = await seedVariant(migrator, t, margherita, {
    name: '32 cm',
    priceCents: 1250,
  });
  const salami = await seedItem(migrator, t, pizza, { name: 'Pizza Salami (erfunden)' });
  const salami28 = await seedVariant(migrator, t, salami, { name: '28 cm', priceCents: 1050 });
  const funghi = await seedItem(migrator, t, pizza, { name: 'Pizza Funghi (erfunden)' });
  const funghi28 = await seedVariant(migrator, t, funghi, { name: '28 cm', priceCents: 1000 });
  const funghiGone = await seedItem(migrator, t, pizza, {
    name: 'Pizza Alt (erfunden)',
    archivedAt: '2026-11-01T10:00:00.000Z',
  });
  await seedVariant(migrator, t, funghiGone, { name: '28 cm', priceCents: 990 });
  const penne = await seedItem(migrator, t, pasta, { name: 'Penne Testfall (erfunden)' });
  const pennePlain = await seedVariant(migrator, t, penne, { name: 'Standard', priceCents: 890 });
  const cola = await seedItem(migrator, t, drinks, { name: 'Cola (erfunden)' });
  const cola05 = await seedVariant(migrator, t, cola, { name: '0,5 l', priceCents: 300 });
  return {
    tenantId: t,
    menuId,
    pizza,
    pasta,
    drinks,
    s28,
    s32,
    sGone,
    sDrink,
    margherita,
    margherita28,
    margherita32,
    salami,
    salami28,
    funghi,
    funghi28,
    funghiGone,
    penne,
    pennePlain,
    cola,
    cola05,
  };
}

// „Pizzatag“: montags Pizza in 28 cm ausser der Salami, zum Abholen und Liefern, 7,00 €.
export function pizzaDayInput(
  shop: OfferShop,
  change: Partial<CreateOfferInput> = {},
): CreateOfferInput {
  return {
    ...offerOwner,
    name: 'Pizzatag (erfunden)',
    price_cents: 700,
    weekdays: [MONDAY],
    order_types: ['pickup', 'delivery'],
    active: true,
    selection: {
      mode: 'category',
      category_id: shop.pizza,
      size_id: shop.s28,
      excluded_item_ids: [shop.salami],
    },
    idempotency_key: `offer-${randomUUID()}`,
    ...change,
  };
}

// „Lieblinge“: montags Margherita in 28 cm und Cola in jeder Groesse, 8,00 €.
export function favouritesInput(
  shop: OfferShop,
  change: Partial<CreateOfferInput> = {},
): CreateOfferInput {
  return pizzaDayInput(shop, {
    name: 'Lieblinge (erfunden)',
    price_cents: 800,
    selection: {
      mode: 'items',
      items: [
        { item_id: shop.margherita, size_id: shop.s28 },
        { item_id: shop.cola, size_id: null },
      ],
    },
    ...change,
  });
}

export async function createdOffer(shop: OfferShop, input: CreateOfferInput): Promise<string> {
  const result = await withTenant<CreateOfferResult>(shop.tenantId, (tx) =>
    createOffer(tx, input, fixedDeps(OFFER_CREATED_AT)),
  );
  if (!result.ok) throw new Error(`test: offer not created (${result.error})`);
  return result.offerId;
}

export type StoredOfferRow = {
  name: string;
  price_cents: number;
  weekdays: number[];
  order_types: string[];
  active: boolean;
  category_id: string | null;
  size_id: string | null;
  archived_at: string | null;
};

const UTC_ISO = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

export async function storedOfferRow(
  reader: DbClient,
  tenantId: string,
  offerId: string,
): Promise<StoredOfferRow | undefined> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredOfferRow>(
      `select name, price_cents, weekdays, order_types, active, category_id, size_id,
              to_char(archived_at at time zone 'UTC', ${UTC_ISO}) as archived_at
         from offers where id = $1`,
      [offerId],
    );
    return res.rows[0];
  });
}

export type StoredEntryRow = {
  id: string;
  item_id: string;
  size_id: string | null;
  role: string;
  archived_at: string | null;
};

// Alle Eintraege, auch archivierte: nach Gericht, „jede Groesse“ zuerst, dann nach Groesse, aktive zuletzt.
export async function storedEntryRows(
  reader: DbClient,
  tenantId: string,
  offerId: string,
): Promise<StoredEntryRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredEntryRow>(
      `select id, item_id, size_id, role,
              to_char(archived_at at time zone 'UTC', ${UTC_ISO}) as archived_at
         from offer_items where offer_id = $1
        order by item_id, size_id nulls first, archived_at nulls last`,
      [offerId],
    );
    return res.rows;
  });
}

export type StoredOfferEvent = {
  type: string;
  order_id: string | null;
  actor: string;
  payload: unknown;
  idempotency_key: string | null;
};

// Die Pflege-Ereignisse eines Angebots nach dem Anlegen, in Reihenfolge.
export async function offerChangeEvents(
  reader: DbClient,
  tenantId: string,
): Promise<StoredOfferEvent[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredOfferEvent>(
      `select type, order_id, actor, payload, idempotency_key from order_events
        where type in ('menu_offer.updated', 'menu_offer.active_changed', 'menu_offer.archived')
        order by occurred_at, id`,
    );
    return res.rows;
  });
}

export type OfferFootprint = {
  offers: string;
  entries: string;
  events: number;
};

// Alles, was ein Restaurant an Angeboten, Eintraegen und Ereignissen hat, als Text: Eine Ablehnung aendert daran nichts.
export async function offerFootprint(reader: DbClient, tenantId: string): Promise<OfferFootprint> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<OfferFootprint>(
      `select (select coalesce(json_agg(o order by o.id)::text, '[]') from offers o) as offers,
              (select coalesce(json_agg(e order by e.id)::text, '[]') from offer_items e) as entries,
              (select count(*)::int from order_events) as events`,
    );
    const row = res.rows[0];
    if (row === undefined) throw new Error('test: footprint not readable');
    return row;
  });
}
