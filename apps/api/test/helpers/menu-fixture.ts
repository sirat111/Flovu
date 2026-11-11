import {
  seedCategory,
  seedCategorySize,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './auth-fixture.js';

// Kleine Karte fuer die Routen-Tests von Karte und Artikelsuche, dazu eine angemeldete Annahme.
// Erfundene, erkennbar unechte Testdaten; keine Personendaten.

export interface MenuFixture {
  readonly session: SessionFixture;
  readonly tenantId: string;
  readonly categoryId: string;
  readonly margherita: string;
  readonly cheese: string;
  // Nummer „230", aber ohne Groesse: steht nicht auf der Karte und wird nie vorgeschlagen.
  readonly noSize: string;
  // Name beginnt mit „23", Nummer nicht: die Suche nach „23" listet die Nummer zuerst.
  readonly byName: string;
  readonly small: string;
  // Groessen der Kategorie (ADR 0054): „klein“ (mit Preisen) und „groß“ (noch ohne).
  readonly sizeSmall: string;
  readonly sizeLarge: string;
}

export async function seedMenuFixture(
  migrator: DbClient,
  label: string,
  overrides: { readonly itemName?: string } = {},
): Promise<MenuFixture> {
  const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  const t = tenant.id;
  const menuId = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
  const sizeSmall = await seedCategorySize(migrator, t, pizza, { name: 'klein', sortOrder: 0 });
  const sizeLarge = await seedCategorySize(migrator, t, pizza, { name: 'groß', sortOrder: 1 });
  const margherita = await seedItem(migrator, t, pizza, {
    name: overrides.itemName ?? 'Pizza Margherita (erfunden)',
    itemNumber: '23',
  });
  const small = await seedVariant(migrator, t, margherita, { name: 'klein', priceCents: 750 });
  const cheese = await seedOption(migrator, t, margherita, { name: 'Extra Käse (erfunden)' });
  await seedOptionVariantPrice(migrator, t, {
    itemId: margherita,
    optionId: cheese,
    variantId: small,
    surchargeCents: 100,
  });
  const byName = await seedItem(migrator, t, pizza, {
    name: '23er Spezial (erfunden)',
    itemNumber: '40',
    sortOrder: 1,
  });
  await seedVariant(migrator, t, byName, { name: 'Standard', priceCents: 1200 });
  const noSize = await seedItem(migrator, t, pizza, {
    name: 'Pizza Ohne Größe (erfunden)',
    itemNumber: '230',
    sortOrder: 2,
  });
  const session = await seedSignedInSession(migrator, { role: 'annahme', tenant });
  return {
    session,
    tenantId: t,
    categoryId: pizza,
    margherita,
    cheese,
    noSize,
    byName,
    small,
    sizeSmall,
    sizeLarge,
  };
}
