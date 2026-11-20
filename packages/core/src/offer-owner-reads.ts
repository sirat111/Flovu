import { sql, type Tx } from '@fluvo/db';
import {
  DailyPriceOfferSchema,
  fieldIssuesOf,
  latestOfferHolidayDate,
  MAX_OFFER_HOLIDAY_YEARS_AHEAD,
  OwnerOfferHolidaySchema,
  OwnerOfferSchema,
  type BusinessDate,
  type DailyPriceOffer,
  type FieldIssue,
  type OfferKind,
  type OwnerOffer,
  type OwnerOfferHoliday,
  type OwnerOfferIssue,
  type OwnerOfferProblem,
  type OwnerOffersResponse,
} from '@fluvo/schemas';
import { offerEffectFor, validOnDay, type OfferDate, type OfferTarget } from './offer-pricing.js';
import { dayContextOf } from './order-list-rows.js';
import { TENANT } from './sql-helpers.js';

// Leseweg der Inhaber-Seite „Angebote“ (ADR 0065 Punkt 2): alle nicht entfernten Tagespreis-Angebote, auch
// ausgeschaltete, mit Kategorie, Groesse und Eintraegen, wie sie heute auf der Karte stehen. Die Hinweise kommen aus
// derselben Regel wie die Rechnung: Geprueft wird mit dem Schema von `dailyPriceOffersOf`, gewirkt mit `offerEffectFor` gegen
// dieselben bestellbaren Varianten wie in `resolveOrderLines`. Was nicht mehr stimmt, steht unter `incomplete`, nur mit
// ID und Art; das Angebot bleibt mit dem, was sich lesen laesst, in der Liste, damit der Inhaber es repariert oder
// entfernt. Dazu die kommenden Feiertage (ADR 0065, Variante B). Vier Abfragen (eine fuer Geschaeftstag und Feiertage),
// egal wie viele Angebote; jede Tabelle zusaetzlich zu RLS am Tenant (Regel 6).

export interface ReadOwnerOffersOptions {
  // Fuers Log des Aufrufers: je Angebot, das die Pruefung der Rechnung oder die Lese-Form nicht besteht, einmal die
  // Feldpfade und Codes beider Pruefungen, nie die Werte.
  readonly onInvalid?: (offerId: string, issues: readonly FieldIssue[]) => void;
}

// Ein Angebot mit seiner Kategorie und Groesse; die `*_archived`-Spalten sind leer, wenn es nichts davon nennt.
export type OwnerOfferRow = {
  id: string;
  kind: string;
  name: unknown;
  price_cents: unknown;
  weekdays: unknown;
  holidays: unknown;
  order_types: unknown;
  active: unknown;
  category_id: string | null;
  size_id: string | null;
  category_name: unknown;
  category_archived: boolean | null;
  size_name: unknown;
  size_archived: boolean | null;
};

// Ein aktiver Eintrag mit seinem Gericht und, falls genannt, seiner Groesse und deren Kategorie.
export type OwnerOfferEntryRow = {
  offer_id: string;
  item_id: string;
  size_id: string | null;
  role: string;
  item_name: unknown;
  item_number: unknown;
  item_archived: boolean;
  item_category_id: string;
  size_name: unknown;
  size_archived: boolean | null;
  size_category_id: string | null;
};

// Eine bestellbare Variante, wie die Rechnung sie sieht, dazu Name und Nummer ihres Gerichts: Damit nennt die Antwort
// die Gerichte, fuer die ein Angebot nicht wirkt, ohne eine weitere Abfrage.
export type OwnerOfferTarget = OfferTarget & {
  readonly item_name: unknown;
  readonly item_number: unknown;
};

type DishOfTarget = { readonly id: string; readonly name: unknown; readonly item_number: unknown };

const DAILY_PRICE: OfferKind = 'daily_price';

// Reihenfolge der Meldungen je Angebot, wie im Schema.
const PROBLEM_ORDER: readonly OwnerOfferProblem[] = [
  'invalid_offer',
  'category_archived',
  'size_archived',
  'item_archived',
  'size_not_in_item_category',
  'no_effective_item',
  'never_cheaper',
  'no_upcoming_holiday',
];

// Per UTF-16-Code-Unit wie `compareOffers`: unabhaengig von der Sortierung der Datenbank und des Rechners.
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

// Fest und unabhaengig von der Sortierung der Datenbank, damit dieselben Daten dieselbe Antwort geben: Gerichte mit
// Nummer zuerst, nach Nummer, dann nach Name, zuletzt nach ID (Nummer und Name sind nicht eindeutig). Verglichen wird
// als Text nach Code-Einheiten, also „10“ vor „2“ — fuer eine feste Reihenfolge, nicht fuer die Anzeige; die ordnet
// die App selbst.
function compareDishes(a: DishOfTarget, b: DishOfTarget): number {
  const numberA = typeof a.item_number === 'string' ? a.item_number : null;
  const numberB = typeof b.item_number === 'string' ? b.item_number : null;
  return (
    (numberA === null ? 1 : 0) - (numberB === null ? 1 : 0) ||
    byCodeUnit(numberA ?? '', numberB ?? '') ||
    byCodeUnit(textOf(a.name), textOf(b.name)) ||
    byCodeUnit(a.id, b.id)
  );
}

// Ein Eintrag ohne Bezug zu seinem Angebot: dieselbe Form hat ein Eintrag eines Kombi-Bestandteils.
type EntryRef = Omit<OwnerOfferEntryRow, 'offer_id'>;

// Was ein Angebot oder ein Kombi-Bestandteil an Kategorie und Groesse nennt.
type SelectionRef = Pick<
  OwnerOfferRow,
  'category_id' | 'size_id' | 'category_name' | 'category_archived' | 'size_name' | 'size_archived'
>;

export function compareEntries(a: EntryRef, b: EntryRef): number {
  return (
    byCodeUnit(textOf(a.item_name), textOf(b.item_name)) ||
    byCodeUnit(a.item_id, b.item_id) ||
    (a.size_id === null ? (b.size_id === null ? 0 : -1) : b.size_id === null ? 1 : 0) ||
    byCodeUnit(a.size_id ?? '', b.size_id ?? '')
  );
}

type RuleCheck =
  | { readonly ok: true; readonly rule: DailyPriceOffer }
  | { readonly ok: false; readonly issues: readonly FieldIssue[] };

// Die Rechnung liest das Angebot so (`readDailyPriceOffers` ueber `dailyPriceOffersOf`); hier dasselbe Schema, auch
// fuer ausgeschaltete, damit beim Scheitern die Feldpfade fuers Log bleiben.
function ruleOf(row: OwnerOfferRow, entries: readonly OwnerOfferEntryRow[]): RuleCheck {
  const checked = DailyPriceOfferSchema.safeParse({
    id: row.id,
    kind: row.kind,
    name: row.name,
    price_cents: row.price_cents,
    weekdays: row.weekdays,
    holidays: row.holidays,
    order_types: row.order_types,
    active: row.active,
    category_id: row.category_id,
    size_id: row.size_id,
    archived_at: null,
    items: entries.map((e) => ({
      item_id: e.item_id,
      size_id: e.size_id,
      role: e.role,
      archived_at: null,
    })),
  });
  return checked.success
    ? { ok: true, rule: checked.data }
    : { ok: false, issues: fieldIssuesOf(checked.error) };
}

type Coverage = {
  readonly matched: ReadonlySet<string>;
  readonly notCheaper: ReadonlySet<string>;
  readonly anyCheaper: boolean;
};

const NO_COVERAGE: Coverage = { matched: new Set(), notCheaper: new Set(), anyCheaper: false };

// Was das Angebot heute trifft: die ausgewaehlten Gerichte, die, bei denen es in einer Groesse nicht guenstiger ist, und
// ob es fuer irgendeine Variante wirkt.
function coverageOf(rule: DailyPriceOffer, targets: readonly OwnerOfferTarget[]): Coverage {
  const matched = new Set<string>();
  const notCheaper = new Set<string>();
  let anyCheaper = false;
  for (const target of targets) {
    const effect = offerEffectFor(rule, target);
    if (effect === 'not_selected') continue;
    matched.add(target.item_id);
    if (effect === 'not_cheaper') notCheaper.add(target.item_id);
    else anyCheaper = true;
  }
  return { matched, notCheaper, anyCheaper };
}

// Auch fuer Kombi-Bestandteile (combo-owner-reads.ts): dieselben Verweise, dieselben Arten.
export function referenceProblems(
  row: SelectionRef,
  entries: readonly EntryRef[],
): Extract<
  OwnerOfferProblem,
  'category_archived' | 'size_archived' | 'item_archived' | 'size_not_in_item_category'
>[] {
  const problems: ReturnType<typeof referenceProblems> = [];
  if (row.category_id !== null && row.category_archived === true) {
    problems.push('category_archived');
  }
  if (
    (row.size_id !== null && row.size_archived === true) ||
    entries.some((e) => e.size_id !== null && e.size_archived === true)
  ) {
    problems.push('size_archived');
  }
  // Nur aufgenommene Gerichte: Eine Ausnahme fuer ein entferntes Gericht schadet nicht und gilt wieder, wenn es
  // zurueckkommt.
  const included = entries.filter((e) => e.role === 'include');
  if (included.some((e) => e.item_archived)) problems.push('item_archived');
  if (included.some((e) => e.size_id !== null && e.size_category_id !== e.item_category_id)) {
    problems.push('size_not_in_item_category');
  }
  return problems;
}

export function selectionOf(row: SelectionRef): unknown {
  if (row.category_id === null) return { mode: 'items' };
  return {
    mode: 'category',
    category: { id: row.category_id, name: row.category_name, archived: row.category_archived },
    size:
      row.size_id === null
        ? null
        : { id: row.size_id, name: row.size_name, archived: row.size_archived },
  };
}

export function entryOf(e: EntryRef): unknown {
  return {
    item: {
      id: e.item_id,
      name: e.item_name,
      item_number: e.item_number,
      archived: e.item_archived,
    },
    size:
      e.size_id === null ? null : { id: e.size_id, name: e.size_name, archived: e.size_archived },
    role: e.role,
  };
}

// Was die Wirkung ueber das Angebot sagt. Nennt schon eine Art aus den Verweisen (entfernte Kategorie, Groesse oder
// entferntes Gericht, umgehaengtes Gericht) den Grund, warum es nichts trifft, bleibt es bei dieser genaueren Art.
function effectProblem(
  valid: boolean,
  matchedCount: number,
  anyCheaper: boolean,
  problems: ReadonlySet<OwnerOfferProblem>,
): OwnerOfferProblem | undefined {
  if (!valid) return 'invalid_offer';
  if (matchedCount === 0) {
    return problems.size > 0 ? undefined : 'no_effective_item';
  }
  return anyCheaper ? undefined : 'never_cheaper';
}

// Gilt heute nur nach dem Tag, wie `dailyPriceFor` ihn prueft (`validOnDay`); ein Angebot, das die Rechnung nicht lesen
// kann, gilt an keinem Tag.
function appliesOn(check: RuleCheck, today: OfferDate): boolean {
  return check.ok && validOnDay(check.rule, today);
}

// Ein Angebot nur fuer Feiertage gilt an keinem Tag mehr, wenn ab heute keiner eingetragen ist. Auch fuer Kombis.
export function waitsForHoliday(
  rule: Pick<DailyPriceOffer, 'weekdays' | 'holidays'>,
  upcoming: readonly OwnerOfferHoliday[],
): boolean {
  return rule.weekdays.length === 0 && rule.holidays && upcoming.length === 0;
}

// Der laufende Geschaeftstag des Restaurants (ADR 0065 Punkt 5) und die Feiertage ab ihm, nach Datum.
export type OwnerOffersDay = {
  readonly business_date: BusinessDate;
  readonly upcoming_holidays: readonly OwnerOfferHoliday[];
};

// Beide Pruefungen koennen denselben Feldpfad nennen (etwa einen fehlenden Namen); ins Log kommt er einmal.
function addNew(issues: FieldIssue[], more: readonly FieldIssue[]): void {
  for (const issue of more) {
    if (!issues.some((seen) => seen.path === issue.path && seen.code === issue.code)) {
      issues.push(issue);
    }
  }
}

// Der Geschaeftstag mit seinem Feiertags-Eintrag, wie `validOnDay` ihn prueft.
export function todayOf(day: OwnerOffersDay): OfferDate {
  return {
    business_date: day.business_date,
    is_holiday: day.upcoming_holidays.some((h) => h.holiday_date === day.business_date),
  };
}

export function ownerOffersOf(
  offers: readonly OwnerOfferRow[],
  entries: readonly OwnerOfferEntryRow[],
  targets: readonly OwnerOfferTarget[],
  day: OwnerOffersDay,
  options: ReadOwnerOffersOptions = {},
): OwnerOffersResponse {
  const today = todayOf(day);
  const dishes = new Map<string, DishOfTarget>();
  for (const target of targets) {
    dishes.set(target.item_id, {
      id: target.item_id,
      name: target.item_name,
      item_number: target.item_number,
    });
  }
  const entriesOf = new Map<string, OwnerOfferEntryRow[]>();
  for (const entry of entries) {
    const list = entriesOf.get(entry.offer_id) ?? [];
    list.push(entry);
    entriesOf.set(entry.offer_id, list);
  }
  const sorted = [...offers].sort(
    (a, b) => byCodeUnit(textOf(a.name), textOf(b.name)) || byCodeUnit(a.id, b.id),
  );

  const listed: OwnerOffer[] = [];
  const incomplete: OwnerOfferIssue[] = [];
  for (const row of sorted) {
    const own = (entriesOf.get(row.id) ?? []).sort(compareEntries);
    const problems = new Set<OwnerOfferProblem>(referenceProblems(row, own));
    const check = ruleOf(row, own);
    // Ein Angebot, das die Pruefung nicht besteht, wirkt nicht; es trifft deshalb auch nichts.
    const { matched, notCheaper, anyCheaper } = check.ok
      ? coverageOf(check.rule, targets)
      : NO_COVERAGE;
    const issues: FieldIssue[] = check.ok ? [] : [...check.issues];
    const effect = effectProblem(check.ok, matched.size, anyCheaper, problems);
    if (effect !== undefined) problems.add(effect);
    if (check.ok && waitsForHoliday(check.rule, day.upcoming_holidays)) {
      problems.add('no_upcoming_holiday');
    }

    const checked = OwnerOfferSchema.safeParse({
      id: row.id,
      name: row.name,
      price_cents: row.price_cents,
      weekdays: row.weekdays,
      holidays: row.holidays,
      order_types: row.order_types,
      active: row.active,
      selection: selectionOf(row),
      entries: own.map(entryOf),
      matched_item_count: matched.size,
      not_cheaper_items: [...notCheaper]
        .flatMap((id) => {
          const dish = dishes.get(id);
          return dish === undefined ? [] : [dish];
        })
        .sort(compareDishes),
      applies_today: appliesOn(check, today),
    });
    if (checked.success) {
      listed.push(checked.data);
    } else {
      problems.add('invalid_offer');
      addNew(issues, fieldIssuesOf(checked.error));
    }
    if (issues.length > 0) options.onInvalid?.(row.id, issues);
    for (const problem of PROBLEM_ORDER) {
      if (problems.has(problem)) incomplete.push({ offer_id: row.id, problem });
    }
  }
  return { offers: listed, upcoming_holidays: day.upcoming_holidays, incomplete };
}

// Vor dem UTC-Datum von `now` liegt der Geschaeftstag eines Restaurants hoechstens zwei Tage: einer durch die Zeitzone
// (westlich von UTC), einer durch die Tagesgrenze nach Mitternacht. Die Abfrage grenzt damit grob ein, genau filtert
// danach der Geschaeftstag; so bleibt die Liste klein, auch wenn sich ueber die Jahre Feiertage sammeln. Nach vorn liest
// sie hoechstens so weit, wie das Eintragen reicht (`MAX_OFFER_HOLIDAY_YEARS_AHEAD`), auch wenn ein Eintrag auf anderem
// Weg weiter vorn steht: Die Antwort waechst nie unbegrenzt.
const HOLIDAY_LOOKBACK_DAYS = 2;

type TenantDay = { timezone: string; business_day_cutoff: string; holidays: unknown };

// Geschaeftstag und kommende Feiertage in einer Abfrage. Die Feiertage kommen als JSON und werden mit dem Schema der
// Antwort geprueft; eine Zeile, die es nicht besteht, ist ein Fehler der Datenbank, kein Pflegefehler.
// Auch fuer die Kombis der Inhaber-Seite (combo-owner-reads.ts).
export async function ownerOffersDay(tx: Tx, now: Date): Promise<OwnerOffersDay> {
  const res = await tx.execute<TenantDay>(sql`
    select t.timezone, t.business_day_cutoff,
           coalesce(
             (select json_agg(json_build_object(
                       'id', h.id, 'holiday_date', h.holiday_date::text, 'label', h.label)
                       order by h.holiday_date, h.id)
                from offer_holidays h
               where h.tenant_id = ${TENANT} and h.archived_at is null
                 and h.holiday_date >= (${now}::timestamptz at time zone 'UTC')::date - ${HOLIDAY_LOOKBACK_DAYS}::int
                 and h.holiday_date <= (${now}::timestamptz at time zone 'UTC')::date
                                       + make_interval(years => ${MAX_OFFER_HOLIDAY_YEARS_AHEAD}::int)),
             '[]'::json
           ) as holidays
      from tenants t
     where t.id = ${TENANT}
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('readOwnerOffers: Tenant nicht lesbar');
  const { businessDate } = dayContextOf(now, row.timezone, row.business_day_cutoff);
  const holidays = OwnerOfferHolidaySchema.array().parse(row.holidays);
  return {
    business_date: businessDate,
    upcoming_holidays: holidays.filter(
      (h) =>
        h.holiday_date >= businessDate && h.holiday_date <= latestOfferHolidayDate(businessDate),
    ),
  };
}

// `now` wird hereingereicht: Daraus folgt mit Zeitzone und Tagesgrenze des Restaurants der Tag fuer `applies_today`.
export async function readOwnerOffers(
  tx: Tx,
  now: Date,
  options: ReadOwnerOffersOptions = {},
): Promise<OwnerOffersResponse> {
  const day = await ownerOffersDay(tx, now);
  const offers = await tx.execute<OwnerOfferRow>(sql`
    select o.id, o.kind, o.name, o.price_cents, o.weekdays, o.holidays, o.order_types, o.active, o.category_id,
           o.size_id,
           c.name as category_name, (c.archived_at is not null) as category_archived,
           s.name as size_name, (s.archived_at is not null) as size_archived
      from offers o
      left join menu_categories c on c.id = o.category_id and c.tenant_id = ${TENANT}
      left join menu_category_sizes s on s.id = o.size_id and s.tenant_id = ${TENANT}
     where o.tenant_id = ${TENANT} and o.kind = ${DAILY_PRICE} and o.archived_at is null
  `);
  const entries = await tx.execute<OwnerOfferEntryRow>(sql`
    select e.offer_id, e.item_id, e.size_id, e.role,
           i.name as item_name, i.item_number, (i.archived_at is not null) as item_archived,
           i.category_id as item_category_id,
           s.name as size_name, (s.archived_at is not null) as size_archived, s.category_id as size_category_id
      from offer_items e
      join offers o on o.id = e.offer_id and o.tenant_id = ${TENANT}
      join menu_items i on i.id = e.item_id and i.tenant_id = ${TENANT}
      left join menu_category_sizes s on s.id = e.size_id and s.tenant_id = ${TENANT}
     where e.tenant_id = ${TENANT} and e.archived_at is null
       and o.kind = ${DAILY_PRICE} and o.archived_at is null
  `);
  // Dieselben bestellbaren Varianten wie in `resolveOrderLines`: nicht entfernter Preis eines Gerichts auf der Karte,
  // ohne Groesse oder mit einer nicht entfernten Groesse seiner Kategorie. „Momentan aus“ zaehlt mit: Das Gericht steht
  // auf der Karte und bekommt das Angebot, sobald es wieder bestellbar ist.
  const variants = await tx.execute<{
    item_id: string;
    category_id: string;
    size_id: string | null;
    price_cents: string | number;
    item_name: unknown;
    item_number: unknown;
  }>(sql`
    select v.item_id, i.category_id, v.size_id, v.price_cents,
           i.name as item_name, i.item_number
      from menu_item_variants v
      join menu_items i on i.id = v.item_id and i.tenant_id = ${TENANT}
      left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = ${TENANT}
     where v.tenant_id = ${TENANT} and v.archived_at is null and i.archived_at is null
       and (v.size_id is null or (s.archived_at is null and s.category_id = i.category_id))
  `);
  const targets: OwnerOfferTarget[] = variants.rows.map((v) => ({
    item_id: v.item_id,
    category_id: v.category_id,
    size_id: v.size_id,
    price_cents: Number(v.price_cents),
    item_name: v.item_name,
    item_number: v.item_number,
  }));
  return ownerOffersOf(offers.rows, entries.rows, targets, day, options);
}
