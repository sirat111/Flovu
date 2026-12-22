import { sql, type Tx } from '@fluvo/db';
import { normalizeSearchText, type MenuItemSuggestion } from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Treffer ohne Verfuegbarkeit: die steht auf der Karte, `searchOrderingMenu` fuegt sie hinzu.
type ItemMatch = Omit<MenuItemSuggestion, 'available'>;

// Artikelvorschlaege fuer die Annahme: per Artikelnummer oder Name. Laeuft im
// `withTenant`-Kontext des Aufrufers; RLS liefert nur die eigene Karte.
//
// Gefiltert wird im Code, nicht in SQL: eine Karte hat wenige hundert Artikel, und so gibt es nur
// EINE Normalisierung (`normalizeSearchText`) statt einer zweiten in SQL, die abweichen koennte.
//
// Die Liste SCHLAEGT NUR VOR — das System waehlt nie selbst einen Artikel aus.

// Klein, weil die Liste unter einem Eingabefeld steht; die Obergrenze schuetzt vor einem
// versehentlich riesigen Limit.
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

type ItemRow = { id: string; name: string; item_number: string | null };

type Candidate = ItemMatch & { readonly sortKey: string };

// Wortanfang (E2): „sala" trifft „Pizza Salami", „ala" nicht. Als Wortgrenze zaehlt jedes Zeichen,
// das weder Buchstabe noch Ziffer ist (Leerzeichen, Bindestrich, Klammer).
const WORD_CHAR = /[\p{L}\p{N}]/u;
export function matchesAtWordStart(text: string, query: string): boolean {
  let from = text.indexOf(query);
  while (from !== -1) {
    const before = from === 0 ? undefined : text[from - 1];
    if (before === undefined || !WORD_CHAR.test(before)) return true;
    from = text.indexOf(query, from + 1);
  }
  return false;
}

function compareCandidates(a: Candidate, b: Candidate): number {
  const byKey = a.sortKey.localeCompare(b.sortKey, 'de-DE');
  if (byKey !== 0) return byKey;
  // Gleicher Schluessel: stabil ueber die ID, damit gleiche Eingaben gleiche Listen liefern.
  return a.item_id < b.item_id ? -1 : a.item_id > b.item_id ? 1 : 0;
}

export async function findMenuItemSuggestions(
  tx: Tx,
  query: string,
  limit: number = DEFAULT_LIMIT,
): Promise<readonly ItemMatch[]> {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return [];
  const boundedLimit = Number.isFinite(limit)
    ? Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  const res = await tx.execute<ItemRow>(
    sql`select id, name, item_number from menu_items where tenant_id = ${TENANT} and archived_at is null`,
  );

  // Nummern-Treffer zuerst (Praefix der Nummer), dann Namens-Treffer am Wortanfang. Ein Artikel, der
  // beides trifft, steht nur in der Nummern-Gruppe.
  const byNumber: Candidate[] = [];
  const byName: Candidate[] = [];
  for (const row of res.rows) {
    const suggestion = { item_id: row.id, name: row.name, item_number: row.item_number };
    const normalizedNumber = row.item_number === null ? null : normalizeSearchText(row.item_number);
    if (normalizedNumber !== null && normalizedNumber.startsWith(normalizedQuery)) {
      byNumber.push({ ...suggestion, sortKey: normalizedNumber });
      continue;
    }
    const normalizedName = normalizeSearchText(row.name);
    if (matchesAtWordStart(normalizedName, normalizedQuery)) {
      byName.push({ ...suggestion, sortKey: normalizedName });
    }
  }

  return [...byNumber.sort(compareCandidates), ...byName.sort(compareCandidates)]
    .slice(0, boundedLimit)
    .map(({ item_id, name, item_number }) => ({ item_id, name, item_number }));
}
