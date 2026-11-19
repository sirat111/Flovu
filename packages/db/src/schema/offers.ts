import { sql } from 'drizzle-orm';
import {
  boolean,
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
import { tenants } from './tenants.js';

// Angebote (ADR 0065 Punkt 2): Teil der einen Karte, Stammdaten je Restaurant. Entfernen heisst archivieren, damit
// eingefrorene Bestellungen und das Protokoll lesbar bleiben. Die Werte der CHECKs sind dieselben wie in
// `@fluvo/schemas` (offer.ts, order-type.ts).
//
// Auswahl als Regel, nicht als Liste von Varianten: Mit `category_id` gilt das Angebot fuer jedes Gericht der Kategorie
// (mit `size_id` nur in dieser Groesse) ausser den `exclude`-Zeilen in `offer_items`, auch fuer spaeter angelegte
// Gerichte. Ohne `category_id` gilt es nur fuer die `include`-Zeilen. Art und Auswahl-Modus bleiben, wie das Angebot
// angelegt wurde.
//
// Eine Kombi (`kind = 'combo'`, ADR 0065 Nachtrag 2026-11-19) waehlt je Bestandteil aus (offer-combos.ts) und traegt
// deshalb weder `category_id` noch `size_id`. `price_cents` ist bei ihr der Kombipreis: dieselbe Bedeutung „Preis des
// Angebots" wie der Tagespreis, mit demselben CHECK (> 0), denselben Rechten und demselben Pflegeweg; eine eigene
// Spalte haette nur eine der beiden Spalten je Zeile leer gelassen.
export const offers = pgTable(
  'offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    priceCents: integer('price_cents').notNull(),
    // Menge der Wochentage, 0 = Sonntag wie `opening_hours`; „taeglich" sind alle sieben. Leer nur, wenn das Angebot
    // allein an Feiertagen gilt.
    weekdays: integer('weekdays').array().notNull(),
    // Gilt zusaetzlich an den Feiertagen, die der Inhaber in `offer_holidays` eintraegt (ADR 0065, Variante B). Ein
    // Feiertag kommt nur dazu, er schaltet nie ein Angebot seines Wochentags ab.
    holidays: boolean('holidays').notNull().default(false),
    // Einschraenkung nur nach Bestellart, nie nach Kanal (Regel 3).
    orderTypes: text('order_types').array().notNull(),
    active: boolean('active').notNull().default(true),
    categoryId: uuid('category_id'),
    sizeId: uuid('size_id'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      name: 'offers_tenant_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [menuCategories.tenantId, menuCategories.id],
    }),
    // Dass die Groesse zur Kategorie gehoert, prueft der Kern (wie bei den Varianten, ADR 0054).
    foreignKey({
      name: 'offers_tenant_size_fk',
      columns: [t.tenantId, t.sizeId],
      foreignColumns: [menuCategorySizes.tenantId, menuCategorySizes.id],
    }),
    unique('offers_tenant_id_id_uq').on(t.tenantId, t.id),
    // Ziel des Fremdschluessels der Kombi-Bestandteile: So haengt ein Bestandteil nur an einem Angebot der Art `combo`.
    unique('offers_tenant_id_id_kind_uq').on(t.tenantId, t.id, t.kind),
    // Die Rechnung liest je Bestellung alle nicht entfernten Angebote des Restaurants.
    index('offers_tenant_current_idx')
      .on(t.tenantId)
      .where(sql`${t.archivedAt} is null`),
    check('offers_kind_ck', sql`kind in ('daily_price', 'combo')`),
    // Die Kombi waehlt je Bestandteil aus, nie am Angebot.
    check(
      'offers_combo_selection_ck',
      sql`kind <> 'combo' or (category_id is null and size_id is null)`,
    ),
    check('offers_name_ck', sql`btrim(name) <> ''`),
    check('offers_price_cents_ck', sql`price_cents > 0`),
    // Ohne Unterabfrage (in einem CHECK nicht erlaubt): genau eine Dimension, nur 0–6, kein NULL, jeder Tag hoechstens
    // einmal. Die leere Menge hat keine Dimension (`array_ndims` ist NULL) und steht deshalb fuer sich; ob sie erlaubt
    // ist, sagt `offers_days_ck`.
    check(
      'offers_weekdays_ck',
      sql`cardinality(weekdays) = 0
        or (array_ndims(weekdays) = 1
        and cardinality(weekdays) between 1 and 7
        and weekdays <@ array[0, 1, 2, 3, 4, 5, 6]
        and array_position(weekdays, null) is null
        and cardinality(array_positions(weekdays, 0)) <= 1
        and cardinality(array_positions(weekdays, 1)) <= 1
        and cardinality(array_positions(weekdays, 2)) <= 1
        and cardinality(array_positions(weekdays, 3)) <= 1
        and cardinality(array_positions(weekdays, 4)) <= 1
        and cardinality(array_positions(weekdays, 5)) <= 1
        and cardinality(array_positions(weekdays, 6)) <= 1)`,
    ),
    // Ein Angebot gilt an mindestens einem Tag: an einem Wochentag oder an eingetragenen Feiertagen.
    check('offers_days_ck', sql`cardinality(weekdays) >= 1 or holidays`),
    check(
      'offers_order_types_ck',
      sql`array_ndims(order_types) = 1
        and cardinality(order_types) between 1 and 3
        and order_types <@ array['delivery', 'pickup', 'takeaway']::text[]
        and array_position(order_types, null) is null
        and cardinality(array_positions(order_types, 'delivery')) <= 1
        and cardinality(array_positions(order_types, 'pickup')) <= 1
        and cardinality(array_positions(order_types, 'takeaway')) <= 1`,
    ),
    check('offers_size_needs_category_ck', sql`size_id is null or category_id is not null`),
  ],
);

// Gerichte eines Angebots: `include` in der Liste einzelner Gerichte, `exclude` als Ausnahme der Kategorie. `size_id`
// leer heisst jede Groesse des Gerichts. Geaendert wird eine Zeile nur durch Archivieren.
export const offerItems = pgTable(
  'offer_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    offerId: uuid('offer_id').notNull(),
    itemId: uuid('item_id').notNull(),
    sizeId: uuid('size_id'),
    role: text('role').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      name: 'offer_items_tenant_offer_fk',
      columns: [t.tenantId, t.offerId],
      foreignColumns: [offers.tenantId, offers.id],
    }),
    foreignKey({
      name: 'offer_items_tenant_item_fk',
      columns: [t.tenantId, t.itemId],
      foreignColumns: [menuItems.tenantId, menuItems.id],
    }),
    foreignKey({
      name: 'offer_items_tenant_size_fk',
      columns: [t.tenantId, t.sizeId],
      foreignColumns: [menuCategorySizes.tenantId, menuCategorySizes.id],
    }),
    // Die Rechnung liest die nicht entfernten Gerichte eines Angebots; die Teil-Indizes unten decken das nicht ab.
    index('offer_items_tenant_offer_idx')
      .on(t.tenantId, t.offerId)
      .where(sql`${t.archivedAt} is null`),
    // Ein Gericht hoechstens einmal je Angebot und Groesse unter den nicht entfernten Zeilen. Zwei Indizes, weil eine
    // leere Groesse („jede Groesse") sonst als verschieden von jeder anderen leeren Groesse zaehlte. Dass ein Gericht
    // nicht zugleich mit „jede Groesse" und einer bestimmten Groesse steht, laesst sich ohne Unterabfrage nicht
    // erzwingen; das weist der Kern beim Pflegen ab.
    uniqueIndex('offer_items_tenant_offer_item_size_uq')
      .on(t.tenantId, t.offerId, t.itemId, t.sizeId)
      .where(sql`${t.archivedAt} is null and ${t.sizeId} is not null`),
    uniqueIndex('offer_items_tenant_offer_item_any_size_uq')
      .on(t.tenantId, t.offerId, t.itemId)
      .where(sql`${t.archivedAt} is null and ${t.sizeId} is null`),
    check('offer_items_role_ck', sql`role in ('include', 'exclude')`),
  ],
);
