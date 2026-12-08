import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import { toIso } from './order-list-rows.js';
import {
  ArchivedMenuItemSchema,
  MaintenanceItemSchema,
  MenuItemCreatedPayloadSchema,
  MenuMaintenanceSchema,
  type ArchivedMenuItem,
  type MaintenanceItem,
  type MenuMaintenance,
  CreateMenuItemInputSchema,
  MenuItemActionInputSchema,
  SetAvailabilityInputSchema,
  UpdateMenuItemInputSchema,
  type CreateMenuItemInput,
  type MenuItemActionInput,
  type SetAvailabilityInput,
  type UpdateMenuItemInput,
} from '@fluvo/schemas';
import { lockOpenCategory } from './menu-category-commands.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { resolveItemVariants, STANDARD_VARIANT_NAME } from './variants.js';
import type { Clock, IdSource } from './deps.js';
import { assertAffected, assertRecorded, isUniqueViolation, TENANT } from './sql-helpers.js';

// Kartenpflege. Jeder aendernde Befehl sperrt zuerst die Artikelzeile mit FOR UPDATE: eine zweite
// gleichzeitige Transaktion wartet dort und sieht danach den neuen Zustand, ihre Aenderung wird
// wirkungslos (`changed:false`). Die UPDATEs sind zusaetzlich bedingt und werden per rowCount
// geprueft; ein Ereignis entsteht nur bei tatsaechlicher Aenderung.
//
// Das Ergebnis von `appendOrderEvent` wird bei den aendernden Befehlen nicht ausgewertet: Sie tragen weder
// `idempotency_key` noch `order_id`, die Idempotenz steckt in der Zustandspruefung. Nur das Anlegen hat keinen
// Zielzustand, an dem sich eine Wiederholung erkennen liesse; es traegt deshalb optional einen Schluessel.

// Name des partiellen Unique-Index aus Migration 0012 (je Tenant, ohne Gross/klein).
const ITEM_NUMBER_UNIQUE_INDEX = 'menu_items_tenant_item_number_uq';

const MENU_INVARIANT_MESSAGE =
  'Kartenänderung trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

export type CreateMenuItemResult =
  | { readonly ok: true; readonly itemId: string; readonly variantIds: readonly string[] }
  | {
      readonly ok: false;
      readonly error:
        | 'price_missing'
        | 'forbidden'
        | 'invalid_input'
        | 'not_found'
        | 'item_number_taken'
        | 'idempotency_key_reused';
    };

// `changed:false`: der Zielzustand bestand schon, es wurde kein Ereignis geschrieben.
export type MenuItemCommandResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

// Wiederherstellen kennt zusaetzlich `price_missing`: Das Gericht hat keinen Preis mehr (seine Groesse wurde entfernt,
// ADR 0054), und auf der Karte steht nie ein Gericht ohne Preis.
export type RestoreMenuItemResult =
  MenuItemCommandResult | { readonly ok: false; readonly error: 'price_missing' };

export async function createMenuItem(
  tx: Tx,
  input: CreateMenuItemInput,
  deps: Clock & IdSource,
): Promise<CreateMenuItemResult> {
  const parsed = CreateMenuItemInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const guard = assertMenuEditRole(data.role, 'create');
  if (!guard.ok) return { ok: false, error: 'forbidden' };

  if (data.idempotency_key !== undefined) {
    const earlier = await earlierCreation(tx, data.idempotency_key);
    if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
    if (earlier !== undefined) return { ok: true, ...earlier };
  }

  // Ohne jeden Preis entsteht keine Variante und damit kein Artikel (FA-12).
  const resolved = resolveItemVariants({
    prices: data.prices,
    defaultPriceCents: data.default_price_cents ?? null,
  });
  if (resolved.length === 0) return { ok: false, error: 'price_missing' };

  // Vorab pruefen, sonst scheiterte eine fremde (per RLS unsichtbare) Rubrik erst am FK mit 23503
  // statt mit typisiertem `not_found`. Eine entfernte Kategorie nimmt kein Gericht mehr auf. Die geteilte Sperre haelt
  // auch ihre Groessen: Entfernen wartet (ADR 0054).
  if (!(await lockOpenCategory(tx, data.category_id))) return { ok: false, error: 'not_found' };
  // Preise nur in nicht entfernten Groessen dieser Kategorie.
  const sizes = await tx.execute<{ id: string; sort_order: string | number }>(sql`
    select id, sort_order from menu_category_sizes
     where tenant_id = ${TENANT} and category_id = ${data.category_id} and archived_at is null
  `);
  const sizeOrder = new Map(sizes.rows.map((s) => [s.id, Number(s.sort_order)]));
  if (resolved.some((v) => v.size_id !== null && !sizeOrder.has(v.size_id.toLowerCase()))) {
    return { ok: false, error: 'not_found' };
  }

  const itemId = deps.newId();
  const allergens = data.allergens ?? [];
  // Doppelte Nummer ohne Vorab-SELECT: der Unique-Index entscheidet, auch bei gleichzeitiger Anlage.
  // Der SAVEPOINT haelt die aeussere Transaktion nach der Verletzung benutzbar.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into menu_items
          (id, tenant_id, category_id, name, tax_rate, allergens, available, item_number)
        values (${itemId}, ${TENANT}, ${data.category_id}, ${data.name}, ${data.tax_rate},
                ${JSON.stringify(allergens)}::jsonb, true, ${data.item_number ?? null})
      `);
    });
  } catch (error) {
    if (isUniqueViolation(error, ITEM_NUMBER_UNIQUE_INDEX)) {
      return { ok: false, error: 'item_number_taken' };
    }
    throw error;
  }

  const variantIds: string[] = [];
  for (const variant of resolved) {
    const variantId = deps.newId();
    const sizeId = variant.size_id === null ? null : variant.size_id.toLowerCase();
    await tx.execute(sql`
      insert into menu_item_variants (id, tenant_id, item_id, size_id, name, price_cents, sort_order)
      values (${variantId}, ${TENANT}, ${itemId}, ${sizeId},
              ${sizeId === null ? STANDARD_VARIANT_NAME : null}, ${variant.price_cents},
              ${sizeId === null ? 0 : (sizeOrder.get(sizeId) ?? 0)})
    `);
    variantIds.push(variantId);
  }

  // Anfangs-Steuersatz und -Allergene gehoeren in den Audit-Trail, spaetere Aenderungen beziehen sich
  // darauf.
  const event = await appendOrderEvent(tx, {
    type: 'menu_item.created',
    actor: data.actor,
    payload: { item_id: itemId, variant_ids: variantIds, tax_rate: data.tax_rate, allergens },
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  // Zwei gleichzeitige Anlagen mit demselben Schluessel: Die zweite trifft hier den Unique-Index, und nur der Wurf
  // rollt ihr schon geschriebenes Gericht zurueck.
  assertRecorded(event, 'createMenuItem: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, itemId, variantIds };
}

// Die Anlage zu einem Schluessel, falls es sie schon gibt. Gelesen wird aus dem Protokoll, das IDs des Gerichts und
// seiner Groessen traegt; Name und Preise werden nicht verglichen, weil das Protokoll sie nicht kennt. `other`: Der
// Schluessel gehoert zu einem anderen Ereignis.
async function earlierCreation(
  tx: Tx,
  key: string,
): Promise<{ itemId: string; variantIds: readonly string[] } | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_item.created') return 'other';
  const payload = MenuItemCreatedPayloadSchema.parse(row.payload);
  return { itemId: payload.item_id, variantIds: payload.variant_ids };
}

export interface MenuMaintenanceOptions {
  // Fuers Log des Aufrufers: ein Gericht, das sich nicht zeigen laesst (nur die ID).
  readonly onInvalid?: (itemId: string) => void;
}

type ArchivedRow = {
  id: string;
  name: string;
  item_number: string | null;
  category_id: string;
  // Rohes SQL liefert timestamptz je nach Treiber als String oder Date.
  archived_at: Date | string;
};

// Was die Pflege-Ansicht neben der Karte braucht: alle Kategorien (auch leere), die von der Karte genommenen
// Gerichte mit Groessen, Preisen und aktiven Extras und Steuersatz, Allergene und entfernte Extras der Gerichte auf der
// Karte. Joins zusaetzlich an den Tenant gebunden. Ein kaputt gepflegtes Gericht faellt einzeln heraus, statt die Liste zu kippen.
export async function readMenuMaintenance(
  tx: Tx,
  options: MenuMaintenanceOptions = {},
): Promise<MenuMaintenance> {
  // Ohne die entfernten; je Kategorie die Zahl ihrer Gerichte, auch der von der Karte genommenen (nur leere lassen sich
  // entfernen).
  const sizeRows = await tx.execute<{
    id: string;
    category_id: string;
    name: string;
    priced_items: string | number;
    sole_items: string | number;
  }>(sql`
    select s.id, s.category_id, s.name,
           (select count(*) from menu_item_variants v
             where v.tenant_id = s.tenant_id and v.size_id = s.id and v.archived_at is null) as priced_items,
           (select count(*) from menu_item_variants v
              join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
             where v.tenant_id = s.tenant_id and v.size_id = s.id and v.archived_at is null
               and i.archived_at is null
               and not exists (select 1 from menu_item_variants o
                                where o.tenant_id = v.tenant_id and o.item_id = v.item_id
                                  and o.archived_at is null and o.id <> v.id)) as sole_items
      from menu_category_sizes s
     where s.tenant_id = ${TENANT} and s.archived_at is null
     order by s.sort_order, s.id
  `);
  const sizesByCategory = new Map<
    string,
    { id: string; name: string; priced_items: number; sole_items: number }[]
  >();
  for (const s of sizeRows.rows) {
    const size = {
      id: s.id,
      name: s.name,
      priced_items: Number(s.priced_items),
      sole_items: Number(s.sole_items),
    };
    const list = sizesByCategory.get(s.category_id);
    if (list === undefined) sizesByCategory.set(s.category_id, [size]);
    else list.push(size);
  }
  const categories = await tx.execute<{
    id: string;
    name: string;
    item_count: string | number;
  }>(sql`
    select c.id, c.name,
           (select count(*) from menu_items i
             where i.tenant_id = c.tenant_id and i.category_id = c.id) as item_count
      from menu_categories c
     where c.tenant_id = ${TENANT} and c.archived_at is null
     order by c.sort_order, c.id
  `);
  const items = await tx.execute<ArchivedRow>(sql`
    select id, name, item_number, category_id, archived_at
      from menu_items
     where tenant_id = ${TENANT} and archived_at is not null
     order by archived_at desc, id
  `);
  const variants = await tx.execute<{
    id: string;
    item_id: string;
    name: string;
    price_cents: string | number;
  }>(sql`
    select v.id, v.item_id, coalesce(s.name, v.name) as name, v.price_cents
      from menu_item_variants v
      join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
      left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
     where v.tenant_id = ${TENANT} and i.archived_at is not null and v.archived_at is null
     order by coalesce(s.sort_order, v.sort_order), v.id
  `);
  const sizesByItem = new Map<string, { id: string; name: string; price_cents: number }[]>();
  for (const v of variants.rows) {
    const size = { id: v.id, name: v.name, price_cents: Number(v.price_cents) };
    const list = sizesByItem.get(v.item_id);
    if (list === undefined) sizesByItem.set(v.item_id, [size]);
    else list.push(size);
  }
  // Aktive Extras der abgenommenen Gerichte: Wer einem davon einen Preis gibt, nennt ihre Aufpreise mit (ADR 0054
  // Nachtrag).
  const archivedOptions = await tx.execute<{ id: string; item_id: string; name: string }>(sql`
    select o.id, o.item_id, o.name
      from menu_options o
      join menu_items i on i.id = o.item_id and i.tenant_id = o.tenant_id
     where o.tenant_id = ${TENANT} and o.archived_at is null and i.archived_at is not null
     order by o.sort_order, o.id
  `);
  const optionsByItem = new Map<string, { id: string; name: string }[]>();
  for (const o of archivedOptions.rows) {
    const option = { id: o.id, name: o.name };
    const list = optionsByItem.get(o.item_id);
    if (list === undefined) optionsByItem.set(o.item_id, [option]);
    else list.push(option);
  }
  const archived: ArchivedMenuItem[] = [];
  for (const row of items.rows) {
    const item = ArchivedMenuItemSchema.safeParse({
      id: row.id,
      name: row.name,
      item_number: row.item_number,
      category_id: row.category_id,
      archived_at: toIso(row.archived_at),
      variants: sizesByItem.get(row.id) ?? [],
      options: optionsByItem.get(row.id) ?? [],
    });
    if (item.success) archived.push(item.data);
    else options.onInvalid?.(row.id);
  }
  const onMenu = await tx.execute<{ id: string; tax_rate: unknown; allergens: unknown }>(sql`
    select id, tax_rate, allergens
      from menu_items
     where tenant_id = ${TENANT} and archived_at is null
     order by sort_order, id
  `);
  // Entfernte Extras der Gerichte auf der Karte, zum Wiederherstellen. Nur Name und ID; ein Extra eines
  // abgenommenen Gerichts kommt mit dem Gericht zurueck.
  const removed = await tx.execute<{ id: string; item_id: string; name: string }>(sql`
    select o.id, o.item_id, o.name
      from menu_options o
      join menu_items i on i.id = o.item_id and i.tenant_id = o.tenant_id
     where o.tenant_id = ${TENANT} and o.archived_at is not null and i.archived_at is null
     order by o.archived_at desc, o.id
  `);
  const removedByItem = new Map<string, { id: string; name: string }[]>();
  for (const r of removed.rows) {
    const option = { id: r.id, name: r.name };
    const list = removedByItem.get(r.item_id);
    if (list === undefined) removedByItem.set(r.item_id, [option]);
    else list.push(option);
  }
  // Welche Groesse welcher Preis ist, fuer die Preisfelder je Groesse der Kategorie.
  const sized = await tx.execute<{ id: string; item_id: string; size_id: string }>(sql`
    select v.id, v.item_id, v.size_id
      from menu_item_variants v
      join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
     where v.tenant_id = ${TENANT} and v.size_id is not null and v.archived_at is null
       and i.archived_at is null
     order by v.id
  `);
  const pricedSizes = new Map<string, { variant_id: string; size_id: string }[]>();
  for (const v of sized.rows) {
    const entry = { variant_id: v.id, size_id: v.size_id };
    const list = pricedSizes.get(v.item_id);
    if (list === undefined) pricedSizes.set(v.item_id, [entry]);
    else list.push(entry);
  }
  const facts: MaintenanceItem[] = [];
  for (const row of onMenu.rows) {
    const item = MaintenanceItemSchema.safeParse({
      ...row,
      removed_options: removedByItem.get(row.id) ?? [],
      sizes: pricedSizes.get(row.id) ?? [],
    });
    if (item.success) facts.push(item.data);
    else options.onInvalid?.(row.id);
  }
  return MenuMaintenanceSchema.parse({
    categories: categories.rows.map((c) => ({
      ...c,
      item_count: Number(c.item_count),
      sizes: sizesByCategory.get(c.id) ?? [],
    })),
    archived,
    items: facts,
  });
}

// `undefined` = kein Artikel des eigenen Tenants.
async function lockArchivedAt(tx: Tx, itemId: string): Promise<Date | null | undefined> {
  const res = await tx.execute<{ archived_at: Date | null }>(
    sql`select archived_at from menu_items where tenant_id = ${TENANT} and id = ${itemId} for update`,
  );
  const row = res.rows[0];
  return row === undefined ? undefined : row.archived_at;
}

export async function archiveMenuItem(
  tx: Tx,
  input: MenuItemActionInput,
  deps: Clock,
): Promise<MenuItemCommandResult> {
  const parsed = MenuItemActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const guard = assertMenuEditRole(data.role, 'archive');
  if (!guard.ok) return { ok: false, error: 'forbidden' };

  const archivedAt = await lockArchivedAt(tx, data.item_id);
  if (archivedAt === undefined) return { ok: false, error: 'not_found' };
  if (archivedAt !== null) return { ok: true, changed: false };

  const upd = await tx.execute(
    sql`update menu_items set archived_at = ${deps.now()} where id = ${data.item_id} and archived_at is null`,
  );
  assertAffected(upd, MENU_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_item.archived',
    actor: data.actor,
    payload: { item_id: data.item_id },
  });
  return { ok: true, changed: true };
}

export async function restoreMenuItem(
  tx: Tx,
  input: MenuItemActionInput,
  _deps: Clock,
): Promise<RestoreMenuItemResult> {
  const parsed = MenuItemActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const guard = assertMenuEditRole(data.role, 'restore');
  if (!guard.ok) return { ok: false, error: 'forbidden' };

  const archivedAt = await lockArchivedAt(tx, data.item_id);
  if (archivedAt === undefined) return { ok: false, error: 'not_found' };
  if (archivedAt === null) return { ok: true, changed: false };
  // Auf der Karte steht nie ein Gericht ohne Preis.
  const priced = await tx.execute<{ ok: number }>(sql`
    select 1 as ok from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${data.item_id} and archived_at is null limit 1
  `);
  if (priced.rows[0] === undefined) return { ok: false, error: 'price_missing' };

  const upd = await tx.execute(
    sql`update menu_items set archived_at = null where id = ${data.item_id} and archived_at is not null`,
  );
  assertAffected(upd, MENU_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_item.restored',
    actor: data.actor,
    payload: { item_id: data.item_id },
  });
  return { ok: true, changed: true };
}

export async function setMenuItemAvailability(
  tx: Tx,
  input: SetAvailabilityInput,
  _deps: Clock,
): Promise<MenuItemCommandResult> {
  const parsed = SetAvailabilityInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const guard = assertMenuEditRole(data.role, 'set_availability');
  if (!guard.ok) return { ok: false, error: 'forbidden' };

  const res = await tx.execute<{ available: boolean }>(
    sql`select available from menu_items where tenant_id = ${TENANT} and id = ${data.item_id} for update`,
  );
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  if (row.available === data.available) return { ok: true, changed: false };

  const upd = await tx.execute(
    sql`update menu_items set available = ${data.available} where id = ${data.item_id} and available <> ${data.available}`,
  );
  assertAffected(upd, MENU_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_item.availability_changed',
    actor: data.actor,
    payload: { item_id: data.item_id, available: data.available },
  });
  return { ok: true, changed: true };
}

// Nur der Preis je Groesse. Steuersatz und Allergene aendert allein `changeMenuItemLegal`, mit bestaetigter Warnung
// (FA-12); so traegt jedes Steuer- und Allergen-Ereignis die Bestaetigung.
export async function updateMenuItem(
  tx: Tx,
  input: UpdateMenuItemInput,
  _deps: Clock,
): Promise<MenuItemCommandResult> {
  const parsed = UpdateMenuItemInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'change_price').ok) return { ok: false, error: 'forbidden' };

  const itemRes = await tx.execute<{ ok: number }>(
    sql`select 1 as ok from menu_items where tenant_id = ${TENANT} and id = ${data.item_id} for update`,
  );
  if (itemRes.rows[0] === undefined) return { ok: false, error: 'not_found' };

  // Varianten nach id geordnet sperren, damit zwei Transaktionen sie nie in gegenlaeufiger Reihenfolge
  // sperren (Deadlock). Unter der Sperre gelesen ist `from` auch bei Nebenlaeufigkeit korrekt.
  const sorted = [...data.variant_prices].sort((a, b) =>
    a.variant_id < b.variant_id ? -1 : a.variant_id > b.variant_id ? 1 : 0,
  );
  const priceChanges: { variant_id: string; from: number; to: number }[] = [];
  for (const vp of sorted) {
    const vRes = await tx.execute<{ price_cents: string | number }>(
      sql`select price_cents from menu_item_variants where tenant_id = ${TENANT} and id = ${vp.variant_id} and item_id = ${data.item_id} and archived_at is null for update`,
    );
    const current = vRes.rows[0];
    if (current === undefined) return { ok: false, error: 'not_found' };
    priceChanges.push({
      variant_id: vp.variant_id,
      from: Number(current.price_cents),
      to: vp.price_cents,
    });
  }

  let changed = false;
  for (const change of priceChanges) {
    if (change.from === change.to) continue;
    const upd = await tx.execute(
      sql`update menu_item_variants set price_cents = ${change.to} where id = ${change.variant_id} and price_cents = ${change.from}`,
    );
    assertAffected(upd, MENU_INVARIANT_MESSAGE);
    await appendOrderEvent(tx, {
      type: 'menu_item.price_changed',
      actor: data.actor,
      payload: {
        item_id: data.item_id,
        variant_id: change.variant_id,
        from: change.from,
        to: change.to,
      },
    });
    changed = true;
  }
  return { ok: true, changed };
}

export interface OrderableMenuItem {
  readonly id: string;
  readonly name: string;
  readonly available: boolean;
}

// Archiviertes faellt heraus, „momentan aus" bleibt sichtbar (available=false) (FA-12).
export async function listMenuForOrdering(tx: Tx): Promise<readonly OrderableMenuItem[]> {
  const res = await tx.execute<{ id: string; name: string; available: boolean }>(
    sql`select id, name, available from menu_items where tenant_id = ${TENANT} and archived_at is null order by sort_order, id`,
  );
  return res.rows.map((r) => ({ id: r.id, name: r.name, available: r.available }));
}
