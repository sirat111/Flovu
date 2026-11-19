import { randomUUID } from 'node:crypto';
import type { OfferItemRole, OrderType } from '@fluvo/schemas';
import type { Client } from 'pg';
import { seedUser } from './seed-auth.js';

// Test-Seeds fuer die Speisekarten-Tabellen als Eigentuemer-Rolle (`fluvo_migrator`),
// Muster wie `seed.ts`: jede Anlage setzt `app.tenant_id` per `set_config(..., true)` auf
// den Tenant und laeuft so unter dessen RLS-Kontext (FORCE gilt auch fuer den Eigentuemer; nichts
// wird umgangen). Erfundene, erkennbar unechte Testdaten; keine Personendaten.

async function inTenant(
  migrator: Client,
  tenantId: string,
  fn: () => Promise<void>,
): Promise<void> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await fn();
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}

export async function seedMenu(
  migrator: Client,
  tenantId: string,
  overrides: { readonly id?: string; readonly version?: number } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into menus (id, tenant_id, version, updated_at) values ($1, $2, $3, now())`,
      [id, tenantId, overrides.version ?? 1],
    );
  });
  return id;
}

export async function seedCategory(
  migrator: Client,
  tenantId: string,
  menuId: string,
  overrides: { readonly id?: string; readonly name?: string; readonly sortOrder?: number } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into menu_categories (id, tenant_id, menu_id, name, sort_order) values ($1, $2, $3, $4, $5)`,
      // Ohne Namen je Aufruf ein eigener: Der Name ist je Tenant eindeutig (Migration 0030).
      [
        id,
        tenantId,
        menuId,
        overrides.name ?? `Pizza ${id.slice(0, 8)} (erfunden)`,
        overrides.sortOrder ?? 0,
      ],
    );
  });
  return id;
}

export async function seedItem(
  migrator: Client,
  tenantId: string,
  categoryId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly taxRate?: 'standard' | 'reduced';
    readonly allergens?: readonly string[];
    readonly available?: boolean;
    readonly archivedAt?: string | null;
    readonly sortOrder?: number;
    // Optionale Artikelnummer. Wird NUR dann in das INSERT aufgenommen, wenn gesetzt — so
    // bleibt das INSERT fuer alle bestehenden Aufrufer unveraendert (die Spalte kommt erst mit
    // Migration 0012). Erst Tests, die die Nummer brauchen, referenzieren die neue Spalte.
    readonly itemNumber?: string;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    if (overrides.itemNumber === undefined) {
      await migrator.query(
        `insert into menu_items
           (id, tenant_id, category_id, name, tax_rate, allergens, available, archived_at, sort_order)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
        [
          id,
          tenantId,
          categoryId,
          overrides.name ?? 'Pizza Margherita (erfunden)',
          overrides.taxRate ?? 'standard',
          JSON.stringify(overrides.allergens ?? []),
          overrides.available ?? true,
          overrides.archivedAt ?? null,
          overrides.sortOrder ?? 0,
        ],
      );
      return;
    }
    await migrator.query(
      `insert into menu_items
         (id, tenant_id, category_id, name, tax_rate, allergens, available, archived_at, sort_order,
          item_number)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
      [
        id,
        tenantId,
        categoryId,
        overrides.name ?? 'Pizza Margherita (erfunden)',
        overrides.taxRate ?? 'standard',
        JSON.stringify(overrides.allergens ?? []),
        overrides.available ?? true,
        overrides.archivedAt ?? null,
        overrides.sortOrder ?? 0,
        overrides.itemNumber,
      ],
    );
  });
  return id;
}

// Groesse einer Kategorie (ADR 0054). Der Name steht nur hier; der Preis je Gericht an `menu_item_variants`.
export async function seedCategorySize(
  migrator: Client,
  tenantId: string,
  categoryId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly sortOrder?: number;
    readonly archivedAt?: string | null;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into menu_category_sizes (id, tenant_id, category_id, name, sort_order, archived_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        tenantId,
        categoryId,
        overrides.name ?? 'klein',
        overrides.sortOrder ?? 0,
        overrides.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Name der einzigen Variante eines Gerichts ohne Groessen (wie im Kern).
const SINGLE_PRICE_NAME = 'Standard';

// Preis eines Gerichts. Mit dem Namen „Standard" der Einheitspreis eines Gerichts ohne Groessen; jeder andere Name ist
// eine Groesse der Kategorie des Gerichts: Gibt es sie unter den nicht entfernten noch nicht (ohne Gross/klein),
// entsteht sie mit `sortOrder` als Reihenfolge. So bleibt `seedVariant(…, { name: 'klein' })` ein Gericht mit der
// Groesse „klein".
export async function seedVariant(
  migrator: Client,
  tenantId: string,
  itemId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly priceCents?: number;
    readonly sortOrder?: number;
    readonly archivedAt?: string | null;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  const name = overrides.name ?? 'klein';
  await inTenant(migrator, tenantId, async () => {
    let sizeId: string | null = null;
    if (name !== SINGLE_PRICE_NAME) {
      const existing = await migrator.query<{ id: string }>(
        `select s.id from menu_category_sizes s
           join menu_items i on i.category_id = s.category_id and i.tenant_id = s.tenant_id
          where i.id = $1 and s.archived_at is null and lower(s.name) = lower($2)`,
        [itemId, name],
      );
      sizeId = existing.rows[0]?.id ?? null;
      if (sizeId === null) {
        const created = await migrator.query<{ id: string }>(
          `insert into menu_category_sizes (tenant_id, category_id, name, sort_order)
           select tenant_id, category_id, $2::text, $3::integer from menu_items where id = $1
           returning id`,
          [itemId, name, overrides.sortOrder ?? 0],
        );
        sizeId = created.rows[0]?.id ?? null;
      }
    }
    await migrator.query(
      `insert into menu_item_variants
         (id, tenant_id, item_id, size_id, name, price_cents, sort_order, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        itemId,
        sizeId,
        sizeId === null ? name : null,
        overrides.priceCents ?? 795,
        overrides.sortOrder ?? 0,
        overrides.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Pflicht-Auswahl am Gericht (Migration 0032, ADR 0055): eine Wahlgruppe, etwa „Nudelsorte“.
export async function seedChoiceGroup(
  migrator: Client,
  tenantId: string,
  itemId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly sortOrder?: number;
    readonly archivedAt?: string | null;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into menu_item_choice_groups (id, tenant_id, item_id, name, sort_order, archived_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        tenantId,
        itemId,
        overrides.name ?? 'Nudelsorte (erfunden)',
        overrides.sortOrder ?? 0,
        overrides.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Eine Option einer Wahlgruppe mit pauschalem Aufpreis (ADR 0055).
export async function seedChoice(
  migrator: Client,
  tenantId: string,
  params: {
    readonly itemId: string;
    readonly groupId: string;
    readonly id?: string;
    readonly name?: string;
    readonly surchargeCents?: number;
    readonly sortOrder?: number;
    readonly archivedAt?: string | null;
  },
): Promise<string> {
  const id = params.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into menu_item_choices
         (id, tenant_id, item_id, group_id, name, surcharge_cents, sort_order, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        params.itemId,
        params.groupId,
        params.name ?? 'Rigatoni (erfunden)',
        params.surchargeCents ?? 0,
        params.sortOrder ?? 0,
        params.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Extra zu einem Artikel (`menu_options`) — OHNE Preis; der Aufpreis haengt an der Groesse und
// steht je Paar (Extra × Variante) in `menu_option_variant_prices`. `archived_at`
// „entfernt = archiviert" (null = aktiv). Als Eigentuemer unter Tenant-Kontext (FORCE RLS bleibt aktiv).
export async function seedOption(
  migrator: Client,
  tenantId: string,
  itemId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly sortOrder?: number;
    readonly archivedAt?: string | null;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into menu_options (id, tenant_id, item_id, name, sort_order, archived_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        tenantId,
        itemId,
        overrides.name ?? 'extra Zwiebeln (erfunden)',
        overrides.sortOrder ?? 0,
        overrides.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Zutat eines Gerichts (`menu_item_ingredients`) mit dem Ausgleich, den der Inhaber je Gericht und Zutat
// festlegt (ADR 0049). Schreiben darf bis zur Pflege-Seite nur der Eigentuemer, unter Tenant-Kontext.
export async function seedIngredient(
  migrator: Client,
  tenantId: string,
  itemId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly creditCents?: number;
    readonly sortOrder?: number;
    readonly archivedAt?: string | null;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into menu_item_ingredients
         (id, tenant_id, item_id, name, credit_cents, sort_order, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        itemId,
        overrides.name ?? 'Champignons (erfunden)',
        overrides.creditCents ?? 0,
        overrides.sortOrder ?? 0,
        overrides.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Aufpreis eines Extras je Variante (`menu_option_variant_prices`) — ein direkter Wert je Paar
// (`option_id`, `variant_id`), `surcharge_cents` >= 0 (kein Faktor, keine Staffel). `item_id` wird
// mitgefuehrt, damit die dreispaltigen Fremdschluessel Option UND Variante an DENSELBEN Artikel binden.
// Als Eigentuemer unter Tenant-Kontext.
export async function seedOptionVariantPrice(
  migrator: Client,
  tenantId: string,
  params: {
    readonly itemId: string;
    readonly optionId: string;
    readonly variantId: string;
    readonly surchargeCents: number;
    readonly id?: string;
  },
): Promise<string> {
  const id = params.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into menu_option_variant_prices
         (id, tenant_id, item_id, option_id, variant_id, surcharge_cents)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, tenantId, params.itemId, params.optionId, params.variantId, params.surchargeCents],
    );
  });
  return id;
}

// Tagespreis-Angebot (ADR 0065). Ohne Angabe gilt es jeden Tag (alle sieben Wochentage) fuer alle Bestellarten, als
// Liste einzelner Gerichte (`categoryId` leer). Mit `categoryId` gilt es fuer die Kategorie, mit `sizeId` nur fuer
// deren Groesse; Ausnahmen kommen als `exclude`-Zeilen ueber `seedOfferItem`.
export async function seedDailyPriceOffer(
  migrator: Client,
  tenantId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly priceCents?: number;
    readonly weekdays?: readonly number[];
    readonly orderTypes?: readonly OrderType[];
    readonly active?: boolean;
    readonly categoryId?: string | null;
    readonly sizeId?: string | null;
    readonly archivedAt?: string | null;
    readonly holidays?: boolean;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into offers
         (id, tenant_id, kind, name, price_cents, weekdays, order_types, active, category_id, size_id, archived_at,
          holidays)
       values ($1, $2, 'daily_price', $3, $4, $5::integer[], $6::text[], $7, $8, $9, $10, $11)`,
      [
        id,
        tenantId,
        overrides.name ?? 'Pizzatag (erfunden)',
        overrides.priceCents ?? 700,
        overrides.weekdays ?? [0, 1, 2, 3, 4, 5, 6],
        overrides.orderTypes ?? ['delivery', 'pickup', 'takeaway'],
        overrides.active ?? true,
        overrides.categoryId ?? null,
        overrides.sizeId ?? null,
        overrides.archivedAt ?? null,
        overrides.holidays ?? false,
      ],
    );
  });
  return id;
}

// Der Inhaber des Restaurants (je Restaurant hoechstens einer), sonst ein neu angelegter erfundener.
async function ownerOf(migrator: Client, tenantId: string): Promise<string> {
  let owner: string | undefined;
  await inTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ id: string }>(
      `select id from users where tenant_id = $1 and role = 'owner'`,
      [tenantId],
    );
    owner = res.rows[0]?.id;
  });
  return (
    owner ??
    seedUser(migrator, tenantId, {
      role: 'owner',
      pinHash: null,
      displayName: 'Inhaber (erfunden)',
    })
  );
}

// Ein Feiertag, an dem Angebote mit Feiertags-Geltung zusaetzlich gelten (ADR 0065, Variante B). Ohne `createdBy` hat
// ihn der Inhaber des Restaurants eingetragen.
export async function seedOfferHoliday(
  migrator: Client,
  tenantId: string,
  holiday: {
    readonly date: string;
    readonly id?: string;
    readonly label?: string | null;
    readonly createdBy?: string;
    readonly archivedAt?: string | null;
  },
): Promise<string> {
  const id = holiday.id ?? randomUUID();
  const createdBy = holiday.createdBy ?? (await ownerOf(migrator, tenantId));
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into offer_holidays (id, tenant_id, holiday_date, label, created_by, archived_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, tenantId, holiday.date, holiday.label ?? null, createdBy, holiday.archivedAt ?? null],
    );
  });
  return id;
}

// Ein Gericht eines Angebots: `include` in der Liste einzelner Gerichte, `exclude` als Ausnahme der Kategorie.
export async function seedOfferItem(
  migrator: Client,
  tenantId: string,
  params: {
    readonly offerId: string;
    readonly itemId: string;
    readonly id?: string;
    readonly sizeId?: string | null;
    readonly role?: OfferItemRole;
    readonly archivedAt?: string | null;
  },
): Promise<string> {
  const id = params.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into offer_items (id, tenant_id, offer_id, item_id, size_id, role, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        params.offerId,
        params.itemId,
        params.sizeId ?? null,
        params.role ?? 'include',
        params.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Kombi-Angebot (ADR 0065, Nachtrag 2026-11-19): Art `combo`, ohne Kategorie und Groesse; `price_cents` ist der
// Kombipreis. Ohne Angabe gilt es jeden Tag fuer alle Bestellarten. Bestandteile kommen ueber `seedComboComponent`.
export async function seedComboOffer(
  migrator: Client,
  tenantId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly priceCents?: number;
    readonly weekdays?: readonly number[];
    readonly orderTypes?: readonly OrderType[];
    readonly active?: boolean;
    readonly archivedAt?: string | null;
    readonly holidays?: boolean;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into offers (id, tenant_id, kind, name, price_cents, weekdays, order_types, active, archived_at, holidays)
       values ($1, $2, 'combo', $3, $4, $5::integer[], $6::text[], $7, $8, $9)`,
      [
        id,
        tenantId,
        overrides.name ?? 'Pizza-Kombi (erfunden)',
        overrides.priceCents ?? 2800,
        overrides.weekdays ?? [0, 1, 2, 3, 4, 5, 6],
        overrides.orderTypes ?? ['delivery', 'pickup', 'takeaway'],
        overrides.active ?? true,
        overrides.archivedAt ?? null,
        overrides.holidays ?? false,
      ],
    );
  });
  return id;
}

// Ein Bestandteil einer Kombi: `quantity` Stueck („2 Pizzen" = 2), je Stueck `includedToppingCount` Belaege inklusive.
// Mit `categoryId` waehlt er die Gerichte der Kategorie (mit `sizeId` nur deren Groesse) ausser den `exclude`-Zeilen,
// ohne `categoryId` die `include`-Zeilen (`seedComboComponentItem`).
export async function seedComboComponent(
  migrator: Client,
  tenantId: string,
  params: {
    readonly offerId: string;
    readonly id?: string;
    readonly sortOrder?: number;
    readonly quantity?: number;
    readonly includedToppingCount?: number;
    readonly categoryId?: string | null;
    readonly sizeId?: string | null;
    readonly archivedAt?: string | null;
  },
): Promise<string> {
  const id = params.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into offer_combo_components
         (id, tenant_id, offer_id, sort_order, quantity, included_topping_count, category_id, size_id, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        tenantId,
        params.offerId,
        params.sortOrder ?? 0,
        params.quantity ?? 1,
        params.includedToppingCount ?? 0,
        params.categoryId ?? null,
        params.sizeId ?? null,
        params.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Ein Gericht der Auswahl eines Bestandteils: `include` in der Liste, `exclude` als Ausnahme der Kategorie. `sizeId`
// leer heisst jede Groesse des Gerichts.
export async function seedComboComponentItem(
  migrator: Client,
  tenantId: string,
  params: {
    readonly componentId: string;
    readonly itemId: string;
    readonly id?: string;
    readonly sizeId?: string | null;
    readonly role?: OfferItemRole;
    readonly archivedAt?: string | null;
  },
): Promise<string> {
  const id = params.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into offer_combo_component_items (id, tenant_id, component_id, item_id, size_id, role, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        params.componentId,
        params.itemId,
        params.sizeId ?? null,
        params.role ?? 'include',
        params.archivedAt ?? null,
      ],
    );
  });
  return id;
}

// Ein inklusiver Belag eines Bestandteils, ueber den Namen des Extras. Gespeichert wird der normalisierte Name
// (`normalizeToppingName`); der Aufrufer reicht ihn so herein.
export async function seedIncludedTopping(
  migrator: Client,
  tenantId: string,
  params: {
    readonly componentId: string;
    readonly name: string;
    readonly id?: string;
    readonly archivedAt?: string | null;
  },
): Promise<string> {
  const id = params.id ?? randomUUID();
  await inTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into offer_combo_included_toppings (id, tenant_id, component_id, name, archived_at)
       values ($1, $2, $3, $4, $5)`,
      [id, tenantId, params.componentId, params.name, params.archivedAt ?? null],
    );
  });
  return id;
}
