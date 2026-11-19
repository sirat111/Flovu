import { createComboOffer, type CreateComboOfferResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { runAsTenant, type DbClient } from '@fluvo/db/testing';
import type { ComboComponentInput, CreateComboOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { fixedDeps } from './clock.js';
import { MONDAY, OFFER_CREATED_AT, offerOwner, type OfferShop } from './offer-shop.js';

// Kombi-Angebote fuer die Tests der Kombi-Pflege (ADR 0065, Nachtrag 2026-11-19) im erfundenen Restaurant aus
// `seedOfferShop`. Alles erfunden.

export const FRIDAY = 5;

// Zwei Pizzen in 32 cm ausser der Salami, je zwei Belaege inklusive (Schinken, Pilze).
export function twoPizzas(
  shop: OfferShop,
  change: Partial<ComboComponentInput> = {},
): ComboComponentInput {
  return {
    quantity: 2,
    included_topping_count: 2,
    included_toppings: ['  Schinken ', 'PILZE'],
    selection: {
      mode: 'category',
      category_id: shop.pizza,
      size_id: shop.s32,
      excluded_item_ids: [shop.salami],
    },
    ...change,
  };
}

// Ein Gericht aus einer Liste, ohne inklusive Belaege.
export function oneDish(
  itemId: string,
  sizeId: string | null = null,
  change: Partial<ComboComponentInput> = {},
): ComboComponentInput {
  return {
    quantity: 1,
    included_topping_count: 0,
    included_toppings: [],
    selection: { mode: 'items', items: [{ item_id: itemId, size_id: sizeId }] },
    ...change,
  };
}

// „Pizza-Abend“: zwei Pizzen, Penne, Cola 0,5 l fuer 28,00 €, montags und freitags und an Feiertagen, zum Mitnehmen
// und Liefern.
export function pizzaEveningInput(
  shop: OfferShop,
  change: Partial<CreateComboOfferInput> = {},
): CreateComboOfferInput {
  return {
    ...offerOwner,
    name: '  Pizza-Abend (erfunden) ',
    price_cents: 2800,
    weekdays: [FRIDAY, MONDAY],
    holidays: true,
    order_types: ['takeaway', 'delivery'],
    active: true,
    components: [twoPizzas(shop), oneDish(shop.penne), oneDish(shop.cola, shop.sDrink)],
    idempotency_key: `combo-${randomUUID()}`,
    ...change,
  };
}

export function createCombo(
  shop: OfferShop,
  input: CreateComboOfferInput,
  now = OFFER_CREATED_AT,
): Promise<CreateComboOfferResult> {
  return withTenant(shop.tenantId, (tx) => createComboOffer(tx, input, fixedDeps(now)));
}

export async function createdCombo(shop: OfferShop, input: CreateComboOfferInput): Promise<string> {
  const result = await createCombo(shop, input);
  if (!result.ok) throw new Error(`test: combo not created (${result.error})`);
  return result.offerId;
}

const UTC_ISO = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

export type StoredComponentRow = {
  id: string;
  sort_order: number;
  quantity: number;
  included_topping_count: number;
  category_id: string | null;
  size_id: string | null;
  archived_at: string | null;
};

// Alle Bestandteile einer Kombi, auch archivierte: aktive zuerst, dann nach Reihenfolge.
export async function storedComponents(
  reader: DbClient,
  tenantId: string,
  offerId: string,
): Promise<StoredComponentRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredComponentRow>(
      `select id, sort_order, quantity, included_topping_count, category_id, size_id,
              to_char(archived_at at time zone 'UTC', ${UTC_ISO}) as archived_at
         from offer_combo_components where offer_id = $1
        order by archived_at nulls first, sort_order`,
      [offerId],
    );
    return res.rows;
  });
}

export type StoredComponentItemRow = {
  item_id: string;
  size_id: string | null;
  role: string;
  archived_at: string | null;
};

export async function storedComponentItems(
  reader: DbClient,
  tenantId: string,
  componentId: string,
): Promise<StoredComponentItemRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredComponentItemRow>(
      `select item_id, size_id, role, to_char(archived_at at time zone 'UTC', ${UTC_ISO}) as archived_at
         from offer_combo_component_items where component_id = $1
        order by item_id, size_id nulls first`,
      [componentId],
    );
    return res.rows;
  });
}

export type StoredToppingRow = { name: string; archived_at: string | null };

export async function storedToppings(
  reader: DbClient,
  tenantId: string,
  componentId: string,
): Promise<StoredToppingRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredToppingRow>(
      `select name, to_char(archived_at at time zone 'UTC', ${UTC_ISO}) as archived_at
         from offer_combo_included_toppings where component_id = $1 order by name`,
      [componentId],
    );
    return res.rows;
  });
}

export type ComboFootprint = {
  offers: string;
  components: string;
  items: string;
  toppings: string;
  events: number;
};

// Alles, was ein Restaurant an Angeboten, Bestandteilen, Auswahl, Belaegen und Ereignissen hat, als Text: Eine
// Ablehnung aendert daran nichts.
export async function comboFootprint(reader: DbClient, tenantId: string): Promise<ComboFootprint> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<ComboFootprint>(
      `select (select coalesce(json_agg(o order by o.id)::text, '[]') from offers o) as offers,
              (select coalesce(json_agg(c order by c.id)::text, '[]') from offer_combo_components c)
                as components,
              (select coalesce(json_agg(i order by i.id)::text, '[]') from offer_combo_component_items i)
                as items,
              (select coalesce(json_agg(t order by t.id)::text, '[]') from offer_combo_included_toppings t)
                as toppings,
              (select count(*)::int from order_events) as events`,
    );
    const row = res.rows[0];
    if (row === undefined) throw new Error('test: footprint not readable');
    return row;
  });
}

export type StoredEventRow = {
  type: string;
  order_id: string | null;
  actor: string;
  payload: unknown;
  idempotency_key: string | null;
};

export async function offerEvents(reader: DbClient, tenantId: string): Promise<StoredEventRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredEventRow>(
      `select type, order_id, actor, payload, idempotency_key from order_events
        where type like 'menu_offer.%' order by occurred_at, id`,
    );
    return res.rows;
  });
}
