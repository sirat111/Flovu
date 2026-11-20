import { sql, type Tx } from '@fluvo/db';
import {
  ComboOfferSchema,
  ComboPartSchema,
  fieldIssuesOf,
  isBelowListPrice,
  normalizeToppingName,
  OwnerComboSchema,
  type Cents,
  type ComboOffer,
  type ComboPart,
  type FieldIssue,
  type OfferKind,
  type OwnerCombo,
  type OwnerComboWarning,
  type OwnerCombosResponse,
} from '@fluvo/schemas';
import { compareText } from './compare-text.js';
import {
  compareEntries,
  entryOf,
  ownerOffersDay,
  referenceProblems,
  selectionOf,
  todayOf,
  waitsForHoliday,
  type OwnerOfferEntryRow,
  type OwnerOffersDay,
} from './offer-owner-reads.js';
import { selectionCovers, validOnDay, type OfferTarget } from './offer-pricing.js';
import { TENANT } from './sql-helpers.js';

// Leseweg der Kombis auf der Inhaber-Seite „Angebote“ (ADR 0065, Nachtrag 2026-11-19): alle nicht entfernten Kombis,
// auch ausgeschaltete, mit ihren Bestandteilen, den Namen von Kategorie, Groesse und Gerichten, wie sie heute auf der
// Karte stehen, und den Warnungen der Pflege. Je Bestandteil dazu die Extras der Gerichte, die er heute auswaehlt:
// Aus ihnen waehlt der Inhaber die inklusiven Belaege.
//
// Die Warnungen sind eine reine Regel (`ownerCombosOf`) und folgen der Rechnung: Ob eine Kombi wirken kann, prueft
// dasselbe Schema wie `readComboOffers`; was ein Bestandteil auswaehlt, sagt `selectionCovers` gegen dieselben
// bestellbaren Varianten wie beim Tagespreis; ein Belag zaehlt wie in `splitIncludedToppings` ueber
// `normalizeToppingName`. Eine Kombi, die sich nicht einmal lesen laesst, steht nur mit ID unter `unreadable`.
// Sieben Abfragen, egal wie viele Kombis; jede Tabelle zusaetzlich zu RLS am Tenant (Regel 6).

export interface ReadOwnerCombosOptions {
  // Fuers Log des Aufrufers: je Kombi, die die Pruefung der Rechnung oder die Lese-Form nicht besteht, einmal die
  // Feldpfade und Codes beider Pruefungen, nie die Werte.
  readonly onInvalid?: (offerId: string, issues: readonly FieldIssue[]) => void;
}

export type OwnerComboRow = {
  id: string;
  name: unknown;
  price_cents: unknown;
  weekdays: unknown;
  holidays: unknown;
  order_types: unknown;
  active: unknown;
};

// Ein nicht entfernter Bestandteil mit seiner Kategorie und Groesse; die `*_archived`-Spalten sind leer oder falsch,
// wenn er keine nennt.
export type OwnerComboComponentRow = {
  id: string;
  offer_id: string;
  sort_order: number;
  quantity: unknown;
  included_topping_count: unknown;
  category_id: string | null;
  size_id: string | null;
  category_name: unknown;
  category_archived: boolean | null;
  size_name: unknown;
  size_archived: boolean | null;
};

// Ein aktiver Eintrag der Auswahl in derselben Form wie beim Tagespreis, gebunden an den Bestandteil.
export type OwnerComboEntryRow = Omit<OwnerOfferEntryRow, 'offer_id'> & { component_id: string };
export type OwnerComboToppingRow = { component_id: string; name: unknown };
// Eine bestellbare Variante, wie die Rechnung sie sieht, mit ihrer ID: An ihr haengen die Aufpreise der Extras.
export type OwnerComboTarget = OfferTarget & { readonly variant_id: string };
// Ein nicht entferntes Extra mit Aufpreis fuer eine Variante: Nur dort laesst es sich bestellen.
export type OwnerComboExtra = { readonly variant_id: string; readonly name: unknown };

export type OwnerCombosInput = {
  readonly combos: readonly OwnerComboRow[];
  readonly components: readonly OwnerComboComponentRow[];
  readonly entries: readonly OwnerComboEntryRow[];
  readonly toppings: readonly OwnerComboToppingRow[];
  readonly targets: readonly OwnerComboTarget[];
  readonly extras: readonly OwnerComboExtra[];
};

type ComboCode = Extract<OwnerComboWarning, { readonly component_index: null }>['code'];
type ComponentCode = Extract<OwnerComboWarning, { readonly component_index: number }>['code'];

// Reihenfolge der Warnungen, wie im Schema.
const COMBO_CODES: readonly ComboCode[] = ['invalid_offer', 'not_cheaper', 'no_upcoming_holiday'];
const COMPONENT_CODES: readonly ComponentCode[] = [
  'category_archived',
  'size_archived',
  'item_archived',
  'size_not_in_item_category',
  'no_effective_item',
  'toppings_fewer_than_included',
  'toppings_without_included',
  'topping_not_offered',
];

const COMBO: OfferKind = 'combo';

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return groups;
}

export type Topping = { readonly key: string; readonly name: string };

// Die Extras der ausgewaehlten Varianten, je Belag (`normalizeToppingName`) einmal, nach Schluessel. Angezeigt wird
// der Name, wie der Inhaber ihn an einem der Gerichte schreibt; bei verschiedenen Schreibweisen der kleinste nach
// Code-Einheiten, damit dieselben Daten dieselbe Antwort geben.
export function availableToppingsOf(
  covered: readonly OwnerComboTarget[],
  extrasOf: ReadonlyMap<string, readonly OwnerComboExtra[]>,
): Topping[] {
  const byKey = new Map<string, string>();
  for (const target of covered) {
    for (const extra of extrasOf.get(target.variant_id) ?? []) {
      if (typeof extra.name !== 'string') continue;
      const key = normalizeToppingName(extra.name);
      if (key === '') continue;
      const name = extra.name.normalize('NFC').trim();
      const seen = byKey.get(key);
      if (seen === undefined || compareText(name, seen) < 0) byKey.set(key, name);
    }
  }
  return [...byKey.entries()]
    .map(([key, name]) => ({ key, name }))
    .sort((a, b) => compareText(a.key, b.key));
}

type ComponentRead = {
  readonly form: unknown;
  readonly codes: ReadonlySet<ComponentCode>;
  readonly part: ComboPart | undefined;
  // Der guenstigste Kartenpreis eines Stuecks; leer, wenn der Bestandteil heute nichts auswaehlt.
  readonly cheapest: Cents | null;
};

function toppingCodes(part: ComboPart, coversSomething: boolean, offered: ReadonlySet<string>) {
  const codes: ComponentCode[] = [];
  const count = part.included_topping_count;
  const names = part.included_toppings;
  if (count > 0 && names.length < count) codes.push('toppings_fewer_than_included');
  if (count === 0 && names.length > 0) codes.push('toppings_without_included');
  // Waehlt der Bestandteil nichts aus, sagt das schon eine andere Warnung; jeder Name waere sonst „nicht im Angebot“.
  if (coversSomething && names.some((name) => !offered.has(name))) {
    codes.push('topping_not_offered');
  }
  return codes;
}

function componentOf(
  row: OwnerComboComponentRow,
  entries: readonly OwnerComboEntryRow[],
  toppings: readonly OwnerComboToppingRow[],
  input: OwnerCombosInput,
  extrasOf: ReadonlyMap<string, readonly OwnerComboExtra[]>,
): ComponentRead {
  const own = [...entries].sort(compareEntries);
  const names = toppings.map((t) => t.name).sort((a, b) => compareText(textOf(a), textOf(b)));
  const codes = new Set<ComponentCode>(referenceProblems(row, own));
  // Die Form, mit der die Rechnung zuordnet: Laesst sich der Bestandteil so nicht lesen, waehlt er nichts aus.
  const checked = ComboPartSchema.safeParse({
    quantity: row.quantity,
    included_topping_count: row.included_topping_count,
    category_id: row.category_id,
    size_id: row.size_id,
    items: own.map((e) => ({
      item_id: e.item_id,
      size_id: e.size_id,
      role: e.role,
      archived_at: null,
    })),
    included_toppings: names,
  });
  const part = checked.success ? checked.data : undefined;
  const covered = part === undefined ? [] : input.targets.filter((t) => selectionCovers(part, t));
  const available = availableToppingsOf(covered, extrasOf);
  const offered = new Set(available.map((t) => t.key));
  if (covered.length === 0 && codes.size === 0) codes.add('no_effective_item');
  if (part !== undefined) {
    for (const code of toppingCodes(part, covered.length > 0, offered)) codes.add(code);
  }
  const prices = covered.map((t) => t.price_cents);
  return {
    form: {
      quantity: row.quantity,
      included_topping_count: row.included_topping_count,
      selection: selectionOf(row),
      entries: own.map(entryOf),
      matched_item_count: new Set(covered.map((t) => t.item_id)).size,
      included_toppings: names.map((name) => ({
        name,
        offered: typeof name === 'string' && offered.has(name),
      })),
      available_toppings: available,
    },
    codes,
    part,
    cheapest: prices.length === 0 ? null : Math.min(...prices),
  };
}

// Die guenstigste Wahl auf der Karte: je Stueck der guenstigste Kartenpreis seines Bestandteils (ohne Wahl und
// Extras), wie die Verteilung ihn als Kartenpreis nimmt. Leer, wenn ein Bestandteil heute nichts auswaehlt.
function cheapestSumOf(components: readonly ComponentRead[]): Cents | null {
  if (components.length === 0) return null;
  let sum = 0;
  for (const component of components) {
    if (component.cheapest === null || component.part === undefined) return null;
    sum += component.cheapest * component.part.quantity;
  }
  return sum;
}

type ComboCheck =
  | { readonly ok: true; readonly combo: ComboOffer }
  | { readonly ok: false; readonly issues: readonly FieldIssue[] };

// Die Rechnung liest die Kombi so (`readComboOffers` ueber `comboOffersOf`); hier dasselbe Schema, auch fuer
// ausgeschaltete, damit beim Scheitern die Feldpfade fuers Log bleiben.
function comboCheckOf(row: OwnerComboRow, components: readonly ComponentRead[]): ComboCheck {
  const checked = ComboOfferSchema.safeParse({
    id: row.id,
    name: row.name,
    price_cents: row.price_cents,
    weekdays: row.weekdays,
    holidays: row.holidays,
    order_types: row.order_types,
    active: row.active,
    archived_at: null,
    parts: components.map((c) => c.part ?? null),
  });
  return checked.success
    ? { ok: true, combo: checked.data }
    : { ok: false, issues: fieldIssuesOf(checked.error) };
}

function comboCodes(
  check: ComboCheck,
  cheapestSum: Cents | null,
  day: OwnerOffersDay,
): Set<ComboCode> {
  const codes = new Set<ComboCode>();
  if (!check.ok) {
    codes.add('invalid_offer');
    return codes;
  }
  if (cheapestSum !== null && !isBelowListPrice(check.combo.price_cents, cheapestSum)) {
    codes.add('not_cheaper');
  }
  if (waitsForHoliday(check.combo, day.upcoming_holidays)) codes.add('no_upcoming_holiday');
  return codes;
}

function warningsOf(
  combo: ReadonlySet<ComboCode>,
  components: readonly ComponentRead[],
): OwnerComboWarning[] {
  const warnings: OwnerComboWarning[] = COMBO_CODES.filter((code) => combo.has(code)).map(
    (code) => ({ code, component_index: null }),
  );
  for (const [index, component] of components.entries()) {
    for (const code of COMPONENT_CODES) {
      if (component.codes.has(code)) warnings.push({ code, component_index: index });
    }
  }
  return warnings;
}

// Beide Pruefungen koennen denselben Feldpfad nennen; ins Log kommt er einmal.
function addNew(issues: FieldIssue[], more: readonly FieldIssue[]): void {
  for (const issue of more) {
    if (!issues.some((seen) => seen.path === issue.path && seen.code === issue.code)) {
      issues.push(issue);
    }
  }
}

export function ownerCombosOf(
  input: OwnerCombosInput,
  day: OwnerOffersDay,
  options: ReadOwnerCombosOptions = {},
): OwnerCombosResponse {
  const today = todayOf(day);
  const componentsOf = groupBy(input.components, (c) => c.offer_id);
  const entriesOf = groupBy(input.entries, (e) => e.component_id);
  const toppingsOf = groupBy(input.toppings, (t) => t.component_id);
  const extrasOf = groupBy(input.extras, (e) => e.variant_id);
  const sorted = [...input.combos].sort(
    (a, b) => compareText(textOf(a.name), textOf(b.name)) || compareText(a.id, b.id),
  );

  const combos: OwnerCombo[] = [];
  const unreadable: string[] = [];
  for (const row of sorted) {
    const components = (componentsOf.get(row.id) ?? [])
      .sort((a, b) => a.sort_order - b.sort_order || compareText(a.id, b.id))
      .map((c) =>
        componentOf(c, entriesOf.get(c.id) ?? [], toppingsOf.get(c.id) ?? [], input, extrasOf),
      );
    const check = comboCheckOf(row, components);
    const cheapestSum = cheapestSumOf(components);
    const issues: FieldIssue[] = check.ok ? [] : [...check.issues];
    const form = OwnerComboSchema.safeParse({
      id: row.id,
      name: row.name,
      price_cents: row.price_cents,
      weekdays: row.weekdays,
      holidays: row.holidays,
      order_types: row.order_types,
      active: row.active,
      components: components.map((c) => c.form),
      cheapest_list_price_sum_cents: cheapestSum,
      applies_today: check.ok && validOnDay(check.combo, today),
      warnings: warningsOf(comboCodes(check, cheapestSum, day), components),
    });
    if (form.success) {
      combos.push(form.data);
    } else {
      unreadable.push(row.id);
      addNew(issues, fieldIssuesOf(form.error));
    }
    if (issues.length > 0) options.onInvalid?.(row.id, issues);
  }
  return { combos, unreadable: unreadable.sort(compareText) };
}

// Tenant-Filter an jeder Tabelle und jedem Join, als zweite Sicherung neben RLS (Regel 6). Nur Bestandteile, Eintraege
// und Belaege nicht entfernter Kombis; ihre eigenen archivierten Zeilen gehoeren zu einer frueheren Fassung.
async function comboRows(tx: Tx) {
  const combos = await tx.execute<OwnerComboRow>(sql`
    select o.id, o.name, o.price_cents, o.weekdays, o.holidays, o.order_types, o.active
      from offers o
     where o.tenant_id = ${TENANT} and o.kind = ${COMBO} and o.archived_at is null
  `);
  const components = await tx.execute<OwnerComboComponentRow>(sql`
    select c.id, c.offer_id, c.sort_order, c.quantity, c.included_topping_count, c.category_id, c.size_id,
           m.name as category_name, (m.archived_at is not null) as category_archived,
           s.name as size_name, (s.archived_at is not null) as size_archived
      from offer_combo_components c
      join offers o on o.id = c.offer_id and o.tenant_id = ${TENANT}
      left join menu_categories m on m.id = c.category_id and m.tenant_id = ${TENANT}
      left join menu_category_sizes s on s.id = c.size_id and s.tenant_id = ${TENANT}
     where c.tenant_id = ${TENANT} and c.archived_at is null
       and o.kind = ${COMBO} and o.archived_at is null
  `);
  const entries = await tx.execute<OwnerComboEntryRow>(sql`
    select e.component_id, e.item_id, e.size_id, e.role,
           i.name as item_name, i.item_number, (i.archived_at is not null) as item_archived,
           i.category_id as item_category_id,
           s.name as size_name, (s.archived_at is not null) as size_archived, s.category_id as size_category_id
      from offer_combo_component_items e
      join offer_combo_components c on c.id = e.component_id and c.tenant_id = ${TENANT}
      join offers o on o.id = c.offer_id and o.tenant_id = ${TENANT}
      join menu_items i on i.id = e.item_id and i.tenant_id = ${TENANT}
      left join menu_category_sizes s on s.id = e.size_id and s.tenant_id = ${TENANT}
     where e.tenant_id = ${TENANT} and e.archived_at is null and c.archived_at is null
       and o.kind = ${COMBO} and o.archived_at is null
  `);
  const toppings = await tx.execute<OwnerComboToppingRow>(sql`
    select t.component_id, t.name
      from offer_combo_included_toppings t
      join offer_combo_components c on c.id = t.component_id and c.tenant_id = ${TENANT}
      join offers o on o.id = c.offer_id and o.tenant_id = ${TENANT}
     where t.tenant_id = ${TENANT} and t.archived_at is null and c.archived_at is null
       and o.kind = ${COMBO} and o.archived_at is null
  `);
  return {
    combos: combos.rows,
    components: components.rows,
    entries: entries.rows,
    toppings: toppings.rows,
  };
}

// Dieselben bestellbaren Varianten wie in `resolveOrderLines` und beim Tagespreis, „momentan aus“ eingeschlossen; dazu
// die Extras mit Aufpreis je nicht entfernter Variante, wie `resolveLineOptions` sie bestellbar findet, je Name und
// Variante einmal. Auch fuer die Belaege einer noch nicht gespeicherten Auswahl (combo-selection-toppings.ts).
export async function menuRows(tx: Tx) {
  const variants = await tx.execute<{
    variant_id: string;
    item_id: string;
    category_id: string;
    size_id: string | null;
    price_cents: string | number;
  }>(sql`
    select v.id as variant_id, v.item_id, i.category_id, v.size_id, v.price_cents
      from menu_item_variants v
      join menu_items i on i.id = v.item_id and i.tenant_id = ${TENANT}
      left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = ${TENANT}
     where v.tenant_id = ${TENANT} and v.archived_at is null and i.archived_at is null
       and (v.size_id is null or (s.archived_at is null and s.category_id = i.category_id))
  `);
  const extras = await tx.execute<OwnerComboExtra>(sql`
    select distinct p.variant_id, o.name
      from menu_option_variant_prices p
      join menu_options o on o.id = p.option_id and o.item_id = p.item_id and o.tenant_id = ${TENANT}
      join menu_item_variants v on v.id = p.variant_id and v.tenant_id = ${TENANT}
     where p.tenant_id = ${TENANT} and o.archived_at is null and v.archived_at is null
  `);
  const targets: OwnerComboTarget[] = variants.rows.map((v) => ({
    variant_id: v.variant_id,
    item_id: v.item_id,
    category_id: v.category_id,
    size_id: v.size_id,
    price_cents: Number(v.price_cents),
  }));
  return { targets, extras: extras.rows };
}

// `now` wird hereingereicht: Daraus folgt mit Zeitzone und Tagesgrenze des Restaurants der Tag fuer `applies_today`.
export async function readOwnerCombos(
  tx: Tx,
  now: Date,
  options: ReadOwnerCombosOptions = {},
): Promise<OwnerCombosResponse> {
  const day = await ownerOffersDay(tx, now);
  const stored = await comboRows(tx);
  const menu = await menuRows(tx);
  return ownerCombosOf({ ...stored, ...menu }, day, options);
}
