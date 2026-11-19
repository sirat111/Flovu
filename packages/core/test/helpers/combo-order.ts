import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedIncludedTopping,
  seedOption,
  seedOptionVariantPrice,
  type DbClient,
} from '@fluvo/db/testing';
import type { ComboChoice, CreateOrderItem, CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { fixedDeps } from './clock.js';
import { MONDAY, OFFER_DESK, type OfferShop } from './offer-shop.js';

// Eine Bestellung mit Kombi fuer die Lesewege (ADR 0065, Nachtrag 2026-11-19) im erfundenen Restaurant aus
// `seedOfferShop`. Alles erfunden.

// November in Europe/Berlin ist UTC+1; 2026-11-16 ist ein Montag.
export const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');

export const COMBO_NAME = 'Abend-Kombi (erfunden)';
export const COMBO_PRICE = 2800;
// Margherita 28 cm 950, Salami 28 cm 1050, Penne 890, Cola 300.
export const LIST = [950, 1050, 890, 300] as const;
export const LIST_SUM = 3190;
// 2800 im Verhaeltnis der Kartenpreise: abgerundet 833, 921, 781, 263; die zwei fehlenden Cent gehen an die
// groessten Reste (Margherita, dann Salami).
export const SHARES = [834, 922, 781, 263] as const;

// „Abend-Kombi": montags zwei Pizzen in 28 cm (je zwei Belaege aus Schinken, Pilze inklusive), eine Penne und eine
// Cola fuer 28,00 EUR, zum Abholen und Liefern.
export async function seedEveningCombo(
  migrator: DbClient,
  shop: OfferShop,
  name = COMBO_NAME,
): Promise<string> {
  const offerId = await seedComboOffer(migrator, shop.tenantId, {
    name,
    priceCents: COMBO_PRICE,
    weekdays: [MONDAY],
    orderTypes: ['pickup', 'delivery'],
  });
  const pizzas = await seedComboComponent(migrator, shop.tenantId, {
    offerId,
    sortOrder: 0,
    quantity: 2,
    includedToppingCount: 2,
    categoryId: shop.pizza,
    sizeId: shop.s28,
  });
  for (const topping of ['schinken', 'pilze']) {
    await seedIncludedTopping(migrator, shop.tenantId, { componentId: pizzas, name: topping });
  }
  for (const [sortOrder, itemId] of [
    [1, shop.penne],
    [2, shop.cola],
  ] as const) {
    const componentId = await seedComboComponent(migrator, shop.tenantId, { offerId, sortOrder });
    await seedComboComponentItem(migrator, shop.tenantId, { componentId, itemId });
  }
  return offerId;
}

export interface MargheritaExtras {
  readonly schinken: string;
  readonly pilze: string;
  readonly kaese: string;
}

// Extras der Margherita in 28 cm in der Reihenfolge der Karte: Schinken 1,50 und Pilze 1,00 (inklusiv-faehig), extra
// Kaese 1,20 (kein Belag der Kombi, kommt obendrauf).
export async function seedMargheritaExtras(
  migrator: DbClient,
  shop: OfferShop,
): Promise<MargheritaExtras> {
  const option = async (name: string, sortOrder: number, surchargeCents: number) => {
    const optionId = await seedOption(migrator, shop.tenantId, shop.margherita, {
      name,
      sortOrder,
    });
    await seedOptionVariantPrice(migrator, shop.tenantId, {
      itemId: shop.margherita,
      optionId,
      variantId: shop.margherita28,
      surchargeCents,
    });
    return optionId;
  };
  return {
    schinken: await option('Schinken', 0, 150),
    pilze: await option('Pilze', 1, 100),
    kaese: await option('extra Käse', 2, 120),
  };
}

// Die vier Gerichte der Kombi, die Margherita mit beiden inklusiven Belaegen und extra Kaese.
export function eveningItems(shop: OfferShop, extras: MargheritaExtras): CreateOrderItem[] {
  return [
    {
      item_id: shop.margherita,
      variant_id: shop.margherita28,
      quantity: 1,
      option_ids: [extras.schinken, extras.pilze, extras.kaese],
    },
    { item_id: shop.salami, variant_id: shop.salami28, quantity: 1 },
    { item_id: shop.penne, variant_id: shop.pennePlain, quantity: 1 },
    { item_id: shop.cola, variant_id: shop.cola05, quantity: 1 },
  ];
}

export const choice = (offerId: string, itemIndexes: readonly number[]): ComboChoice => ({
  offer_id: offerId,
  item_indexes: itemIndexes,
});

export async function createdOrder(
  shop: OfferShop,
  items: readonly CreateOrderItem[],
  combos: readonly ComboChoice[],
  now = MONDAY_NOON,
): Promise<string> {
  const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel: 'manual',
        actor: OFFER_DESK,
        idempotency_key: `combo-read-${randomUUID()}`,
        items,
        combos,
      },
      fixedDeps(now),
    ),
  );
  if (!result.ok) throw new Error(`test: order not created (${result.error})`);
  return result.order_id;
}
