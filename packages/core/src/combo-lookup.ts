import { sql, type Tx } from '@fluvo/db';
import {
  MAX_COMBO_PART_NAMES,
  MAX_ITEM_CANDIDATES,
  normalizeSearchText,
  type ComboOffer,
  type MenuItemCheck,
  type OrderType,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { readComboOffers } from './combo-reads.js';
import { offerUnavailability } from './offer-pricing.js';
import { readDailyPriceOffers } from './offer-reads.js';
import { TENANT } from './sql-helpers.js';
import { readTenantClock } from './tenant-clock.js';

// Eine Kombi der Karte per Namen (ADR 0065, Nachtrag zur Akteur-Art `voice`): Nennt der Gast ein Angebot statt eines
// Gerichts, bekommt die KI dessen Kennung und woraus es besteht, nie einen Preis. Liest nur.

// Woerter vor einem Namen, die darin fehlen duerfen. „Angebot“ und „Kombi“ zeigen auf ein Angebot, ein Artikel nicht:
// „eine Cola“ meint nie ein Angebot, in dessen Namen Cola nur vorkommt.
const OFFER_WORDS: ReadonlySet<string> = new Set(['angebot', 'kombi']);
const ARTICLES: ReadonlySet<string> = new Set(
  'das die der den dem ein eine einen einmal'.split(' '),
);

export interface ComboNameMatches {
  // Kombis, deren ganzer Name der Anfrage gleicht.
  readonly exact: readonly ComboOffer[];
  // Kombis, in deren Namen jedes Wort der Anfrage ein Wort beginnt; die gleichen eingeschlossen.
  readonly close: readonly ComboOffer[];
  // Der Name ohne Artikel, unter dem auch ein Gericht gemeint sein kann; fehlt, wenn der Gast „Angebot“ oder „Kombi“
  // sagt.
  readonly dishName?: string;
}

export async function findCombosByName(tx: Tx, query: string): Promise<ComboNameMatches> {
  const offers = await readComboOffers(tx);
  const wanted = normalizeSearchText(query);
  const words = wordsOf(wanted);
  const named = words.filter((word) => !OFFER_WORDS.has(word) && !ARTICLES.has(word));
  const meansOffer = words.some((word) => OFFER_WORDS.has(word));
  const byPart = meansOffer || named.length === words.length;
  const tokens = named.length > 0 ? named : words;
  if (tokens.length === 0) return { exact: [], close: [] };
  const isExact = (offer: ComboOffer): boolean => {
    const name = normalizeSearchText(offer.name);
    return name === wanted || name === tokens.join(' ');
  };
  return {
    exact: offers.filter(isExact),
    close: offers.filter((offer) => {
      const nameWords = wordsOf(normalizeSearchText(offer.name));
      return (
        isExact(offer) ||
        (byPart && tokens.every((t) => nameWords.some((word) => word.startsWith(t))))
      );
    }),
    ...(meansOffer ? {} : { dishName: tokens.join(' ') }),
  };
}

const wordsOf = (text: string): readonly string[] =>
  text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 0);

// Die Antwort zu den Kombis, auf die der Name passt (mindestens eine). Ohne Bestellart zaehlt nur, ob die Kombi heute
// gilt; ob sie zur Bestellart passt, prueft dann das Angebot.
export async function comboCheckOf(
  tx: Tx,
  combos: readonly ComboOffer[],
  orderType: OrderType | undefined,
  now: Date,
): Promise<MenuItemCheck> {
  const { timezone, business_day_cutoff } = await readTenantClock(tx);
  const business_date = businessDateFor(now, timezone, business_day_cutoff);
  const { is_holiday } = await readDailyPriceOffers(tx, business_date);
  const valid = combos.filter((offer) =>
    (orderType === undefined ? offer.order_types : [orderType]).some(
      (order_type) =>
        offerUnavailability(offer, { on: { business_date, order_type }, is_holiday }) === null,
    ),
  );
  const [only, second] = valid;
  if (only === undefined) {
    const [first] = combos;
    if (first === undefined) throw new Error('comboCheckOf: keine Kombi');
    return { outcome: 'combo_unavailable', next_step: 'offer_alternative', name: first.name };
  }
  if (second !== undefined) {
    const names = uniqueNames(valid);
    // Gleichnamige Kombis: Jede Rueckfrage fuehrte wieder hierher.
    if (names.length < 2) return { outcome: 'indistinguishable', next_step: 'hand_to_human' };
    return {
      outcome: 'combo_ambiguous',
      next_step: 'ask_which_item',
      names: names.slice(0, MAX_ITEM_CANDIDATES),
    };
  }
  const parts = await partNamesOf(tx, only.id);
  // Ein Bestandteil, dessen Gerichte, Kategorie oder Groesse es nicht mehr gibt: Die Kombi laesst sich nicht erfuellen.
  if (parts.some((part) => part.choices.length === 0)) {
    return { outcome: 'combo_unavailable', next_step: 'offer_alternative', name: only.name };
  }
  return {
    outcome: 'combo_found',
    next_step: 'proceed',
    offer_id: only.id,
    name: only.name,
    parts,
  };
}

// Nur Namen, die unter den Treffern einmalig sind.
function uniqueNames(combos: readonly ComboOffer[]): readonly string[] {
  const keys = combos.map((combo) => normalizeSearchText(combo.name));
  return combos.flatMap((combo, index) =>
    keys.filter((key) => key === keys[index]).length === 1 ? [combo.name] : [],
  );
}

interface PartRow extends Record<string, unknown> {
  readonly quantity: number;
  readonly included_topping_count: number;
  readonly by_category: boolean;
  readonly by_size: boolean;
  readonly category_name: string | null;
  readonly size_name: string | null;
  readonly choices: readonly string[];
  readonly exceptions: readonly string[];
}

// „Pizza 28 cm“; leer, wenn es die Kategorie oder ihre Groesse nicht mehr gibt.
function categoryChoiceOf(row: PartRow): readonly string[] {
  if (row.category_name === null || (row.by_size && row.size_name === null)) return [];
  return [row.size_name === null ? row.category_name : `${row.category_name} ${row.size_name}`];
}

type ComboFound = Extract<MenuItemCheck, { readonly outcome: 'combo_found' }>;

// Tenant-Filter an jeder Tabelle, als zweite Sicherung neben RLS (Regel 6). Die Bestandteile in der Reihenfolge der
// Kombi, die Gerichte nach Namen.
async function partNamesOf(tx: Tx, offerId: string): Promise<ComboFound['parts']> {
  const entries = (role: 'include' | 'exclude') => sql`
    coalesce((select json_agg(i.name || case when s.name is null then '' else ' ' || s.name end
                              order by i.name collate "C", s.name collate "C", e.id)
                from offer_combo_component_items e
                join menu_items i on i.id = e.item_id and i.tenant_id = ${TENANT}
                left join menu_category_sizes s on s.id = e.size_id and s.tenant_id = ${TENANT}
                                                and s.archived_at is null
               where (e.size_id is null or s.id is not null) and e.tenant_id = ${TENANT} and e.component_id = c.id and e.role = ${role}
                 and e.archived_at is null and i.archived_at is null), '[]'::json)`;
  const res = await tx.execute<PartRow>(sql`
    select c.quantity, c.included_topping_count, m.name as category_name, cs.name as size_name,
           c.category_id is not null as by_category, c.size_id is not null as by_size,
           ${entries('include')} as choices, ${entries('exclude')} as exceptions
      from offer_combo_components c
      left join menu_categories m on m.id = c.category_id and m.tenant_id = ${TENANT} and m.archived_at is null
      left join menu_category_sizes cs on cs.id = c.size_id and cs.tenant_id = ${TENANT}
                                        and cs.archived_at is null
     where c.tenant_id = ${TENANT} and c.offer_id = ${offerId} and c.archived_at is null
     order by c.sort_order
  `);
  return res.rows.map((row) => {
    const choices = row.by_category ? categoryChoiceOf(row) : row.choices;
    const exceptions = row.by_category ? row.exceptions : [];
    return {
      quantity: row.quantity,
      included_topping_count: row.included_topping_count,
      choices: choices.slice(0, MAX_COMBO_PART_NAMES),
      exceptions: exceptions.slice(0, MAX_COMBO_PART_NAMES),
      more: choices.length > MAX_COMBO_PART_NAMES || exceptions.length > MAX_COMBO_PART_NAMES,
    };
  });
}
