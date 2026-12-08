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
  type VariantMoved,
} from '@fluvo/schemas';
import type { Clock } from './deps.js';
import { lockOpenCategory } from './menu-category-commands.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { assertAffected, isUniqueViolation, TENANT } from './sql-helpers.js';

// Name, Nummer und Kategorie eines Gerichts sowie Allergene und Steuersatz (FA-12). Wie die uebrige Kartenpflege: die
// Artikelzeile mit FOR UPDATE sperren, dann vergleichen, ein Ereignis nur bei tatsaechlicher Aenderung. Fremde
// Gerichte und Kategorien sind per RLS unsichtbar und melden `not_found`. Ereignisse tragen nie Name oder Nummer im
// Klartext, nur ob sie sich geaendert haben; Kategorien, Groessen und Preise als ID.
//
// Umhaengen (ADR 0054 Nachtrag): Wechselt ein Gericht mit Groessenpreisen die Kategorie, wandert jeder aktive Preis in
// die gleichnamige Groesse der neuen Kategorie (ohne Gross/klein); Varianten-ID und Aufpreise bleiben. Ein Preis ohne
// Gegenstueck wird archiviert, aber nur, wenn die Eingabe genau diese Preise bestaetigt. Sperrreihenfolge wie die
// Groessen-Befehle: die Karte geteilt, Quell- und Zielkategorie geteilt nach ID, dann das Gericht, dann seine Preise
// nach ID. Ein gleichzeitiges Entfernen einer Groesse der Quell- oder Zielkategorie wartet so auf den Wechsel oder
// umgekehrt; der Spaetere sieht den Stand des Frueheren.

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
        // Die neue Kategorie hat keine Groesse, das Gericht aber Groessenpreise (ADR 0054).
        | 'sizes_differ'
        // Das Gericht stuende auf der Karte ohne Preis.
        | 'last_price';
    }
  // Die bestaetigten wegfallenden Preise passen nicht zum Stand unter der Sperre. Dabei die Preise, die nach diesem
  // Stand wegfielen: Der Server entscheidet die Zuordnung, die Oberflaeche fragt genau sie nach.
  | {
      readonly ok: false;
      readonly error: 'confirmation_stale';
      readonly dropped_variant_ids: readonly string[];
    };

export type ChangeMenuItemLegalResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'confirmation_stale';
    };

const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

interface SizeMove {
  readonly moved: readonly VariantMoved[];
  readonly archived: readonly string[];
}

type SizeMoveResult =
  | ({ readonly ok: true } & SizeMove)
  | { readonly ok: false; readonly error: 'sizes_differ' | 'last_price' }
  | {
      readonly ok: false;
      readonly error: 'confirmation_stale';
      readonly dropped_variant_ids: readonly string[];
    };

// Welche aktiven Groessenpreise mitwandern und welche wegfallen. Laeuft unter den Sperren von Kategorien und Gericht;
// die Preise werden nach ID gesperrt.
async function planSizeMove(
  tx: Tx,
  itemId: string,
  targetCategoryId: string,
  onMenu: boolean,
  confirmed: readonly string[],
): Promise<SizeMoveResult> {
  // Das Gegenstueck mit derselben Regel wie der Unique-Index der Groessen (`lower(name)` unter den aktiven): hoechstens
  // eines je Preis, und zwei Preise finden nie dieselbe Zielgroesse.
  const priced = await tx.execute<{
    id: string;
    size_id: string;
    size_to: string | null;
  }>(sql`
    select v.id, v.size_id, t.id as size_to
      from menu_item_variants v
      join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
      left join menu_category_sizes t
        on t.tenant_id = v.tenant_id and t.category_id = ${targetCategoryId}
       and t.archived_at is null and lower(t.name) = lower(s.name)
     where v.tenant_id = ${TENANT} and v.item_id = ${itemId} and v.archived_at is null
     order by v.id
       for update of v
  `);
  const dropped: string[] = [];
  const moved: VariantMoved[] = [];
  if (priced.rows.length > 0) {
    const sizes = await tx.execute<{ ok: number }>(sql`
      select 1 as ok from menu_category_sizes
       where tenant_id = ${TENANT} and category_id = ${targetCategoryId} and archived_at is null
       limit 1
    `);
    if (sizes.rows[0] === undefined) return { ok: false, error: 'sizes_differ' };
    for (const v of priced.rows) {
      if (v.size_to === null) dropped.push(v.id);
      else moved.push({ variant_id: v.id, size_from: v.size_id, size_to: v.size_to });
    }
    if (onMenu && moved.length === 0) return { ok: false, error: 'last_price' };
  }
  const wanted = new Set(confirmed.map((id) => id.toLowerCase()));
  if (wanted.size !== dropped.length || dropped.some((id) => !wanted.has(id))) {
    return { ok: false, error: 'confirmation_stale', dropped_variant_ids: dropped };
  }
  return { ok: true, moved, archived: dropped };
}

// Sperrt erst die Karte, dann Quell- und Zielkategorie, alles geteilt und die Kategorien nach ID (Gesamtordnung Karte →
// Kategorien nach ID). Die Karte zuerst: Das Verschieben einer Kategorie haelt sie exklusiv und nummeriert die
// Kategorien in neuer Reihenfolge, nicht nach ID; ohne sie stuende ein Kreis offen. `false`: eine Kategorie unbekannt,
// fremd oder entfernt. Auch das Anlegen eines Angebots sperrt so.
export async function lockCategories(tx: Tx, ids: readonly string[]): Promise<boolean> {
  await tx.execute(sql`select id from menus where tenant_id = ${TENANT} for share`);
  for (const id of [...new Set(ids)].sort()) {
    if (!(await lockOpenCategory(tx, id))) return false;
  }
  return true;
}

export async function changeMenuItemDetails(
  tx: Tx,
  input: ChangeMenuItemDetailsInput,
  deps: Clock,
): Promise<ChangeMenuItemDetailsResult> {
  const parsed = ChangeMenuItemDetailsInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'change_details').ok) return { ok: false, error: 'forbidden' };

  // Erst ohne Sperre lesen, in welcher Kategorie das Gericht steht: Ein Wechsel sperrt die Kategorien vor dem Gericht.
  const seen = await tx.execute<{ category_id: string }>(
    sql`select category_id from menu_items where id = ${data.item_id} and tenant_id = ${TENANT}`,
  );
  const source = seen.rows[0]?.category_id;
  if (source === undefined) return { ok: false, error: 'not_found' };
  const target =
    data.category_id === undefined || sameId(data.category_id, source)
      ? source
      : data.category_id.toLowerCase();
  const categoryChanged = target !== source;
  // Wegfallende Preise gibt es nur bei einem Wechsel. Mit der eigenen Kategorie ist eine Liste nur als Wiederholung
  // eines schon ausgefuehrten Wechsels stimmig: leer oder nur schon Weggefallenes (der Zielzustand besteht). Ein noch
  // aktiver oder fremder Preis darin waere ein Widerspruch.
  const confirmed = [...new Set((data.dropped_variant_ids ?? []).map((id) => id.toLowerCase()))];
  if (!categoryChanged && confirmed.length > 0) {
    const gone = await tx.execute<{ n: string | number }>(sql`
      select count(*) as n from menu_item_variants
       where tenant_id = ${TENANT} and item_id = ${data.item_id} and archived_at is not null
         and id in (${sql.join(
           confirmed.map((id) => sql`${id}`),
           sql`, `,
         )})
    `);
    if (Number(gone.rows[0]?.n ?? 0) !== confirmed.length) {
      return { ok: false, error: 'invalid_input' };
    }
  }
  if (categoryChanged && !(await lockCategories(tx, [source, target]))) {
    return { ok: false, error: 'not_found' };
  }

  const res = await tx.execute<{
    name: string;
    item_number: string | null;
    category_id: string;
    archived_at: Date | null;
  }>(
    sql`select name, item_number, category_id, archived_at from menu_items where tenant_id = ${TENANT} and id = ${data.item_id} for update`,
  );
  const current = res.rows[0];
  if (current === undefined) return { ok: false, error: 'not_found' };
  // Inzwischen in einer anderen Kategorie: Die Eingabe galt einem anderen Stand.
  if (data.category_id !== undefined && current.category_id !== source) {
    return { ok: false, error: 'not_found' };
  }

  const name = data.name ?? current.name;
  const itemNumber = data.item_number === undefined ? current.item_number : data.item_number;
  const nameChanged = name !== current.name;
  const numberChanged = itemNumber !== current.item_number;
  if (!nameChanged && !numberChanged && !categoryChanged) return { ok: true, changed: false };

  let sizeMove: SizeMove = { moved: [], archived: [] };
  if (categoryChanged) {
    const plan = await planSizeMove(
      tx,
      data.item_id,
      target,
      current.archived_at === null,
      data.dropped_variant_ids ?? [],
    );
    if (!plan.ok) return plan;
    sizeMove = plan;
  }

  // Doppelte Nummer ohne Vorab-SELECT: der Unique-Index entscheidet. Der SAVEPOINT haelt die aeussere Transaktion
  // nach der Verletzung benutzbar. Die Kategorie wird nur bei einem Wechsel geschrieben: `source` ist ungesperrt
  // gelesen, ein Umbenennen hinter einem Umhaengen setzte das Gericht sonst zurueck.
  const category = categoryChanged ? sql`, category_id = ${target}` : sql``;
  try {
    await tx.transaction(async (sp) => {
      const upd = await sp.execute(sql`
        update menu_items
           set name = ${name}, item_number = ${itemNumber}${category}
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

  // Weggefallene Preise bleiben archiviert an ihrer alten Groesse; die wandernden nehmen die Groesse der neuen Kategorie.
  const now = deps.now();
  for (const variantId of sizeMove.archived) {
    const upd = await tx.execute(sql`
      update menu_item_variants set archived_at = ${now} where id = ${variantId} and archived_at is null
    `);
    assertAffected(upd, DETAILS_INVARIANT_MESSAGE);
  }
  for (const move of sizeMove.moved) {
    const upd = await tx.execute(sql`
      update menu_item_variants set size_id = ${move.size_to} where id = ${move.variant_id}
    `);
    assertAffected(upd, DETAILS_INVARIANT_MESSAGE);
  }

  await appendOrderEvent(tx, {
    type: 'menu_item.details_changed',
    actor: data.actor,
    payload: {
      item_id: data.item_id,
      name_changed: nameChanged,
      item_number_changed: numberChanged,
      category_changed: categoryChanged,
      ...(categoryChanged
        ? {
            category_from: current.category_id,
            category_to: target,
            variants_moved: sizeMove.moved,
            variants_archived: sizeMove.archived,
          }
        : {}),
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
    sql`select tax_rate, allergens from menu_items where tenant_id = ${TENANT} and id = ${data.item_id} for update`,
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
