import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  countMenuImport,
  MenuImportedPayloadSchema,
  MenuImportPlanSchema,
  type ImportSource,
  type MenuImportCounts,
  type MenuImportedPayload,
  type MenuImportPlan,
  type PlannedItem,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { createMenuCategory, lockMenu } from './menu-category-commands.js';
import { createMenuChoiceGroup } from './menu-choice-commands.js';
import { createMenuItemIngredient } from './menu-ingredient-commands.js';
import { createMenuItem } from './menu-item-commands.js';
import { createMenuOption } from './menu-option-commands.js';
import { createCategorySize } from './menu-size-commands.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Schreibt einen geprüften Speisekarten-Plan (plan-menu-import.ts) in die leere Karte des Restaurants (ADR 0057). Nur
// über die Kern-Befehle der Kartenpflege, mit denselben Regeln und Einzelereignissen wie von Hand; davor ein
// Sammel-Ereignis `menu.imported` mit Anzahlen. Alles läuft in einem SAVEPOINT der hereingereichten Transaktion:
// Lehnt ein Befehl ab, oder ist es ein Probelauf, wird er zurückgerollt und es bleibt nichts. Den Tenant setzt der
// Aufrufer mit `withTenant` (ADR 0020), wie bei jedem Kern-Befehl.
//
// Akteur `system` und Rolle `owner` stehen fest hier, nie aus einer Eingabe: Der Import ist ein Betreiber-Werkzeug,
// kein Weg für Inhaber oder Annahme (ein Test hält ihn aus der API heraus).

const ACTOR = 'system';
const ROLE = 'owner';
const WHO = { role: ROLE, actor: ACTOR } as const;

type Refusal<R> = R extends { readonly ok: false; readonly error: infer E } ? E : never;

// Was ein Kern-Befehl ablehnen kann, unverändert weitergegeben.
export type ImportStepError =
  | Refusal<Awaited<ReturnType<typeof createMenuCategory>>>
  | Refusal<Awaited<ReturnType<typeof createCategorySize>>>
  | Refusal<Awaited<ReturnType<typeof createMenuItem>>>
  | Refusal<Awaited<ReturnType<typeof createMenuItemIngredient>>>
  | Refusal<Awaited<ReturnType<typeof createMenuOption>>>
  | Refusal<Awaited<ReturnType<typeof createMenuChoiceGroup>>>;

export type ImportMenuResult =
  | { readonly ok: true; readonly applied: boolean; readonly counts: MenuImportCounts }
  // `menu_not_found`: Das Restaurant hat keine (sichtbare) Karte. `menu_not_empty`: Es gibt schon eine Kategorie oder
  // ein Gericht, auch ein entferntes.
  | { readonly ok: false; readonly error: 'menu_not_found' | 'menu_not_empty' }
  // Ein Befehl hat abgelehnt; `source` nennt die Zeile des Plans, nie einen Inhalt.
  | { readonly ok: false; readonly error: ImportStepError; readonly source: ImportSource };

export interface ImportMenuOptions {
  // false: Probelauf, am Ende immer zurückgerollt.
  readonly apply: boolean;
  // SHA-256 der vier Dateien (Hex, klein), vom Aufrufer berechnet; steht im Sammel-Ereignis.
  readonly sourceSha256?: string;
}

// Trägt das Ergebnis aus dem SAVEPOINT heraus und rollt ihn dabei zurück.
// Ein ausdrückliches Feld statt einer Parameter-Property: Der Node-Loader der Skripte entfernt nur Typen.
class RollBack {
  readonly result: ImportMenuResult;
  constructor(result: ImportMenuResult) {
    this.result = result;
  }
}

const INVARIANT = 'importMenu: Plan und Karte passen nicht zusammen (Invariante verletzt)';

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error(INVARIANT);
  return value;
}

// Leer heißt: keine Kategorie und kein Gericht, auch kein entferntes. Den Tenant setzt der Aufrufer mit `withTenant`.
export async function menuIsEmpty(tx: Tx): Promise<boolean> {
  const res = await tx.execute<{ used: boolean }>(sql`
    select exists (select 1 from menu_categories where tenant_id = ${TENANT})
        or exists (select 1 from menu_items where tenant_id = ${TENANT}) as used
  `);
  return res.rows[0]?.used === false;
}

function refuse(error: ImportStepError, source: ImportSource): never {
  throw new RollBack({ ok: false, error, source });
}

async function importItem(
  tx: Tx,
  categoryId: string,
  sizeIds: readonly string[],
  item: PlannedItem,
  deps: Clock & IdSource,
): Promise<void> {
  // Das Plan-Schema sichert: genau ein Einheitspreis, oder Preise in vorhandenen Größen, jede einmal.
  const single = item.variants.length === 1 && item.variants[0]?.size_index === null;
  const prices = single
    ? []
    : item.variants.map((v) => ({
        size_id: required(v.size_index === null ? undefined : sizeIds[v.size_index]),
        price_cents: v.price_cents,
      }));
  const created = await createMenuItem(
    tx,
    {
      ...WHO,
      category_id: categoryId,
      name: item.name,
      ...(item.item_number === null ? {} : { item_number: item.item_number }),
      tax_rate: item.tax_rate,
      allergens: [...item.allergens],
      prices,
      ...(single ? { default_price_cents: required(item.variants[0]).price_cents } : {}),
    },
    deps,
  );
  if (!created.ok) refuse(created.error, item.source);

  // `variantIds[i]` gehört zu `prices[i]`, beim Einheitspreis zum einen Preis: in beiden Fällen zu `variants[i]`.
  if (created.variantIds.length !== item.variants.length) throw new Error(INVARIANT);
  const variantOf = new Map(
    item.variants.map((v, i) => [v.size_index, required(created.variantIds[i])] as const),
  );

  for (const ingredient of item.ingredients) {
    const result = await createMenuItemIngredient(
      tx,
      {
        ...WHO,
        item_id: created.itemId,
        name: ingredient.name,
        credit_cents: ingredient.credit_cents,
      },
      deps,
    );
    if (!result.ok) refuse(result.error, item.source);
  }

  for (const extra of item.extras) {
    const surcharges = extra.surcharges.map((s) => ({
      variant_id: required(variantOf.get(s.size_index)),
      surcharge_cents: s.surcharge_cents,
    }));
    const result = await createMenuOption(
      tx,
      { ...WHO, item_id: created.itemId, name: extra.name, surcharges },
      deps,
    );
    if (!result.ok) refuse(result.error, extra.source);
  }

  for (const group of item.choice_groups) {
    const result = await createMenuChoiceGroup(
      tx,
      {
        ...WHO,
        item_id: created.itemId,
        name: group.name,
        choices: group.choices.map((c) => ({ name: c.name, surcharge_cents: c.surcharge_cents })),
      },
      deps,
    );
    if (!result.ok) refuse(result.error, group.source);
  }
}

async function writePlan(
  tx: Tx,
  plan: MenuImportPlan,
  payload: MenuImportedPayload,
  deps: Clock & IdSource,
): Promise<ImportMenuResult | undefined> {
  if ((await lockMenu(tx)) === undefined) return { ok: false, error: 'menu_not_found' };
  if (!(await menuIsEmpty(tx))) return { ok: false, error: 'menu_not_empty' };

  const event = await appendOrderEvent(tx, { type: 'menu.imported', actor: ACTOR, payload });
  assertRecorded(event, 'importMenu: Ereignis wurde nicht neu aufgezeichnet');

  for (const category of plan.categories) {
    const created = await createMenuCategory(tx, { ...WHO, name: category.name }, deps);
    if (!created.ok) refuse(created.error, category.source);
    const sizeIds: string[] = [];
    for (const name of category.sizes) {
      const size = await createCategorySize(
        tx,
        { ...WHO, category_id: created.categoryId, name },
        deps,
      );
      if (!size.ok) refuse(size.error, category.source);
      sizeIds.push(size.sizeId);
    }
    for (const item of category.items) {
      await importItem(tx, created.categoryId, sizeIds, item, deps);
    }
  }
  return undefined;
}

export async function importMenu(
  tx: Tx,
  plan: MenuImportPlan,
  deps: Clock & IdSource,
  options: ImportMenuOptions,
): Promise<ImportMenuResult> {
  // Plan und Hash kommen vom Betreiber-Werkzeug; passen sie nicht zur Form, ist das ein Programmfehler, und es wird
  // nichts geschrieben.
  const checked = MenuImportPlanSchema.parse(plan);
  const counts = countMenuImport(checked);
  const payload = MenuImportedPayloadSchema.parse({
    ...counts,
    ...(options.sourceSha256 === undefined ? {} : { source_sha256: options.sourceSha256 }),
  });
  try {
    await tx.transaction(async (sp) => {
      const refused = await writePlan(sp, checked, payload, deps);
      if (refused !== undefined) throw new RollBack(refused);
      if (!options.apply) throw new RollBack({ ok: true, applied: false, counts });
    });
  } catch (error) {
    if (error instanceof RollBack) return error.result;
    throw error;
  }
  return { ok: true, applied: true, counts };
}
