import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AssignMenuItemPriceSizeInputSchema,
  CategorySizeActionInputSchema,
  CategorySizeRefPayloadSchema,
  CreateCategorySizeInputSchema,
  MAX_CATEGORY_SIZES,
  MoveCategorySizeInputSchema,
  RemoveMenuItemSizePriceInputSchema,
  RenameCategorySizeInputSchema,
  SetMenuItemSinglePriceInputSchema,
  SetMenuItemSizePriceInputSchema,
  SINGLE_PRICE_VARIANT_NAME,
  type AssignMenuItemPriceSizeInput,
  type CategorySizeActionInput,
  type CreateCategorySizeInput,
  type MoveCategorySizeInput,
  type RemoveMenuItemSizePriceInput,
  type RenameCategorySizeInput,
  type SetMenuItemSinglePriceInput,
  type SetMenuItemSizePriceInput,
  type SizeSurcharge,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { lockOpenCategory } from './menu-category-commands.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { assertAffected, assertRecorded, isUniqueViolation, TENANT } from './sql-helpers.js';

// Groessen einer Kategorie und der Preis eines Gerichts je Groesse (ADR 0054), nur fuer den Inhaber.
//
// Sperrreihenfolge Karte → Kategorien nach ID → Gericht → Extras → Varianten nach ID → Aufpreise (ADR 0054 Nachtrag):
// Die Groessen-Befehle sperren die Kategorie mit FOR UPDATE, die Preis-Befehle, das Anlegen und das Umhaengen eines
// Gerichts mit FOR SHARE. So kann eine Groesse nie entfernt werden, waehrend ein Gericht gerade einen Preis in ihr
// bekommt oder mit ihm die Kategorie wechselt. Einzige Ausnahme: `restoreMenuOption` sperrt erst das Extra, dann das
// Gericht (FOR SHARE). Der Preis-Befehl sperrt nur aktive Extras (FOR KEY SHARE); ein entferntes, das gerade
// zurueckkommt, gehoert nicht dazu.
//
// Entfernen heisst archivieren, fuer Groesse und Preis. Ein Gericht auf der Karte behaelt immer mindestens einen Preis
// (`would_leave_item_without_price`, `last_price`); ein von der Karte genommenes darf seinen letzten verlieren. Das
// Protokoll traegt nur IDs und Cent, nie einen Namen (ADR 0052).

// Name des partiellen Unique-Index aus Migration 0031 (je Kategorie, ohne Gross/klein, nur nicht entfernte).
const SIZE_NAME_UNIQUE_INDEX = 'menu_category_sizes_tenant_category_name_uq';

const SIZE_INVARIANT_MESSAGE =
  'Groesse aendern trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

export type CreateCategorySizeResult =
  | { readonly ok: true; readonly sizeId: string }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        | 'name_taken'
        | 'too_many_sizes'
        | 'idempotency_key_reused';
    };

export type CategorySizeCommandResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'name_taken';
    }
  // Gerichte auf der Karte, die danach ohne Preis waeren.
  | {
      readonly ok: false;
      readonly error: 'would_leave_item_without_price';
      readonly item_ids: readonly string[];
    };

export type SetMenuItemSizePriceResult =
  | { readonly ok: true; readonly changed: boolean; readonly variantId: string }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        // Das Gericht hat einen Einheitspreis; beides zugleich gibt es nicht.
        | 'has_single_price'
        // Fuer ein aktives Extra fehlt der Aufpreis in dieser Groesse.
        | 'price_missing';
    };

export type RemoveMenuItemSizePriceResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'last_price';
    };

// Die Eingabe darf die UUID gross schreiben; die Datenbank liefert sie klein.
const lower = (id: string) => id.toLowerCase();

// Kategorie einer Groesse, ohne Sperre. `undefined`: unbekannt oder fremd.
async function categoryOfSize(
  tx: Tx,
  sizeId: string,
): Promise<{ readonly category_id: string; readonly archived: boolean } | undefined> {
  const res = await tx.execute<{ category_id: string; archived_at: Date | null }>(sql`
    select category_id, archived_at from menu_category_sizes
     where id = ${sizeId} and tenant_id = ${TENANT}
  `);
  const row = res.rows[0];
  return row === undefined
    ? undefined
    : { category_id: row.category_id, archived: row.archived_at !== null };
}

export async function createCategorySize(
  tx: Tx,
  input: CreateCategorySizeInput,
  deps: IdSource,
): Promise<CreateCategorySizeResult> {
  const parsed = CreateCategorySizeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_sizes').ok) return { ok: false, error: 'forbidden' };
  if (!(await lockOpenCategory(tx, data.category_id, 'update'))) {
    return { ok: false, error: 'not_found' };
  }

  // Erst unter der Sperre: Eine gleichzeitige Wiederholung mit demselben Schluessel sieht so die erste Anlage.
  if (data.idempotency_key !== undefined) {
    const earlier = await earlierCreation(tx, data.idempotency_key, data.category_id);
    if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
    if (earlier !== undefined) return { ok: true, sizeId: earlier };
  }

  const stand = await tx.execute<{ n: string | number; next: string | number }>(sql`
    select count(*) as n, coalesce(max(sort_order) + 1, 0) as next
      from menu_category_sizes
     where tenant_id = ${TENANT} and category_id = ${data.category_id} and archived_at is null
  `);
  if (Number(stand.rows[0]?.n ?? 0) >= MAX_CATEGORY_SIZES) {
    return { ok: false, error: 'too_many_sizes' };
  }
  const sortOrder = Number(stand.rows[0]?.next ?? 0);

  const sizeId = deps.newId();
  // Doppelter Name ohne Vorab-SELECT: Der Unique-Index entscheidet. Der SAVEPOINT haelt die aeussere Transaktion nach
  // der Verletzung benutzbar.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into menu_category_sizes (id, tenant_id, category_id, name, sort_order)
        values (${sizeId}, ${TENANT}, ${data.category_id}, ${data.name}, ${sortOrder})
      `);
    });
  } catch (error) {
    if (isUniqueViolation(error, SIZE_NAME_UNIQUE_INDEX)) return { ok: false, error: 'name_taken' };
    throw error;
  }

  const event = await appendOrderEvent(tx, {
    type: 'menu_category_size.created',
    actor: data.actor,
    payload: { category_id: lower(data.category_id), size_id: sizeId },
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  assertRecorded(event, 'createCategorySize: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, sizeId };
}

// Die Anlage zu einem Schluessel. `other`: Der Schluessel gehoert zu einem anderen Ereignis oder einer anderen Kategorie.
async function earlierCreation(
  tx: Tx,
  key: string,
  categoryId: string,
): Promise<string | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_category_size.created') return 'other';
  const payload = CategorySizeRefPayloadSchema.parse(row.payload);
  return payload.category_id === lower(categoryId) ? payload.size_id : 'other';
}

export async function renameCategorySize(
  tx: Tx,
  input: RenameCategorySizeInput,
  _deps: Clock,
): Promise<CategorySizeCommandResult> {
  const parsed = RenameCategorySizeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_sizes').ok) return { ok: false, error: 'forbidden' };

  // Wie Verschieben und Entfernen: nur in einer nicht entfernten Kategorie, unter ihrer Sperre.
  const size = await categoryOfSize(tx, data.size_id);
  if (size === undefined || size.archived) return { ok: false, error: 'not_found' };
  if (!(await lockOpenCategory(tx, size.category_id, 'update'))) {
    return { ok: false, error: 'not_found' };
  }

  const res = await tx.execute<{ name: string; category_id: string }>(sql`
    select name, category_id from menu_category_sizes
     where id = ${data.size_id} and tenant_id = ${TENANT} and archived_at is null
       for update
  `);
  const current = res.rows[0];
  if (current === undefined) return { ok: false, error: 'not_found' };
  if (current.name === data.name) return { ok: true, changed: false };

  try {
    await tx.transaction(async (sp) => {
      const upd = await sp.execute(
        sql`update menu_category_sizes set name = ${data.name} where id = ${data.size_id}`,
      );
      assertAffected(upd, SIZE_INVARIANT_MESSAGE);
    });
  } catch (error) {
    if (isUniqueViolation(error, SIZE_NAME_UNIQUE_INDEX)) return { ok: false, error: 'name_taken' };
    throw error;
  }

  await appendOrderEvent(tx, {
    type: 'menu_category_size.renamed',
    actor: data.actor,
    payload: { category_id: current.category_id, size_id: lower(data.size_id) },
  });
  return { ok: true, changed: true };
}

export async function moveCategorySize(
  tx: Tx,
  input: MoveCategorySizeInput,
  _deps: Clock,
): Promise<CategorySizeCommandResult> {
  const parsed = MoveCategorySizeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_sizes').ok) return { ok: false, error: 'forbidden' };

  const size = await categoryOfSize(tx, data.size_id);
  if (size === undefined || size.archived) return { ok: false, error: 'not_found' };
  if (!(await lockOpenCategory(tx, size.category_id, 'update'))) {
    return { ok: false, error: 'not_found' };
  }

  // Unter der Sperre der Kategorie gelesen: Kein anderer Groessen-Befehl dieser Kategorie laeuft dazwischen.
  const res = await tx.execute<{ id: string; sort_order: string | number }>(sql`
    select id, sort_order from menu_category_sizes
     where tenant_id = ${TENANT} and category_id = ${size.category_id} and archived_at is null
     order by sort_order, id
  `);
  const rows = res.rows;
  const from = rows.findIndex((r) => r.id === lower(data.size_id));
  const moving = rows[from];
  if (moving === undefined) return { ok: false, error: 'not_found' };
  const to = Math.min(data.position, rows.length - 1);
  if (to === from) return { ok: true, changed: false };

  const next = rows.filter((r) => r !== moving);
  next.splice(to, 0, moving);
  for (const [index, row] of next.entries()) {
    if (Number(row.sort_order) === index) continue;
    const upd = await tx.execute(
      sql`update menu_category_sizes set sort_order = ${index} where id = ${row.id}`,
    );
    assertAffected(upd, SIZE_INVARIANT_MESSAGE);
  }

  await appendOrderEvent(tx, {
    type: 'menu_category_size.moved',
    actor: data.actor,
    payload: { category_id: size.category_id, size_id: moving.id, from, to },
  });
  return { ok: true, changed: true };
}

export async function removeCategorySize(
  tx: Tx,
  input: CategorySizeActionInput,
  deps: Clock,
): Promise<CategorySizeCommandResult> {
  const parsed = CategorySizeActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_sizes').ok) return { ok: false, error: 'forbidden' };

  const size = await categoryOfSize(tx, data.size_id);
  if (size === undefined) return { ok: false, error: 'not_found' };
  if (size.archived) return { ok: true, changed: false };
  if (!(await lockOpenCategory(tx, size.category_id, 'update'))) {
    return { ok: false, error: 'not_found' };
  }
  const locked = await tx.execute<{ archived_at: Date | null }>(sql`
    select archived_at from menu_category_sizes where tenant_id = ${TENANT} and id = ${data.size_id} for update
  `);
  if (locked.rows[0]?.archived_at !== null) return { ok: true, changed: false };

  // Die Gerichte mit einem Preis in dieser Groesse, nach ID gesperrt: Ein gleichzeitiges Entfernen eines Preises wartet.
  const items = await tx.execute<{ id: string; archived_at: Date | null }>(sql`
    select i.id, i.archived_at from menu_items i
     where i.tenant_id = ${TENANT}
       and i.id in (select v.item_id from menu_item_variants v
                     where v.tenant_id = ${TENANT} and v.size_id = ${data.size_id} and v.archived_at is null)
     order by i.id
       for update
  `);
  const onMenu = items.rows.filter((r) => r.archived_at === null).map((r) => r.id);
  if (onMenu.length > 0) {
    const others = await tx.execute<{ item_id: string }>(sql`
      select distinct item_id from menu_item_variants
       where tenant_id = ${TENANT} and archived_at is null
         and size_id is distinct from ${data.size_id}
         and item_id in (${sql.join(
           onMenu.map((id) => sql`${id}`),
           sql`, `,
         )})
    `);
    const priced = new Set(others.rows.map((r) => r.item_id));
    const left = onMenu.filter((id) => !priced.has(id));
    if (left.length > 0) {
      return { ok: false, error: 'would_leave_item_without_price', item_ids: left };
    }
  }

  const now = deps.now();
  const archived = await tx.execute<{ id: string }>(sql`
    update menu_item_variants set archived_at = ${now}
     where tenant_id = ${TENANT} and size_id = ${data.size_id} and archived_at is null
     returning id
  `);
  const upd = await tx.execute(sql`
    update menu_category_sizes set archived_at = ${now}
     where id = ${data.size_id} and archived_at is null
  `);
  assertAffected(upd, SIZE_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_category_size.archived',
    actor: data.actor,
    payload: {
      category_id: size.category_id,
      size_id: lower(data.size_id),
      variant_ids: archived.rows.map((r) => r.id).sort(),
    },
  });
  return { ok: true, changed: true };
}

type LockedItem = { readonly category_id: string; readonly archived: boolean };

// Sperrt die Kategorie des Gerichts (FOR SHARE) und dann das Gericht. `undefined`: unbekannt, fremd, oder die Kategorie
// wechselte zwischen Lesen und Sperren (dann gilt der neue Stand beim naechsten Versuch).
async function lockItemInCategory(tx: Tx, itemId: string): Promise<LockedItem | undefined> {
  const res = await tx.execute<{ category_id: string }>(sql`
    select category_id from menu_items where id = ${itemId} and tenant_id = ${TENANT}
  `);
  const first = res.rows[0];
  if (first === undefined) return undefined;
  if (!(await lockOpenCategory(tx, first.category_id, 'share'))) return undefined;
  const locked = await tx.execute<{ category_id: string; archived_at: Date | null }>(sql`
    select category_id, archived_at from menu_items where id = ${itemId} and tenant_id = ${TENANT} for update
  `);
  const row = locked.rows[0];
  if (row === undefined || row.category_id !== first.category_id) return undefined;
  return { category_id: row.category_id, archived: row.archived_at !== null };
}

type VariantRow = {
  id: string;
  price_cents: string | number;
  archived_at: Date | null;
};

// Aktive Extras des Gerichts, vor jeder Variante gesperrt (FOR KEY SHARE, dieselbe Sperre wie spaeter der
// Fremdschluessel eines neuen Satzes): Ein laufendes Entfernen, Wiederherstellen oder Aendern eines Extras ist dann
// abgeschlossen und sichtbar, und kein Befehl haelt eine Variante, waehrend er auf ein Extra wartet.
async function lockActiveOptions(tx: Tx, itemId: string): Promise<ReadonlySet<string>> {
  const options = await tx.execute<{ id: string }>(sql`
    select id from menu_options
     where tenant_id = ${TENANT} and item_id = ${itemId} and archived_at is null
     order by id
       for key share
  `);
  return new Set(options.rows.map((o) => o.id));
}

interface PriceWrite {
  readonly actor: string;
  readonly itemId: string;
  readonly priceCents: number;
  // Genannte Aufpreise je Extra (klein geschriebene ID).
  readonly given: ReadonlyMap<string, number>;
  readonly active: ReadonlySet<string>;
  // Die Zeile, die den Preis bekommt; `undefined`: Es entsteht eine neue.
  readonly row: VariantRow | undefined;
  // Legt die neue Zeile an (nur wenn `row` fehlt).
  readonly insert: (variantId: string) => ReturnType<typeof sql>;
}

// Schreibt einen Preis in seine Zeile (setzen, aendern oder zurueckholen) und die genannten Aufpreise. Bekommt die
// Zeile erst einen Preis, braucht jedes aktive Extra seinen Aufpreis, genannt oder an der Zeile gespeichert, sonst
// `price_missing`. Aufpreise werden nach den Extras gesperrt, unter der Sperre des Gerichts.
async function writePrice(
  tx: Tx,
  write: PriceWrite,
  deps: IdSource,
): Promise<
  | { readonly ok: true; readonly changed: boolean; readonly variantId: string }
  | { readonly ok: false; readonly error: 'price_missing' }
> {
  const { row } = write;
  const wasActive = row !== undefined && row.archived_at === null;
  const variantId = row?.id ?? deps.newId();
  const stored = new Map<string, number>();
  if (row !== undefined) {
    const prices = await tx.execute<{
      option_id: string;
      surcharge_cents: string | number;
    }>(sql`
      select option_id, surcharge_cents from menu_option_variant_prices
       where tenant_id = ${TENANT} and variant_id = ${row.id}
       order by option_id
         for update
    `);
    for (const p of prices.rows) stored.set(p.option_id, Number(p.surcharge_cents));
  }
  if (!wasActive && [...write.active].some((id) => !write.given.has(id) && !stored.has(id))) {
    return { ok: false, error: 'price_missing' };
  }

  const from = wasActive ? Number(row.price_cents) : null;
  let changed = false;
  if (row === undefined) {
    await tx.execute(write.insert(variantId));
    changed = true;
  } else if (!wasActive || from !== write.priceCents) {
    const upd = await tx.execute(sql`
      update menu_item_variants set price_cents = ${write.priceCents}, archived_at = null
       where id = ${variantId}
    `);
    assertAffected(upd, SIZE_INVARIANT_MESSAGE);
    changed = true;
  }
  if (changed) {
    await appendOrderEvent(tx, {
      type: 'menu_item.price_changed',
      actor: write.actor,
      payload: {
        item_id: write.itemId,
        variant_id: variantId,
        from,
        to: write.priceCents,
      },
    });
  }

  for (const [optionId, cents] of [...write.given].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const before = stored.get(optionId);
    if (before === cents) continue;
    if (before === undefined) {
      await tx.execute(sql`
        insert into menu_option_variant_prices (tenant_id, item_id, option_id, variant_id, surcharge_cents)
        values (${TENANT}, ${write.itemId}, ${optionId}, ${variantId}, ${cents})
      `);
    } else {
      const upd = await tx.execute(sql`
        update menu_option_variant_prices set surcharge_cents = ${cents}
         where tenant_id = ${TENANT} and option_id = ${optionId} and variant_id = ${variantId}
      `);
      assertAffected(upd, SIZE_INVARIANT_MESSAGE);
    }
    await appendOrderEvent(tx, {
      type: 'menu_option.price_changed',
      actor: write.actor,
      payload: {
        item_id: write.itemId,
        option_id: optionId,
        variant_id: variantId,
        from: before ?? null,
        to: cents,
      },
    });
    changed = true;
  }
  return { ok: true, changed, variantId };
}

// Genannte Aufpreise je Extra, klein geschrieben. `undefined`: Einer gehoert zu keinem aktiven Extra.
function givenSurcharges(
  surcharges: readonly SizeSurcharge[] | undefined,
  active: ReadonlySet<string>,
): ReadonlyMap<string, number> | undefined {
  const given = new Map((surcharges ?? []).map((s) => [lower(s.option_id), s.surcharge_cents]));
  return [...given.keys()].every((id) => active.has(id)) ? given : undefined;
}

export async function setMenuItemSizePrice(
  tx: Tx,
  input: SetMenuItemSizePriceInput,
  deps: IdSource,
): Promise<SetMenuItemSizePriceResult> {
  const parsed = SetMenuItemSizePriceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'change_price').ok) return { ok: false, error: 'forbidden' };

  const item = await lockItemInCategory(tx, data.item_id);
  if (item === undefined) return { ok: false, error: 'not_found' };
  // Nur eine nicht entfernte Groesse der eigenen Kategorie; unter der geteilten Sperre der Kategorie bleibt sie so.
  const size = await tx.execute<{ ok: number }>(sql`
    select 1 as ok from menu_category_sizes
     where id = ${data.size_id} and tenant_id = ${TENANT}
       and category_id = ${item.category_id} and archived_at is null
  `);
  if (size.rows[0] === undefined) return { ok: false, error: 'not_found' };

  const single = await tx.execute<{ ok: number }>(sql`
    select 1 as ok from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${data.item_id} and size_id is null and archived_at is null
  `);
  if (single.rows[0] !== undefined) return { ok: false, error: 'has_single_price' };

  // Genannte Saetze gelten immer (setzen oder aendern); ein Satz fuer ein unbekanntes oder entferntes Extra ist
  // `not_found`.
  const active = await lockActiveOptions(tx, data.item_id);
  const given = givenSurcharges(data.surcharges, active);
  if (given === undefined) return { ok: false, error: 'not_found' };

  // Die aktive Zeile dieser Groesse, sonst die zuletzt archivierte (ADR 0054 Nachtrag); erst sonst eine neue.
  const existing = await tx.execute<VariantRow>(sql`
    select id, price_cents, archived_at from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${data.item_id} and size_id = ${data.size_id}
     order by archived_at desc nulls first, id
     limit 1
       for update
  `);
  const sizeId = lower(data.size_id);
  return writePrice(
    tx,
    {
      actor: data.actor,
      itemId: lower(data.item_id),
      priceCents: data.price_cents,
      given,
      active,
      row: existing.rows[0],
      insert: (variantId) => sql`
        insert into menu_item_variants (id, tenant_id, item_id, size_id, name, price_cents)
        values (${variantId}, ${TENANT}, ${data.item_id}, ${sizeId}, null, ${data.price_cents})
      `,
    },
    deps,
  );
}

export async function removeMenuItemSizePrice(
  tx: Tx,
  input: RemoveMenuItemSizePriceInput,
  deps: Clock,
): Promise<RemoveMenuItemSizePriceResult> {
  const parsed = RemoveMenuItemSizePriceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'change_price').ok) return { ok: false, error: 'forbidden' };

  const item = await lockItemInCategory(tx, data.item_id);
  if (item === undefined) return { ok: false, error: 'not_found' };

  // Nur die aktive Zeile; archivierte derselben Groesse heissen „schon entfernt“.
  const res = await tx.execute<{ id: string }>(sql`
    select id from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${data.item_id} and size_id = ${data.size_id}
       and archived_at is null
       for update
  `);
  const row = res.rows[0];
  if (row === undefined) {
    const archived = await tx.execute<{ ok: number }>(sql`
      select 1 as ok from menu_item_variants
       where tenant_id = ${TENANT} and item_id = ${data.item_id} and size_id = ${data.size_id}
       limit 1
    `);
    return archived.rows[0] === undefined
      ? { ok: false, error: 'not_found' }
      : { ok: true, changed: false };
  }

  const others = await tx.execute<{ n: string | number }>(sql`
    select count(*) as n from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${data.item_id} and archived_at is null and id <> ${row.id}
  `);
  // Wie beim Entfernen einer Groesse: Nur ein Gericht auf der Karte behaelt immer einen Preis.
  if (!item.archived && Number(others.rows[0]?.n ?? 0) === 0) {
    return { ok: false, error: 'last_price' };
  }

  const upd = await tx.execute(sql`
    update menu_item_variants set archived_at = ${deps.now()} where id = ${row.id} and archived_at is null
  `);
  assertAffected(upd, SIZE_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_item.price_removed',
    actor: data.actor,
    payload: { item_id: lower(data.item_id), variant_id: row.id },
  });
  return { ok: true, changed: true };
}

// --- Bepreisen und Umwandeln (ADR 0054 Nachtrag) ---------------------------------------------------------------------

export type SetMenuItemSinglePriceResult =
  | { readonly ok: true; readonly changed: boolean; readonly variantId: string }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        // Das Gericht hat schon einen aktiven Preis; aendern geht allein ueber `updateMenuItem`.
        | 'has_price'
        // Fuer ein aktives Extra fehlt der Aufpreis.
        | 'price_missing';
    };

export type AssignMenuItemPriceSizeResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'no_single_price';
    };

// Einheitspreis fuer ein Gericht ohne jeden aktiven Preis, wie beim Anlegen: ein von der Karte genommenes, das danach
// zurueckkommen soll. Steht schon ein Preis, ist `updateMenuItem` der eine Weg, ihn zu aendern. Der Einheitspreis
// bleibt hoechstens eine Zeile je Gericht, auch archiviert: Eine archivierte kommt zurueck.
export async function setMenuItemSinglePrice(
  tx: Tx,
  input: SetMenuItemSinglePriceInput,
  deps: IdSource,
): Promise<SetMenuItemSinglePriceResult> {
  const parsed = SetMenuItemSinglePriceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'change_price').ok) return { ok: false, error: 'forbidden' };

  const item = await lockItemInCategory(tx, data.item_id);
  if (item === undefined) return { ok: false, error: 'not_found' };

  const priced = await tx.execute<{ ok: number }>(sql`
    select 1 as ok from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${data.item_id} and archived_at is null
     limit 1
  `);
  if (priced.rows[0] !== undefined) return { ok: false, error: 'has_price' };

  const active = await lockActiveOptions(tx, data.item_id);
  const given = givenSurcharges(data.surcharges, active);
  if (given === undefined) return { ok: false, error: 'not_found' };

  const existing = await tx.execute<VariantRow>(sql`
    select id, price_cents, archived_at from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${data.item_id} and size_id is null
       for update
  `);
  return writePrice(
    tx,
    {
      actor: data.actor,
      itemId: lower(data.item_id),
      priceCents: data.price_cents,
      given,
      active,
      row: existing.rows[0],
      insert: (variantId) => sql`
        insert into menu_item_variants (id, tenant_id, item_id, size_id, name, price_cents, sort_order)
        values (${variantId}, ${TENANT}, ${data.item_id}, null, ${SINGLE_PRICE_VARIANT_NAME},
                ${data.price_cents}, 0)
      `,
    },
    deps,
  );
}

// Der Einheitspreis wird Preis einer Groesse der eigenen Kategorie: dieselbe Zeile bekommt die Groesse, ihr Name wird
// leer; ID, Preis und Aufpreise bleiben. Eine archivierte Zeile derselben Groesse bleibt daneben stehen.
export async function assignMenuItemPriceSize(
  tx: Tx,
  input: AssignMenuItemPriceSizeInput,
  _deps: Clock,
): Promise<AssignMenuItemPriceSizeResult> {
  const parsed = AssignMenuItemPriceSizeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'change_price').ok) return { ok: false, error: 'forbidden' };

  const item = await lockItemInCategory(tx, data.item_id);
  if (item === undefined) return { ok: false, error: 'not_found' };
  const size = await tx.execute<{ ok: number }>(sql`
    select 1 as ok from menu_category_sizes
     where id = ${data.size_id} and tenant_id = ${TENANT}
       and category_id = ${item.category_id} and archived_at is null
  `);
  if (size.rows[0] === undefined) return { ok: false, error: 'not_found' };

  const single = await tx.execute<{ id: string }>(sql`
    select id from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${data.item_id} and size_id is null and archived_at is null
       for update
  `);
  const row = single.rows[0];
  if (row === undefined) {
    // Nach einer verlorenen Antwort steht der Preis schon in dieser Groesse.
    const done = await tx.execute<{ ok: number }>(sql`
      select 1 as ok from menu_item_variants
       where tenant_id = ${TENANT} and item_id = ${data.item_id} and size_id = ${data.size_id}
         and archived_at is null
    `);
    return done.rows[0] === undefined
      ? { ok: false, error: 'no_single_price' }
      : { ok: true, changed: false };
  }

  const sizeId = lower(data.size_id);
  const upd = await tx.execute(sql`
    update menu_item_variants set size_id = ${sizeId}, name = null where id = ${row.id}
  `);
  assertAffected(upd, SIZE_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_item.price_size_assigned',
    actor: data.actor,
    payload: {
      item_id: lower(data.item_id),
      variant_id: row.id,
      size_from: null,
      size_to: sizeId,
    },
  });
  return { ok: true, changed: true };
}
