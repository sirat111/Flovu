import type { Tx } from '@fluvo/db';
import {
  MAX_ITEM_CANDIDATES,
  normalizeSearchText,
  type CheckMenuItemArgs,
  type MenuItemCheck,
  type OrderingMenuItem,
  type OrderingMenuVariant,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { checkChoices } from './choice-check.js';
import { findMenuItemSuggestions } from './menu-item-suggestions.js';
import type { OrderCheckContext } from './order-check-context.js';
import { quoteOrder } from './order-quote.js';
import { readOrderingMenu } from './ordering-menu.js';
import { readTenantClock } from './tenant-clock.js';

// Artikel pruefen: nur bestellbare Artikel der Karte, die Groesse per Namen zugeordnet (normalisiert, gleich oder
// Praefix, nie geraten), der Preis aus der einen Rechnung (`quoteOrder`) fuer genau diese eine Position. Liest nur.

// Die Obergrenze der Suche, damit nach dem Aussortieren (nicht auf der Karte) noch genug Treffer bleiben.
const MAX_MATCHES = 50;

export async function checkMenuItem(
  tx: Tx,
  args: CheckMenuItemArgs,
  ctx: Pick<OrderCheckContext, 'now'>,
): Promise<MenuItemCheck> {
  const picked = await pickedItem(tx, args);
  if ('result' in picked) return picked.result;
  const { item } = picked;
  const notAvailable = {
    outcome: 'unavailable',
    next_step: 'offer_alternative',
    item_id: item.id,
    item_name: item.name,
  } as const;

  // Die Antwort auf `ask_size` kommt als ID aus deren Liste; sie wird nie ueber den Namen aufgeloest. Eine fremde
  // Groessen- oder Wahl-ID hat Vorrang vor allem anderen, auch vor „aus“, wie in der Angebotspruefung.
  const variant =
    args.variant_id === undefined
      ? pickVariant(item.variants, args.size)
      : (item.variants.find((v) => v.id === args.variant_id) ?? 'not_on_item');
  if (variant === 'not_on_item') return PART_NOT_ON_ITEM;
  const choiceIds = args.choice_ids ?? [];
  const choices = checkChoices(item.choice_groups, choiceIds);
  if (choices.foreign) return PART_NOT_ON_ITEM;
  if (!item.available) return notAvailable;
  if (variant === null) {
    return {
      outcome: 'size_unknown',
      next_step: 'ask_size',
      item_id: item.id,
      item_name: item.name,
      sizes: item.variants.map((v) => ({ variant_id: v.id, name: v.name })),
    };
  }
  // Ohne Wahl der Pflichtgruppen hat die Position keinen Preis; erst nach den offenen Gruppen fragen, dann rechnen.
  const [firstOpen, ...moreOpen] = choices.open;
  if (firstOpen !== undefined) {
    return {
      outcome: 'choice_needed',
      next_step: 'ask_choice',
      item_id: item.id,
      variant_id: variant.id,
      item_name: item.name,
      groups: [firstOpen, ...moreOpen],
    };
  }

  // Ohne Bestellart gilt die Lieferung, der haeufigste Fall am Telefon; ein Tagespreis kann je Bestellart abweichen.
  // Die Wahlen rechnen mit, ihr Aufpreis eingeschlossen.
  const position = [
    { item_id: item.id, variant_id: variant.id, quantity: 1, choice_ids: choiceIds },
  ] as const;
  const orderType = args.order_type ?? 'delivery';
  const draft: OrderQuoteDraft =
    orderType === 'delivery'
      ? { order_type: 'delivery', items: position }
      : { order_type: orderType, items: position };
  const { timezone, business_day_cutoff } = await readTenantClock(tx);
  const quote = await quoteOrder(tx, draft, timezone, ctx.now, business_day_cutoff);
  if (!quote.goods.ok) {
    // Zwischen Karte und Rechnung ausgeschaltet oder entfernt: wie oben.
    if (quote.goods.error === 'item_unavailable') return notAvailable;
    // Der Artikel steht auf der Karte; lehnt die Rechnung ihn trotzdem als unbekannt ab (Fehlpflege oder eine Aenderung
    // dazwischen), passt ein Teil nicht, wie in der Angebotspruefung.
    if (quote.goods.error === 'not_found') return PART_NOT_ON_ITEM;
    // Ein fehlender Preis entsteht nur an einem Extra, eine fehlende Wahl ist oben schon gefragt: Fuer eine Position
    // ohne Extras ist beides eine verletzte Invariante. Der Handler uebergibt dann an eine Person, wie das Angebot bei
    // `price_missing`.
    throw new Error('checkMenuItem: Rechnung lehnt eine Position ohne Extras ab');
  }
  const [line] = quote.goods.lines;
  if (line === undefined) throw new Error('checkMenuItem: Rechnung ohne Zeile');
  return {
    outcome: 'found',
    next_step: 'proceed',
    item_id: item.id,
    variant_id: variant.id,
    item_name: item.name,
    // Eine einzige Groesse ist keine Wahl und wird nicht genannt.
    variant_name: item.variants.length > 1 ? variant.name : null,
    price_cents: line.line_total_cents,
  };
}

const NOT_FOUND = { outcome: 'not_found', next_step: 'offer_alternative' } as const;
const PART_NOT_ON_ITEM = { outcome: 'part_not_on_item', next_step: 'hand_to_human' } as const;

type Picked = { readonly item: OrderingMenuItem } | { readonly result: MenuItemCheck };

// Der Artikel der Anfrage oder schon die Antwort. Per ID nur ein bestellbarer Artikel der eigenen Karte; per Namen die
// Treffer der Suche, nur Artikel, die auf der Karte stehen (wie `searchOrderingMenu`), in der Reihenfolge der Suche.
// Die Karte wird dafuer einmal gelesen, weil die Groessen und Wahlgruppen ohnehin gebraucht werden.
async function pickedItem(tx: Tx, args: CheckMenuItemArgs): Promise<Picked> {
  const menu = await readOrderingMenu(tx);
  const onMenu = new Map(menu.categories.flatMap((c) => c.items.map((i) => [i.id, i] as const)));
  if (args.item_id !== undefined) {
    const item = onMenu.get(args.item_id);
    return item === undefined ? { result: NOT_FOUND } : { item };
  }
  // Das Schema verlangt genau eines von beiden; ohne beides ist das eine verletzte Invariante.
  if (args.query === undefined) throw new Error('checkMenuItem: weder Anfrage noch Artikel-ID');
  const matches = await findMenuItemSuggestions(tx, args.query, MAX_MATCHES);
  const items = matches.flatMap((match) => {
    const item = onMenu.get(match.item_id);
    return item === undefined ? [] : [item];
  });
  const item = pickItem(items, args.query);
  return item === null ? { result: questionFor(items, args.query) } : { item };
}

// Mehrere Treffer: die Rueckfrage mit IDs, oder eine Person, wenn der Name keine Wahl zulaesst.
function questionFor(items: readonly OrderingMenuItem[], query: string): MenuItemCheck {
  if (items.length === 0) return NOT_FOUND;
  // Der genannte Name passt genau auf mehrere Artikel: Jede Rueckfrage fuehrte wieder hierher.
  const wanted = normalizeSearchText(query);
  if (items.filter((i) => normalizeSearchText(i.name) === wanted).length > 1) {
    return { outcome: 'indistinguishable', next_step: 'hand_to_human' };
  }
  const choosable = distinctByName(items);
  // Bleibt nach dem Weglassen gleichnamiger Artikel keine echte Wahl, entscheidet eine Person.
  if (choosable.length < 2) return { outcome: 'indistinguishable', next_step: 'hand_to_human' };
  return {
    outcome: 'ambiguous',
    next_step: 'ask_which_item',
    candidates: choosable
      .slice(0, MAX_ITEM_CANDIDATES)
      .map((candidate) => ({ item_id: candidate.id, name: candidate.name })),
  };
}

// Ein einziger Treffer, oder unter mehreren genau einer, dessen ganzer Name oder ganze Nummer der Anfrage gleicht.
function pickItem(items: readonly OrderingMenuItem[], query: string): OrderingMenuItem | null {
  const [only, second] = items;
  if (only !== undefined && second === undefined) return only;
  const wanted = normalizeSearchText(query);
  const exact = items.filter(
    (item) =>
      normalizeSearchText(item.name) === wanted ||
      (item.item_number !== null && normalizeSearchText(item.item_number) === wanted),
  );
  const [hit, other] = exact;
  return hit !== undefined && other === undefined ? hit : null;
}

// Nur Artikel, deren Name auf der Liste einmalig ist: Wer einen von zwei gleichnamigen nennt, landete wieder bei
// derselben Rueckfrage (dieselbe Regel wie bei gleichnamigen Zonen). Artikelnummern unterscheiden sie nicht, weil
// die Karte sie nicht immer fuehrt und die KI sie nicht vorliest.
function distinctByName(items: readonly OrderingMenuItem[]): readonly OrderingMenuItem[] {
  const count = new Map<string, number>();
  for (const item of items) {
    const key = normalizeSearchText(item.name);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return items.filter((item) => count.get(normalizeSearchText(item.name)) === 1);
}

// Ohne Groesse nur bei einer einzigen; sonst genau eine Groesse gleichen Namens, oder genau eine, deren Name mit der
// Angabe beginnt. Mehrere oder keine: nachfragen, nie raten.
function pickVariant(
  variants: readonly OrderingMenuVariant[],
  size: string | undefined,
): OrderingMenuVariant | null {
  if (size === undefined) {
    const [only, second] = variants;
    return only !== undefined && second === undefined ? only : null;
  }
  const wanted = normalizeSearchText(size);
  if (wanted.length === 0) return null;
  const names = variants.map((v) => ({ v, name: normalizeSearchText(v.name) }));
  const equal = names.filter((n) => n.name === wanted);
  if (equal.length > 0) return equal.length === 1 ? (equal[0]?.v ?? null) : null;
  const prefixed = names.filter((n) => n.name.startsWith(wanted));
  return prefixed.length === 1 ? (prefixed[0]?.v ?? null) : null;
}
