import {
  PhoneSuffixSchema,
  normalizeSearchText,
  type DayOrderListItem,
  type DayOrdersResponse,
} from '@fluvo/schemas';
import { listAddressLine } from '../orders/format';

// Suchregeln der Seite „Heute“, rein und ohne Server. Nummer, Name und die Adresszeile (Straße,
// Hausnummer, Ortsteil, so wie die Zeile sie zeigt) werden in der App über die Tagesliste durchsucht —
// jedes Feld für sich, mit derselben Normalisierung wie überall. PLZ, Etage und Notiz stehen nicht in
// der Listenzeile und werden nicht durchsucht. Das Ende der Rufnummer sucht nur der Server (die
// Rufnummer erreicht die App gar nicht); `phoneSuffixOf` liefert dafür die Ziffernfolge.

// `needle` ist schon normalisiert und nicht leer.
function matchesNeedle(order: DayOrderListItem, needle: string): boolean {
  const fields = [
    order.order_number,
    order.contact_name,
    order.delivery_address === null ? null : listAddressLine(order.delivery_address),
  ];
  return fields.some((field) => field !== null && normalizeSearchText(field).includes(needle));
}

export function matchesLocalSearch(order: DayOrderListItem, query: string): boolean {
  const needle = normalizeSearchText(query);
  return needle === '' || matchesNeedle(order, needle);
}

export interface DaySearchHits {
  // Die Bestellungen der Liste, die der Begriff trifft, in der Reihenfolge des Servers.
  readonly orders: readonly DayOrderListItem[];
  // Wie viele Treffer unvollständig gespeichert sind (über ihre Nummer oder eine ID des Servers): Sie haben keine
  // Zeile, und die Annahme nennt nur ihre Anzahl.
  readonly incomplete: number;
  // Treffer des Servers, die weder in der Liste noch unter den unvollständig gespeicherten stehen: neuer als
  // die geladene Liste (oder schon aus ihr verschwunden).
  readonly unknownServerHits: number;
}

// Treffer = lokale Treffer ∪ Treffer des Servers, beide nur innerhalb der geladenen Tagesseite: eine ID
// des Servers, die nicht in Liste oder `incomplete` steht, zeigt keine Zeile, wird aber gezählt. Ohne
// Begriff ist alles getroffen.
export function searchDay(
  list: DayOrdersResponse,
  query: string,
  serverIds: ReadonlySet<string> | null,
  // Die Antwort des Servers gehört zum aktuellen Listenstand. Sonst fehlt eine ihrer IDs vielleicht nur,
  // weil die neue Liste anders gekürzt ist — dann wird nichts als „neuer als die Liste“ gezählt.
  serverIdsFresh = true,
): DaySearchHits {
  const needle = normalizeSearchText(query);
  if (needle === '') return { orders: list.orders, incomplete: 0, unknownServerHits: 0 };
  const byServer = (id: string) => serverIds?.has(id) === true;
  const known = new Set([...list.orders, ...list.incomplete].map((item) => item.id));
  let unknownServerHits = 0;
  if (serverIdsFresh) {
    for (const id of serverIds ?? []) if (!known.has(id)) unknownServerHits += 1;
  }
  return {
    orders: list.orders.filter((order) => matchesNeedle(order, needle) || byServer(order.id)),
    // Unvollständige Bestellungen tragen nur ihre Nummer; nur die wird durchsucht.
    incomplete: list.incomplete.filter(
      (item) => normalizeSearchText(item.order_number).includes(needle) || byServer(item.id),
    ).length,
    unknownServerHits,
  };
}

// Was in einer getippten Rufnummer außer Ziffern stehen darf.
const PHONE_LIKE = /^[\d\s+\-/().]*$/;
// Ab so vielen Ziffern ist es eher eine ganze Rufnummer als ein Ende: dann gilt eine führende
// Verkehrsausscheidungsziffer („0“ national, „00“ international) als Vorwahl-Präfix, das im
// gespeicherten Format (+49 …) nicht vorkommt. Kurze Enden wie „074“ bleiben, wie sie sind.
const FULL_NUMBER_DIGITS = 7;
// Der Server nimmt höchstens 15 Ziffern; das Ende der Rufnummer steckt in den letzten.
const MAX_SUFFIX_DIGITS = 15;

export function phoneSuffixOf(query: string): string | null {
  if (!PHONE_LIKE.test(query)) return null;
  // „+49 (0)30 …“: die eingeklammerte 0 wählt man im Inland, sie gehört nicht zur Nummer.
  let digits = query.replace(/\(0\)/g, '').replace(/\D/g, '');
  if (digits.length >= FULL_NUMBER_DIGITS) digits = digits.replace(/^00?/, '');
  digits = digits.slice(-MAX_SUFFIX_DIGITS);
  // Die Ziffern-Regel steht im Schema des Servers, nicht noch einmal hier.
  return PhoneSuffixSchema.safeParse(digits).success ? digits : null;
}
