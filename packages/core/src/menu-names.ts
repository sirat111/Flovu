import { sql, type Tx } from '@fluvo/db';
import {
  compareCodeUnits,
  MENU_NAME_KINDS,
  menuNameKey,
  SINGLE_PRICE_VARIANT_NAME,
  withoutInvisibleChars,
  type MenuImportPlan,
  type MenuNameKind,
  type MenuNames,
  type RawMenuName,
} from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Die Namensliste der Speisekarte (ADR 0068): nur die Namen, die ein Gast sagt — Gerichte, Größen, Wahlen, Extras,
// Kombis und Kategorien. Kanalneutral; die KI am Telefon nimmt sie als Hörhilfe, der Messbefehl zählt sie (Q5).
//
// Archiviertes fehlt. „Gerade nicht verfügbar“ und ausgeschaltete Kombis bleiben drin: Die Spracherkennung soll das
// Gericht verstehen, damit die Prüfung sagen kann, dass es aus ist. Gleiche Namen werden zusammengelegt
// (`menuNameKey`), die Reihenfolge ist fest. Keine Preise, keine Verfügbarkeit, keine Beschreibungen, keine Allergene.

// Legt gleiche Namen zusammen und ordnet nach Schlüssel (nach Zeichencode, nicht nach Sprache). Rein; dieselbe Menge
// ergibt in jeder Reihenfolge dieselbe Liste.
export function collectMenuNames(raw: readonly RawMenuName[]): MenuNames {
  const byKey = new Map<string, { name: string; kinds: Set<MenuNameKind> }>();
  for (const entry of raw) {
    // Unsichtbare Zeichen (etwa aus kopierten PDF-Karten) hört niemand; ein Name nur aus ihnen fällt weg.
    const spelled = withoutInvisibleChars(entry.name.normalize('NFC').replace(/\s+/g, ' ')).trim();
    const key = menuNameKey(spelled);
    if (key === '') continue;
    const seen = byKey.get(key);
    if (seen === undefined) {
      byKey.set(key, { name: spelled, kinds: new Set([entry.kind]) });
      continue;
    }
    // Von mehreren Schreibweisen bleibt die nach Zeichencode erste, damit die Eingabe-Reihenfolge nichts ändert.
    if (compareCodeUnits(spelled, seen.name) < 0) seen.name = spelled;
    seen.kinds.add(entry.kind);
  }
  return [...byKey.entries()]
    .sort(([x], [y]) => compareCodeUnits(x, y))
    .map(([, entry]) => ({
      name: entry.name,
      kinds: MENU_NAME_KINDS.filter((kind) => entry.kinds.has(kind)),
    }));
}

// Die Namen eines Import-Plans, vor dem Zusammenlegen. Kombis kennt das Import-Format nicht.
export function importPlanMenuNames(plan: MenuImportPlan): readonly RawMenuName[] {
  return plan.categories.flatMap((category) => [
    ...(category.items.length === 0
      ? []
      : [{ kind: 'category', name: category.name } satisfies RawMenuName]),
    ...category.sizes.map((name): RawMenuName => ({ kind: 'size', name })),
    ...category.items.flatMap((item) => [
      { kind: 'item', name: item.name } satisfies RawMenuName,
      ...item.extras.map((extra): RawMenuName => ({ kind: 'extra', name: extra.name })),
      ...item.choice_groups.flatMap((group) =>
        group.choices.map((choice): RawMenuName => ({ kind: 'choice', name: choice.name })),
      ),
    ]),
  ]);
}

type NameRow = { name: string };

// Die Namensliste der Karte des Restaurants der Sitzung. Läuft im `withTenant`-Kontext des Aufrufers und liest nur.
// Jede gelesene Tabelle ist zusätzlich zu RLS im Text der Abfrage an den Tenant gebunden (Regel 6).
export async function readMenuNames(tx: Tx): Promise<MenuNames> {
  const items = await tx.execute<NameRow>(sql`
    select i.name
      from menu_items i
     where i.tenant_id = ${TENANT} and i.archived_at is null
  `);
  // Eine Größe zählt nur, solange ein nicht entferntes Gericht sie mit einer nicht entfernten Variante trägt. Der
  // Einheitspreis eines Gerichts ohne Größen ist keine Größe.
  const sizes = await tx.execute<NameRow>(sql`
    select distinct coalesce(s.name, v.name) as name
      from menu_item_variants v
      join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
      left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
     where v.tenant_id = ${TENANT} and i.tenant_id = ${TENANT}
       and v.archived_at is null and i.archived_at is null
       and (v.size_id is null or (s.tenant_id = ${TENANT} and s.archived_at is null
            and s.category_id = i.category_id))
  `);
  const extras = await tx.execute<NameRow>(sql`
    select distinct o.name
      from menu_options o
      join menu_items i on i.id = o.item_id and i.tenant_id = o.tenant_id
     where o.tenant_id = ${TENANT} and i.tenant_id = ${TENANT}
       and o.archived_at is null and i.archived_at is null
  `);
  const choices = await tx.execute<NameRow>(sql`
    select distinct c.name
      from menu_item_choices c
      join menu_item_choice_groups g
        on g.id = c.group_id and g.item_id = c.item_id and g.tenant_id = c.tenant_id
      join menu_items i on i.id = c.item_id and i.tenant_id = c.tenant_id
     where c.tenant_id = ${TENANT} and g.tenant_id = ${TENANT} and i.tenant_id = ${TENANT}
       and c.archived_at is null and g.archived_at is null and i.archived_at is null
  `);
  const combos = await tx.execute<NameRow>(sql`
    select o.name
      from offers o
     where o.tenant_id = ${TENANT} and o.kind = 'combo' and o.archived_at is null
  `);

  // Eine Kategorie ohne Gericht sagt kein Gast.
  const categories = await tx.execute<NameRow>(sql`
    select distinct c.name
      from menu_categories c
      join menu_items i on i.category_id = c.id and i.tenant_id = c.tenant_id
     where c.tenant_id = ${TENANT} and i.tenant_id = ${TENANT}
       and c.archived_at is null and i.archived_at is null
  `);

  const named = (kind: MenuNameKind, rows: readonly NameRow[]): RawMenuName[] =>
    rows.map((row) => ({ kind, name: row.name }));
  return collectMenuNames([
    ...named('item', items.rows),
    ...named(
      'size',
      sizes.rows.filter((row) => row.name !== SINGLE_PRICE_VARIANT_NAME),
    ),
    ...named('extra', extras.rows),
    ...named('choice', choices.rows),
    ...named('combo', combos.rows),
    ...named('category', categories.rows),
  ]);
}
