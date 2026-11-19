import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { menuCategories } from './menu-categories.js';
import { menuCategorySizes } from './menu-category-sizes.js';
import { menuItems } from './menu-items.js';
import { offers } from './offers.js';
import { tenants } from './tenants.js';

// Kombi-Angebote (ADR 0065, Nachtrag 2026-11-19): Stammdaten je Restaurant wie die Angebote. Die Kombi selbst ist eine
// Zeile von `offers` mit `kind = 'combo'`, ihr Preis steht in `offers.price_cents`. Hier stehen ihre Bestandteile, die
// Gerichte ihrer Auswahl und die inklusiven Belaege. Geaendert wird eine Zeile nur durch Archivieren; wer etwas anders
// will, archiviert und legt neu an. Die Werte der CHECKs sind dieselben wie in `@fluvo/schemas` (offer-combo.ts).
// RLS und Rechte in Migration 0045.

// Ein Bestandteil: `quantity` Stueck („2 Pizzen" = 2), je Stueck `included_topping_count` Belaege inklusive. Auswahl
// wie beim Tagespreis: mit `category_id` die Gerichte der Kategorie (mit `size_id` nur deren Groesse) ausser den
// `exclude`-Zeilen, ohne `category_id` die `include`-Zeilen.
export const offerComboComponents = pgTable(
  'offer_combo_components',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    offerId: uuid('offer_id').notNull(),
    // Immer `combo`: Teil des Fremdschluessels auf `offers (tenant_id, id, kind)`, damit ein Bestandteil nie an einem
    // Tagespreis haengt. `kind` eines Angebots aendert die Laufzeitrolle nicht (Migration 0043).
    offerKind: text('offer_kind').notNull().default('combo'),
    sortOrder: integer('sort_order').notNull(),
    quantity: integer('quantity').notNull(),
    includedToppingCount: integer('included_topping_count').notNull().default(0),
    categoryId: uuid('category_id'),
    sizeId: uuid('size_id'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      name: 'offer_combo_components_tenant_offer_fk',
      columns: [t.tenantId, t.offerId, t.offerKind],
      foreignColumns: [offers.tenantId, offers.id, offers.kind],
    }),
    foreignKey({
      name: 'offer_combo_components_tenant_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [menuCategories.tenantId, menuCategories.id],
    }),
    // Dass die Groesse zur Kategorie gehoert, prueft der Kern (wie bei den Angeboten, ADR 0054).
    foreignKey({
      name: 'offer_combo_components_tenant_size_fk',
      columns: [t.tenantId, t.sizeId],
      foreignColumns: [menuCategorySizes.tenantId, menuCategorySizes.id],
    }),
    unique('offer_combo_components_tenant_id_id_uq').on(t.tenantId, t.id),
    // Jede Stelle einmal je Kombi unter den nicht entfernten Bestandteilen, damit ihre Reihenfolge fest ist. Der Index
    // dient auch der Rechnung, die je Kombi ihre Bestandteile liest.
    uniqueIndex('offer_combo_components_tenant_offer_sort_uq')
      .on(t.tenantId, t.offerId, t.sortOrder)
      .where(sql`${t.archivedAt} is null`),
    check('offer_combo_components_offer_kind_ck', sql`offer_kind = 'combo'`),
    check('offer_combo_components_sort_order_ck', sql`sort_order >= 0`),
    check('offer_combo_components_quantity_ck', sql`quantity >= 1`),
    check('offer_combo_components_included_topping_count_ck', sql`included_topping_count >= 0`),
    check(
      'offer_combo_components_size_needs_category_ck',
      sql`size_id is null or category_id is not null`,
    ),
  ],
);

// Gerichte der Auswahl eines Bestandteils, wie `offer_items` beim Tagespreis: `include` in der Liste einzelner
// Gerichte, `exclude` als Ausnahme der Kategorie; `size_id` leer heisst jede Groesse des Gerichts.
export const offerComboComponentItems = pgTable(
  'offer_combo_component_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    componentId: uuid('component_id').notNull(),
    itemId: uuid('item_id').notNull(),
    sizeId: uuid('size_id'),
    role: text('role').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      name: 'offer_combo_component_items_tenant_component_fk',
      columns: [t.tenantId, t.componentId],
      foreignColumns: [offerComboComponents.tenantId, offerComboComponents.id],
    }),
    foreignKey({
      name: 'offer_combo_component_items_tenant_item_fk',
      columns: [t.tenantId, t.itemId],
      foreignColumns: [menuItems.tenantId, menuItems.id],
    }),
    foreignKey({
      name: 'offer_combo_component_items_tenant_size_fk',
      columns: [t.tenantId, t.sizeId],
      foreignColumns: [menuCategorySizes.tenantId, menuCategorySizes.id],
    }),
    // Die Rechnung liest die nicht entfernten Gerichte eines Bestandteils; die Teil-Indizes unten decken das nicht ab.
    index('offer_combo_component_items_tenant_component_idx')
      .on(t.tenantId, t.componentId)
      .where(sql`${t.archivedAt} is null`),
    // Ein Gericht hoechstens einmal je Bestandteil und Groesse unter den nicht entfernten Zeilen; zwei Indizes aus
    // demselben Grund wie bei `offer_items` (eine leere Groesse zaehlte sonst als verschieden).
    uniqueIndex('offer_combo_component_items_tenant_component_item_size_uq')
      .on(t.tenantId, t.componentId, t.itemId, t.sizeId)
      .where(sql`${t.archivedAt} is null and ${t.sizeId} is not null`),
    uniqueIndex('offer_combo_component_items_tenant_component_item_any_size_uq')
      .on(t.tenantId, t.componentId, t.itemId)
      .where(sql`${t.archivedAt} is null and ${t.sizeId} is null`),
    check('offer_combo_component_items_role_ck', sql`role in ('include', 'exclude')`),
  ],
);

// Inklusive Belaege eines Bestandteils ueber den Namen des Extras, fuer alle Gerichte des Bestandteils. Der Name ist ein
// Verweis, kein Preis. Gespeichert wird er in der Form, in der die Rechnung vergleicht (`normalizeToppingName`:
// zugeschnitten, NFC, klein); so sieht der eindeutige Index ueber die Spalte selbst dasselbe als gleich an wie die
// Rechnung. Ein Index ueber `lower(name)` taete das nicht: `lower()` der Datenbank haengt von deren Sortierung ab und
// schreibt manches anders klein als JavaScript.
export const offerComboIncludedToppings = pgTable(
  'offer_combo_included_toppings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    componentId: uuid('component_id').notNull(),
    name: text('name').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      name: 'offer_combo_included_toppings_tenant_component_fk',
      columns: [t.tenantId, t.componentId],
      foreignColumns: [offerComboComponents.tenantId, offerComboComponents.id],
    }),
    // Ein Name einmal je Bestandteil unter den nicht entfernten; dient auch dem Lesen je Bestandteil.
    uniqueIndex('offer_combo_included_toppings_tenant_component_name_uq')
      .on(t.tenantId, t.componentId, t.name)
      .where(sql`${t.archivedAt} is null`),
    // Nur die normalisierte Form, so nah an `normalizeToppingName` wie SQL es erlaubt: nicht leer; vorn und hinten
    // kein Leerraum, den JavaScripts `trim()` entfernt (dieselbe Zeichenliste); NFC; klein nach ICU ohne Sprache, das
    // wie JavaScripts `toLowerCase()` die volle Unicode-Abbildung nimmt (auch „İ" und das Schluss-Sigma), unabhaengig
    // von der Sortierung der Datenbank.
    check(
      'offer_combo_included_toppings_name_ck',
      sql`name <> ''
        and name !~ '^[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]'
        and name !~ '[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]$'
        and name is nfc normalized
        and name = lower(name collate "und-x-icu")`,
    ),
  ],
);
