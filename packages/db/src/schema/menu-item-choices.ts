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
import { menuItems } from './menu-items.js';
import { tenants } from './tenants.js';

// Pflicht-Auswahl am Gericht (ADR 0055): eine Wahlgruppe wie „Nudelsorte“, aus der die Annahme genau eine Option
// waehlen muss. Der Unique `(tenant_id, item_id, id)` ist Ziel des dreispaltigen Fremdschluessels der Optionen: Eine
// Option gehoert immer zu einer Gruppe desselben Gerichts. Entfernen heisst archivieren.
export const menuItemChoiceGroups = pgTable(
  'menu_item_choice_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    itemId: uuid('item_id').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.itemId],
      foreignColumns: [menuItems.tenantId, menuItems.id],
    }),
    unique('menu_item_choice_groups_tenant_item_id_uq').on(t.tenantId, t.itemId, t.id),
    // Je Gericht jeder Gruppenname einmal unter den aktiven, ohne Gross/klein.
    uniqueIndex('menu_item_choice_groups_tenant_item_name_uq')
      .on(t.tenantId, t.itemId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
  ],
);

// Eine Option einer Wahlgruppe mit pauschalem Aufpreis (nicht je Groesse; 0 erlaubt).
export const menuItemChoices = pgTable(
  'menu_item_choices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    itemId: uuid('item_id').notNull(),
    groupId: uuid('group_id').notNull(),
    name: text('name').notNull(),
    surchargeCents: integer('surcharge_cents').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.itemId, t.groupId],
      foreignColumns: [
        menuItemChoiceGroups.tenantId,
        menuItemChoiceGroups.itemId,
        menuItemChoiceGroups.id,
      ],
    }),
    index('menu_item_choices_tenant_item_idx').on(t.tenantId, t.itemId),
    // Je Gruppe jeder Optionsname einmal unter den aktiven, ohne Gross/klein.
    uniqueIndex('menu_item_choices_tenant_group_name_uq')
      .on(t.tenantId, t.groupId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('menu_item_choices_surcharge_cents_ck', sql`surcharge_cents >= 0`),
  ],
);
