import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ArchiveMenuItemIngredientInputSchema,
  CreateMenuItemIngredientInputSchema,
  UpdateMenuItemIngredientInputSchema,
  type ArchiveMenuItemIngredientInput,
  type CreateMenuItemIngredientInput,
  type UpdateMenuItemIngredientInput,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { assertAffected, isUniqueViolation, TENANT } from './sql-helpers.js';

// Zutatenpflege je Gericht (ADR 0049 Punkt 8), nur fuer den Inhaber. Jeder Befehl sperrt zuerst die Zeile mit
// FOR UPDATE: Eine zweite gleichzeitige Transaktion wartet dort und sieht danach den neuen Zustand. Ein Ereignis
// entsteht nur bei echter Aenderung. Das Protokoll traegt nur IDs und Cent-Betraege, nie den Namen: Es ist
// unveraenderlich, der Name einer Zutat bleibt pflegbar. Bestehende Bestellungen tragen eingefrorene Kopien und
// bleiben deshalb unberuehrt (`order_items.removals_snapshot`).

// Name des partiellen Unique-Index aus Migration 0023 (je Gericht, ohne Gross/klein, nur nicht archivierte).
const INGREDIENT_NAME_UNIQUE_INDEX = 'menu_item_ingredients_tenant_item_name_uq';

const INGREDIENT_INVARIANT_MESSAGE =
  'Zutatenänderung trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

export type CreateMenuItemIngredientResult =
  | { readonly ok: true; readonly ingredientId: string }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'name_taken';
    };

// `changed:false`: Der Zielzustand bestand schon, es wurde kein Ereignis geschrieben.
export type MenuItemIngredientCommandResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'name_taken';
    };

export async function createMenuItemIngredient(
  tx: Tx,
  input: CreateMenuItemIngredientInput,
  deps: IdSource,
): Promise<CreateMenuItemIngredientResult> {
  const parsed = CreateMenuItemIngredientInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_ingredients').ok) {
    return { ok: false, error: 'forbidden' };
  }

  // Sperrt das Gericht: Archivieren wartet, und zwei neue Zutaten bekommen nie dieselbe Reihenfolge.
  const item = await tx.execute<{ archived_at: Date | null }>(
    sql`select archived_at from menu_items where tenant_id = ${TENANT} and id = ${data.item_id} for update`,
  );
  const row = item.rows[0];
  if (row === undefined || row.archived_at !== null) return { ok: false, error: 'not_found' };

  const order = await tx.execute<{ next: string | number }>(sql`
    select coalesce(max(sort_order) + 1, 0) as next
      from menu_item_ingredients
     where tenant_id = ${TENANT} and item_id = ${data.item_id}
  `);
  const sortOrder = Number(order.rows[0]?.next ?? 0);

  const ingredientId = deps.newId();
  // Doppelter Name ohne Vorab-SELECT: Der Unique-Index entscheidet. Der SAVEPOINT haelt die aeussere
  // Transaktion nach der Verletzung benutzbar.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into menu_item_ingredients (id, tenant_id, item_id, name, credit_cents, sort_order)
        values (${ingredientId}, ${TENANT}, ${data.item_id}, ${data.name}, ${data.credit_cents},
                ${sortOrder})
      `);
    });
  } catch (error) {
    if (isUniqueViolation(error, INGREDIENT_NAME_UNIQUE_INDEX)) {
      return { ok: false, error: 'name_taken' };
    }
    throw error;
  }

  await appendOrderEvent(tx, {
    type: 'menu_ingredient.created',
    actor: data.actor,
    payload: {
      item_id: data.item_id,
      ingredient_id: ingredientId,
      credit_cents: data.credit_cents,
    },
  });
  return { ok: true, ingredientId };
}

type LockedIngredient = {
  readonly item_id: string;
  readonly name: string;
  readonly credit_cents: string | number;
  readonly archived_at: Date | null;
  readonly item_archived_at: Date | null;
};

// `undefined` = keine Zutat des eigenen Tenants. Die Join-Bedingung bindet zusaetzlich an den Tenant, falls
// eine Policy ausfiele.
async function lockIngredient(tx: Tx, ingredientId: string): Promise<LockedIngredient | undefined> {
  const res = await tx.execute<LockedIngredient>(sql`
    select g.item_id, g.name, g.credit_cents, g.archived_at, m.archived_at as item_archived_at
      from menu_item_ingredients g
      join menu_items m on m.id = g.item_id and m.tenant_id = g.tenant_id
     where g.tenant_id = ${TENANT} and g.id = ${ingredientId}
       for update of g
  `);
  return res.rows[0];
}

export async function updateMenuItemIngredient(
  tx: Tx,
  input: UpdateMenuItemIngredientInput,
  _deps: Clock,
): Promise<MenuItemIngredientCommandResult> {
  const parsed = UpdateMenuItemIngredientInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_ingredients').ok) {
    return { ok: false, error: 'forbidden' };
  }

  const current = await lockIngredient(tx, data.ingredient_id);
  // Es gibt kein Wiederherstellen: Eine entfernte Zutat ist fuer die Pflege weg.
  if (current === undefined || current.archived_at !== null || current.item_archived_at !== null) {
    return { ok: false, error: 'not_found' };
  }

  const creditFrom = Number(current.credit_cents);
  const name = data.name ?? current.name;
  const creditTo = data.credit_cents ?? creditFrom;
  const nameChanged = name !== current.name;
  if (!nameChanged && creditTo === creditFrom) return { ok: true, changed: false };

  try {
    await tx.transaction(async (sp) => {
      const upd = await sp.execute(sql`
        update menu_item_ingredients set name = ${name}, credit_cents = ${creditTo}
         where id = ${data.ingredient_id} and archived_at is null
      `);
      assertAffected(upd, INGREDIENT_INVARIANT_MESSAGE);
    });
  } catch (error) {
    if (isUniqueViolation(error, INGREDIENT_NAME_UNIQUE_INDEX)) {
      return { ok: false, error: 'name_taken' };
    }
    throw error;
  }

  await appendOrderEvent(tx, {
    type: 'menu_ingredient.updated',
    actor: data.actor,
    payload: {
      item_id: current.item_id,
      ingredient_id: data.ingredient_id,
      name_changed: nameChanged,
      credit_from: creditFrom,
      credit_to: creditTo,
    },
  });
  return { ok: true, changed: true };
}

export async function archiveMenuItemIngredient(
  tx: Tx,
  input: ArchiveMenuItemIngredientInput,
  deps: Clock,
): Promise<MenuItemIngredientCommandResult> {
  const parsed = ArchiveMenuItemIngredientInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_ingredients').ok) {
    return { ok: false, error: 'forbidden' };
  }

  const current = await lockIngredient(tx, data.ingredient_id);
  if (current === undefined) return { ok: false, error: 'not_found' };
  if (current.archived_at !== null) return { ok: true, changed: false };
  if (current.item_archived_at !== null) return { ok: false, error: 'not_found' };

  const upd = await tx.execute(sql`
    update menu_item_ingredients set archived_at = ${deps.now()}
     where id = ${data.ingredient_id} and archived_at is null
  `);
  assertAffected(upd, INGREDIENT_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_ingredient.archived',
    actor: data.actor,
    payload: { item_id: current.item_id, ingredient_id: data.ingredient_id },
  });
  return { ok: true, changed: true };
}
