import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CreateMenuCategoryInputSchema,
  MenuCategoryActionInputSchema,
  MenuCategoryRefPayloadSchema,
  MoveMenuCategoryInputSchema,
  RenameMenuCategoryInputSchema,
  type CreateMenuCategoryInput,
  type MenuCategoryActionInput,
  type MoveMenuCategoryInput,
  type RenameMenuCategoryInput,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { assertAffected, assertRecorded, isUniqueViolation, TENANT } from './sql-helpers.js';

// Kategorien der Karte (FA-12), nur fuer den Inhaber: anlegen, umbenennen, verschieben, leer entfernen. Jeder Befehl
// sperrt zuerst die Karte des Restaurants mit FOR UPDATE; so laufen Aenderungen an Kategorien je Restaurant
// nacheinander. Die Reihenfolge (`sort_order`, dann `id`) ist die von Karte und Annahme; der Platz einer Kategorie ist
// ihre Stelle darin. Verschieben nummeriert neu ab 0, eine Luecke nach dem Entfernen stoert deshalb nicht.
//
// Entfernen heisst archivieren, und nur ohne Gerichte, auch ohne von der Karte genommene: Ein wiederhergestelltes
// Gericht kommt in seine Kategorie zurueck, die es dann noch geben muss. Gegen ein gleichzeitig angelegtes oder
// verschobenes Gericht schuetzt die Zeilensperre: Wer ein Gericht in eine Kategorie legt, sperrt sie mit FOR SHARE
// (`lockOpenCategory`), Entfernen sperrt sie mit FOR UPDATE; der Spaetere sieht den Stand des Frueheren.
//
// Das Protokoll traegt nur IDs und Plaetze, nie den Namen (ADR 0052). Fremde Kategorien sind per RLS unsichtbar und
// melden `not_found`, wie entfernte.

// Name des partiellen Unique-Index aus Migration 0030 (je Tenant, ohne Gross/klein, nur nicht entfernte).
const CATEGORY_NAME_UNIQUE_INDEX = 'menu_categories_tenant_name_uq';

const CATEGORY_INVARIANT_MESSAGE =
  'Kategorie ändern trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

export type CreateMenuCategoryResult =
  | { readonly ok: true; readonly categoryId: string }
  | {
      readonly ok: false;
      readonly error:
        'forbidden' | 'not_found' | 'invalid_input' | 'name_taken' | 'idempotency_key_reused';
    };

// `changed:false`: Der Zielzustand bestand schon, es wurde kein Ereignis geschrieben.
export type MenuCategoryCommandResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        | 'name_taken'
        // Es haengen noch Gerichte daran, auch von der Karte genommene.
        | 'category_not_empty';
    };

// Die Eingabe darf die UUID gross schreiben; die Datenbank liefert sie klein.
const lower = (id: string) => id.toLowerCase();

// Sperrt die Karte des Restaurants. `undefined`: Das Restaurant hat (noch) keine Karte.
export async function lockMenu(tx: Tx): Promise<string | undefined> {
  const res = await tx.execute<{ id: string }>(
    sql`select id from menus where tenant_id = ${TENANT} for update`,
  );
  return res.rows[0]?.id;
}

// Eine Kategorie, in die ein Gericht kommen darf: sichtbar und nicht entfernt. Die geteilte Sperre haelt sie bis zum
// Ende der Transaktion offen; ein gleichzeitiges Entfernen wartet und zaehlt danach das neue Gericht mit. `update`
// nehmen die Befehle an ihren Groessen (ADR 0054): Sie warten auf jedes laufende Anlegen oder Preissetzen darin.
export async function lockOpenCategory(
  tx: Tx,
  categoryId: string,
  mode: 'share' | 'update' = 'share',
): Promise<boolean> {
  const lock = mode === 'update' ? sql`for update` : sql`for share`;
  const res = await tx.execute<{ ok: number }>(sql`
    select 1 as ok from menu_categories
     where id = ${categoryId} and tenant_id = ${TENANT} and archived_at is null
       ${lock}
  `);
  return res.rows[0] !== undefined;
}

export async function createMenuCategory(
  tx: Tx,
  input: CreateMenuCategoryInput,
  deps: IdSource,
): Promise<CreateMenuCategoryResult> {
  const parsed = CreateMenuCategoryInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_categories').ok) {
    return { ok: false, error: 'forbidden' };
  }

  const menuId = await lockMenu(tx);
  if (menuId === undefined) return { ok: false, error: 'not_found' };

  // Erst unter der Sperre: Eine gleichzeitige Wiederholung mit demselben Schluessel sieht so die erste Anlage.
  if (data.idempotency_key !== undefined) {
    const earlier = await earlierCreation(tx, data.idempotency_key);
    if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
    if (earlier !== undefined) return { ok: true, categoryId: earlier };
  }

  const order = await tx.execute<{ next: string | number }>(sql`
    select coalesce(max(sort_order) + 1, 0) as next
      from menu_categories
     where tenant_id = ${TENANT} and archived_at is null
  `);
  const sortOrder = Number(order.rows[0]?.next ?? 0);

  const categoryId = deps.newId();
  // Doppelter Name ohne Vorab-SELECT: Der Unique-Index entscheidet. Der SAVEPOINT haelt die aeussere Transaktion nach
  // der Verletzung benutzbar.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into menu_categories (id, tenant_id, menu_id, name, sort_order)
        values (${categoryId}, ${TENANT}, ${menuId}, ${data.name}, ${sortOrder})
      `);
    });
  } catch (error) {
    if (isUniqueViolation(error, CATEGORY_NAME_UNIQUE_INDEX)) {
      return { ok: false, error: 'name_taken' };
    }
    throw error;
  }

  const event = await appendOrderEvent(tx, {
    type: 'menu_category.created',
    actor: data.actor,
    payload: { category_id: categoryId },
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  assertRecorded(event, 'createMenuCategory: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, categoryId };
}

// Die Anlage zu einem Schluessel, falls es sie schon gibt. `other`: Der Schluessel gehoert zu einem anderen Ereignis.
async function earlierCreation(tx: Tx, key: string): Promise<string | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_category.created') return 'other';
  return MenuCategoryRefPayloadSchema.parse(row.payload).category_id;
}

export async function renameMenuCategory(
  tx: Tx,
  input: RenameMenuCategoryInput,
  _deps: Clock,
): Promise<MenuCategoryCommandResult> {
  const parsed = RenameMenuCategoryInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_categories').ok) {
    return { ok: false, error: 'forbidden' };
  }
  if ((await lockMenu(tx)) === undefined) return { ok: false, error: 'not_found' };

  const res = await tx.execute<{ name: string }>(sql`
    select name from menu_categories
     where id = ${data.category_id} and tenant_id = ${TENANT} and archived_at is null
       for update
  `);
  const current = res.rows[0];
  if (current === undefined) return { ok: false, error: 'not_found' };
  if (current.name === data.name) return { ok: true, changed: false };

  try {
    await tx.transaction(async (sp) => {
      const upd = await sp.execute(
        sql`update menu_categories set name = ${data.name} where id = ${data.category_id}`,
      );
      assertAffected(upd, CATEGORY_INVARIANT_MESSAGE);
    });
  } catch (error) {
    if (isUniqueViolation(error, CATEGORY_NAME_UNIQUE_INDEX)) {
      return { ok: false, error: 'name_taken' };
    }
    throw error;
  }

  await appendOrderEvent(tx, {
    type: 'menu_category.renamed',
    actor: data.actor,
    payload: { category_id: lower(data.category_id) },
  });
  return { ok: true, changed: true };
}

export async function moveMenuCategory(
  tx: Tx,
  input: MoveMenuCategoryInput,
  _deps: Clock,
): Promise<MenuCategoryCommandResult> {
  const parsed = MoveMenuCategoryInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_categories').ok) {
    return { ok: false, error: 'forbidden' };
  }
  if ((await lockMenu(tx)) === undefined) return { ok: false, error: 'not_found' };

  // Unter der Sperre der Karte gelesen: Kein anderer Kategorie-Befehl laeuft dazwischen.
  const res = await tx.execute<{ id: string; sort_order: string | number }>(sql`
    select id, sort_order from menu_categories
     where tenant_id = ${TENANT} and archived_at is null
     order by sort_order, id
  `);
  const rows = res.rows;
  const from = rows.findIndex((r) => r.id === lower(data.category_id));
  const moving = rows[from];
  if (moving === undefined) return { ok: false, error: 'not_found' };
  // Ein Platz hinter der letzten heisst „ganz unten": Die Oberflaeche kann eine inzwischen entfernte nicht kennen.
  const to = Math.min(data.position, rows.length - 1);
  if (to === from) return { ok: true, changed: false };

  const next = rows.filter((r) => r !== moving);
  next.splice(to, 0, moving);
  // Neu nummeriert ab 0; geschrieben wird nur, was sich aendert.
  for (const [index, row] of next.entries()) {
    if (Number(row.sort_order) === index) continue;
    const upd = await tx.execute(
      sql`update menu_categories set sort_order = ${index} where id = ${row.id}`,
    );
    assertAffected(upd, CATEGORY_INVARIANT_MESSAGE);
  }

  await appendOrderEvent(tx, {
    type: 'menu_category.moved',
    actor: data.actor,
    payload: { category_id: lower(data.category_id), from, to },
  });
  return { ok: true, changed: true };
}

export async function removeMenuCategory(
  tx: Tx,
  input: MenuCategoryActionInput,
  deps: Clock,
): Promise<MenuCategoryCommandResult> {
  const parsed = MenuCategoryActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_categories').ok) {
    return { ok: false, error: 'forbidden' };
  }
  if ((await lockMenu(tx)) === undefined) return { ok: false, error: 'not_found' };

  const res = await tx.execute<{ archived_at: Date | null }>(sql`
    select archived_at from menu_categories
     where id = ${data.category_id} and tenant_id = ${TENANT}
       for update
  `);
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  if (row.archived_at !== null) return { ok: true, changed: false };

  // Nach der Sperre gezaehlt: Ein Gericht, das gerade hineinkommt, ist hier schon sichtbar.
  const items = await tx.execute<{ n: string | number }>(sql`
    select count(*) as n from menu_items
     where tenant_id = ${TENANT} and category_id = ${data.category_id}
  `);
  if (Number(items.rows[0]?.n ?? 0) > 0) return { ok: false, error: 'category_not_empty' };

  const upd = await tx.execute(sql`
    update menu_categories set archived_at = ${deps.now()}
     where id = ${data.category_id} and archived_at is null
  `);
  assertAffected(upd, CATEGORY_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_category.archived',
    actor: data.actor,
    payload: { category_id: lower(data.category_id) },
  });
  return { ok: true, changed: true };
}
