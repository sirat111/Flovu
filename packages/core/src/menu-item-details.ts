import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AllergensSchema,
  ChangeMenuItemDetailsInputSchema,
  ChangeMenuItemLegalInputSchema,
  TaxRateSchema,
  type Allergens,
  type ChangeMenuItemDetailsInput,
  type ChangeMenuItemLegalInput,
  type TaxRate,
} from '@fluvo/schemas';
import type { Clock } from './deps.js';
import { lockOpenCategory } from './menu-category-commands.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { assertAffected, isUniqueViolation } from './sql-helpers.js';

// Name, Nummer und Kategorie eines Gerichts sowie Allergene und Steuersatz (FA-12). Wie die uebrige Kartenpflege: erst
// die Artikelzeile mit FOR UPDATE sperren, dann vergleichen, ein Ereignis nur bei tatsaechlicher Aenderung. Fremde
// Gerichte und Kategorien sind per RLS unsichtbar und melden `not_found`. Ereignisse tragen nie Name oder Nummer im
// Klartext, nur ob sie sich geaendert haben; Kategorien als ID.

// Name des partiellen Unique-Index aus Migration 0012 (je Tenant, ohne Gross/klein).
const ITEM_NUMBER_UNIQUE_INDEX = 'menu_items_tenant_item_number_uq';

const DETAILS_INVARIANT_MESSAGE =
  'Gericht ändern trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

export type ChangeMenuItemDetailsResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        | 'item_number_taken'
        // Groessen gehoeren der Kategorie: Ein Gericht mit Groessenpreisen wechselt sie nicht (ADR 0054).
        | 'sizes_differ';
    };

export type ChangeMenuItemLegalResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'confirmation_stale';
    };

const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export async function changeMenuItemDetails(
  tx: Tx,
  input: ChangeMenuItemDetailsInput,
  _deps: Clock,
): Promise<ChangeMenuItemDetailsResult> {
  const parsed = ChangeMenuItemDetailsInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'change_details').ok) return { ok: false, error: 'forbidden' };

  const res = await tx.execute<{ name: string; item_number: string | null; category_id: string }>(
    sql`select name, item_number, category_id from menu_items where id = ${data.item_id} for update`,
  );
  const current = res.rows[0];
  if (current === undefined) return { ok: false, error: 'not_found' };

  const name = data.name ?? current.name;
  const itemNumber = data.item_number === undefined ? current.item_number : data.item_number;
  const categoryId =
    data.category_id === undefined || sameId(data.category_id, current.category_id)
      ? current.category_id
      : data.category_id;
  const nameChanged = name !== current.name;
  const numberChanged = itemNumber !== current.item_number;
  const categoryChanged = categoryId !== current.category_id;
  if (!nameChanged && !numberChanged && !categoryChanged) return { ok: true, changed: false };

  if (categoryChanged) {
    const sized = await tx.execute<{ ok: number }>(
      sql`select 1 as ok from menu_item_variants
           where item_id = ${data.item_id} and size_id is not null and archived_at is null limit 1`,
    );
    if (sized.rows[0] !== undefined) return { ok: false, error: 'sizes_differ' };
    // Vorab pruefen wie beim Anlegen: eine fremde Kategorie ist per RLS unsichtbar und waere sonst erst ein
    // FK-Fehler statt `not_found`; eine entfernte nimmt kein Gericht mehr auf.
    if (!(await lockOpenCategory(tx, categoryId))) return { ok: false, error: 'not_found' };
  }

  // Doppelte Nummer ohne Vorab-SELECT: der Unique-Index entscheidet. Der SAVEPOINT haelt die aeussere Transaktion
  // nach der Verletzung benutzbar.
  try {
    await tx.transaction(async (sp) => {
      const upd = await sp.execute(sql`
        update menu_items
           set name = ${name}, item_number = ${itemNumber}, category_id = ${categoryId}
         where id = ${data.item_id}
      `);
      assertAffected(upd, DETAILS_INVARIANT_MESSAGE);
    });
  } catch (error) {
    if (isUniqueViolation(error, ITEM_NUMBER_UNIQUE_INDEX)) {
      return { ok: false, error: 'item_number_taken' };
    }
    throw error;
  }

  await appendOrderEvent(tx, {
    type: 'menu_item.details_changed',
    actor: data.actor,
    payload: {
      item_id: data.item_id,
      name_changed: nameChanged,
      item_number_changed: numberChanged,
      category_changed: categoryChanged,
      ...(categoryChanged ? { category_from: current.category_id, category_to: categoryId } : {}),
    },
  });
  return { ok: true, changed: true };
}

// Reihenfolge egal: Umsortieren ist keine Aenderung.
function sameAllergens(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x));
}

export async function changeMenuItemLegal(
  tx: Tx,
  input: ChangeMenuItemLegalInput,
  _deps: Clock,
): Promise<ChangeMenuItemLegalResult> {
  const parsed = ChangeMenuItemLegalInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (data.allergens !== undefined && !assertMenuEditRole(data.role, 'change_allergens').ok) {
    return { ok: false, error: 'forbidden' };
  }
  if (data.tax_rate !== undefined && !assertMenuEditRole(data.role, 'change_tax_rate').ok) {
    return { ok: false, error: 'forbidden' };
  }

  const res = await tx.execute<{ tax_rate: unknown; allergens: unknown }>(
    sql`select tax_rate, allergens from menu_items where id = ${data.item_id} for update`,
  );
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  // Gespeichertes wird geprueft wie jede Eingabe: Ein kaputter Stand ist unerwartet und wird nicht ueberschrieben.
  const currentTax: TaxRate = TaxRateSchema.parse(row.tax_rate);
  const currentAllergens: Allergens = AllergensSchema.parse(row.allergens);

  // Was schon dasteht, ist keine Aenderung, auch nach einer verlorenen Antwort. Erst danach zaehlt die Bestaetigung,
  // und zwar fuer alle Felder, bevor irgendetwas geschrieben wird.
  const allergensTo =
    data.allergens === undefined || sameAllergens(data.allergens, currentAllergens)
      ? undefined
      : data.allergens;
  const taxTo =
    data.tax_rate === undefined || data.tax_rate === currentTax ? undefined : data.tax_rate;
  if (allergensTo === undefined && taxTo === undefined) return { ok: true, changed: false };

  const before = data.warning;
  const allergensConfirmed =
    allergensTo === undefined ||
    (before.allergens_before !== undefined &&
      sameAllergens(before.allergens_before, currentAllergens));
  const taxConfirmed = taxTo === undefined || before.tax_rate_before === currentTax;
  if (!allergensConfirmed || !taxConfirmed) return { ok: false, error: 'confirmation_stale' };

  // Die Zeile ist FOR UPDATE gesperrt; die UPDATEs muessen treffen.
  if (allergensTo !== undefined) {
    const upd = await tx.execute(
      sql`update menu_items set allergens = ${JSON.stringify(allergensTo)}::jsonb where id = ${data.item_id}`,
    );
    assertAffected(upd, DETAILS_INVARIANT_MESSAGE);
    await appendOrderEvent(tx, {
      type: 'menu_item.allergens_changed',
      actor: data.actor,
      payload: {
        item_id: data.item_id,
        from: currentAllergens,
        to: allergensTo,
        warning_confirmed: true,
      },
    });
  }
  if (taxTo !== undefined) {
    const upd = await tx.execute(
      sql`update menu_items set tax_rate = ${taxTo} where id = ${data.item_id}`,
    );
    assertAffected(upd, DETAILS_INVARIANT_MESSAGE);
    await appendOrderEvent(tx, {
      type: 'menu_item.tax_rate_changed',
      actor: data.actor,
      payload: { item_id: data.item_id, from: currentTax, to: taxTo, warning_confirmed: true },
    });
  }
  return { ok: true, changed: true };
}
