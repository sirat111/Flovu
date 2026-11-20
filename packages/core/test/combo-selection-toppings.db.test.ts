import { readSelectionToppings } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedOption,
  seedOptionVariantPrice,
  type DbClient,
} from '@fluvo/db/testing';
import type { ComboToppingsInput } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Die Belaege zur Auswahl eines noch nicht gespeicherten Kombi-Bestandteils (ADR 0065, Nachtrag 2026-11-19) gegen
// echtes PostgreSQL als `fluvo_app`: nur der Inhaber, Fremdes ist `not_found`, gerechnet wie `available_toppings` der
// Kombi-Liste. Erfundene Daten.

describe('readSelectionToppings', () => {
  let migrator: DbClient;
  let a: OfferShop;
  let b: OfferShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferShop(migrator, 'Belagauswahl A');
    b = await seedOfferShop(migrator, 'Belagauswahl B');
    for (const [shop, name] of [
      [a, 'Schinken'],
      [b, 'Trüffel (erfunden)'],
    ] as const) {
      const optionId = await seedOption(migrator, shop.tenantId, shop.margherita, { name });
      await seedOptionVariantPrice(migrator, shop.tenantId, {
        itemId: shop.margherita,
        optionId,
        variantId: shop.margherita32,
        surchargeCents: 150,
      });
    }
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const margheritaOf = (shop: OfferShop): ComboToppingsInput['selection'] => ({
    mode: 'items',
    items: [{ item_id: shop.margherita, size_id: null }],
  });

  function read(shop: OfferShop, input: ComboToppingsInput) {
    return withTenant(shop.tenantId, (tx) => readSelectionToppings(tx, input));
  }

  it('names the extras of the selected dishes for the owner', async () => {
    expect(await read(a, { role: 'owner', selection: margheritaOf(a) })).toEqual({
      ok: true,
      available_toppings: [{ key: 'schinken', name: 'Schinken' }],
    });
  });

  it('refuses the desk', async () => {
    expect(await read(a, { role: 'annahme', selection: margheritaOf(a) })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });

  it('a dish of another restaurant is not found, its extras stay unseen', async () => {
    const result = await read(a, { role: 'owner', selection: margheritaOf(b) });
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(JSON.stringify(result).toLowerCase()).not.toContain('trüffel');
  });
});
