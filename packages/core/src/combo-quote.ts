import type { Tx } from '@fluvo/db';
import {
  MAX_QUOTES_PER_CONVERSATION,
  SavedQuoteDraftSchema,
  type Actor,
  type ComboAnswer,
  type ComboChoice,
  type ComboOffer,
  type ComboSuggestion,
  type SavedQuoteDraft,
  type SaveOrderQuoteResult,
} from '@fluvo/schemas';
import { assignWishedCombos, bindCombos } from './combo-assign.js';
import { mayChooseCombos } from './combo-choice.js';
import { suggestCombos, type ComboDay, type ComboPosition } from './combo-match.js';
import { allocateByListPrice } from './combo-pricing.js';
import { readComboOffers } from './combo-reads.js';
import type { Clock, IdSource } from './deps.js';
import { offerUnavailability } from './offer-pricing.js';
import { quoteOrderGoods } from './order-quote.js';
import { orderBusinessDateOf, requestedScheduleOf } from './order-time.js';
import { readQuoteMemory, saveOrderQuote, supersedeConversationQuotes } from './saved-quotes.js';
import { readTenantClock } from './tenant-clock.js';

// Angebot im Gespraech mit Kombis (ADR 0065, Nachtrag zur Akteur-Art `voice`; ADR 0070): Das Gespraech nennt nur die
// gewuenschten Kombis und die Antwort auf einen Hinweis. Der Server ordnet die Positionen zu und legt das Angebot ueber
// `saveOrderQuote` ab; der prueft und rechnet die Wahl wie jede andere.
//
// Hinweis: Wuerde eine Kombi dieselben Gerichte guenstiger machen (dieselbe Regel wie der Vorschlag der Annahme), sagt
// der Server das hoechstens einmal je Gespraech, statt eines Angebots. Gemerkt ist er an den Angeboten des Gespraechs:
// Abgelegt wird das Angebot mit der Kombi und sofort ungueltig gemacht. Bestellen laesst sich daraus nie; es haelt fest,
// dass es einen Hinweis gab und welche Kombi er meinte. So nennt kein Gespraech dafuer eine Kennung.

// Was das Gespraech schickt: ein Entwurf ohne `combos`, denn die Stellen bestimmt der Server.
export type ConversationDraft = SavedQuoteDraft & { readonly combos?: never };

export interface SaveConversationQuoteInput {
  readonly conversation_ref: string;
  readonly actor: Actor;
  readonly draft: ConversationDraft;
  // Ein Eintrag je gewuenschter Kombi; dieselbe mehrmals heisst mehrmals.
  readonly wished_offer_ids: readonly string[];
  // Die Antwort auf den Hinweis dieses Gespraechs; ist sie da, gibt es keinen weiteren.
  readonly combo_answer?: ComboAnswer;
}

export type ConversationQuote =
  // Was `saveOrderQuote` ergab, mit dem Entwurf, den es bekam: Eine Ablehnung laesst sich so mit derselben Wahl erklaeren.
  | {
      readonly kind: 'quote';
      readonly result: SaveOrderQuoteResult;
      readonly draft: SavedQuoteDraft;
    }
  | {
      readonly kind: 'combo_hint';
      readonly hint: Pick<ComboSuggestion, 'name' | 'saving_cents'>;
    }
  // Eine gewuenschte Kombi gibt es nicht oder sie gilt heute oder fuer diese Bestellart nicht.
  | { readonly kind: 'combo_refused'; readonly error: 'unavailable'; readonly combo_index: number }
  // Fuer die gewuenschten Kombis fehlt ein Gericht, oder sie haben zusammen zu viele Stuecke bzw. Positionen.
  | { readonly kind: 'combo_refused'; readonly error: 'incomplete' | 'over_limit' };

type Refused = Extract<ConversationQuote, { readonly kind: 'combo_refused' }>;

export async function saveConversationQuote(
  tx: Tx,
  input: SaveConversationQuoteInput,
  deps: Clock & IdSource,
): Promise<ConversationQuote> {
  const { conversation_ref, actor, draft } = input;
  const save = async (saved: SavedQuoteDraft): Promise<ConversationQuote> => ({
    kind: 'quote',
    draft: saved,
    result: await saveOrderQuote(tx, { conversation_ref, actor, draft: saved }, deps),
  });
  // Wie jedes Ablegen: Die Bestellung hat sich geaendert, ob ein neues Angebot entsteht oder nicht. Nimmt zugleich die
  // Sperre des Gespraechs; unter ihr gilt, was unten ueber fruehere Hinweise gelesen wird.
  const superseded = await supersedeConversationQuotes(tx, { conversation_ref }, deps);
  if (!superseded.ok || !SavedQuoteDraftSchema.safeParse(draft).success) return save(draft);
  const wishes = input.wished_offer_ids.map((id) => id.toLowerCase());
  if (!mayChooseCombos(actor)) {
    // Die Wahl lehnt der Kern mit seinem eigenen Code ab; welche Stelle sie nennt, spielt dafuer keine Rolle.
    const [offerId] = wishes;
    return save(
      offerId === undefined
        ? draft
        : { ...draft, combos: [{ offer_id: offerId, item_indexes: [0] }] },
    );
  }

  const offers = await readComboOffers(tx);
  if (offers.length === 0 && wishes.length === 0) return save(draft);
  const memory = await readQuoteMemory(tx, conversation_ref);
  const goods = await pricedPositions(tx, draft, actor, deps.now());
  // Geschlossen oder eine Position abgelehnt: Das geht jeder Kombi vor, und die Stellen sind die des Gespraechs.
  if (goods === undefined) return save(draft);

  const bound = boundCombos(input, wishes, offers, goods, memory.hintedOfferId);
  if (bound !== undefined) return 'kind' in bound ? bound : save(bound);

  const mayHint =
    input.combo_answer === undefined &&
    !memory.hasCombo &&
    memory.count < MAX_QUOTES_PER_CONVERSATION - 1;
  const hint = mayHint ? hintFor(draft, offers, goods) : undefined;
  if (hint !== undefined) {
    const remembered = await save(hint.draft);
    // Nur ein Hinweis, den der Gast auch annehmen kann: Unter dem Mindestbestellwert etwa entfaellt er.
    if (remembered.kind === 'quote' && remembered.result.ok) {
      const gone = await supersedeConversationQuotes(tx, { conversation_ref }, deps);
      if (!gone.ok) throw new Error('saveConversationQuote: conversation unreadable');
      return { kind: 'combo_hint', hint: { name: hint.name, saving_cents: hint.saving_cents } };
    }
  }
  return save(draft);
}

interface Goods {
  // Je Position der Eingabe eine, in derselben Reihenfolge.
  readonly positions: readonly ComboPosition[];
  readonly day: ComboDay;
}

// Die aufgeloesten Positionen ohne Kombi, mit demselben Geschaeftstag wie beim Ablegen.
async function pricedPositions(
  tx: Tx,
  draft: SavedQuoteDraft,
  actor: Actor,
  now: Date,
): Promise<Goods | undefined> {
  const { timezone, business_day_cutoff } = await readTenantClock(tx);
  const schedule = requestedScheduleOf(draft.requested_time, timezone, now);
  const businessDate = orderBusinessDateOf(schedule, timezone, now, business_day_cutoff);
  const { quote, goods } = await quoteOrderGoods(tx, draft, timezone, now, businessDate, { actor });
  if (!quote.open || !goods.ok) return undefined;
  const positions = goods.order.lines.map((line): ComboPosition => {
    if (line.target === undefined) throw new Error('saveConversationQuote: line without a dish');
    return { target: line.target, line };
  });
  return {
    positions,
    day: {
      on: { business_date: businessDate, order_type: draft.order_type },
      is_holiday: goods.is_holiday,
    },
  };
}

// Der Entwurf mit den gewuenschten Kombis und der angenommenen aus dem Hinweis; `undefined`, wenn keine wirkt.
function boundCombos(
  input: SaveConversationQuoteInput,
  wishes: readonly string[],
  offers: readonly ComboOffer[],
  { positions, day }: Goods,
  hintedOfferId: string | undefined,
): SavedQuoteDraft | Refused | undefined {
  const wished: ComboOffer[] = [];
  for (const [combo_index, offerId] of wishes.entries()) {
    const offer = offers.find((candidate) => candidate.id === offerId);
    if (offer === undefined || offerUnavailability(offer, day) !== null) {
      return { kind: 'combo_refused', error: 'unavailable', combo_index };
    }
    wished.push(offer);
  }
  const assigned = assignWishedCombos(wished, positions, allocateByListPrice);
  if (!assigned.ok) {
    return {
      kind: 'combo_refused',
      error: assigned.error === 'mismatch' ? 'incomplete' : 'over_limit',
    };
  }
  // Eine Kombi, die nicht weniger kostet als die Kartenpreise, wirkt nicht: Der Gast zahlt dann die Karte.
  const groups: ComboChoice[] = wished.flatMap((offer, index) => {
    const item_indexes = assigned.groups[index];
    return item_indexes === null || item_indexes === undefined
      ? []
      : [{ offer_id: offer.id, item_indexes }];
  });
  const hinted =
    input.combo_answer === 'ja' && hintedOfferId !== undefined
      ? offers.find((offer) => offer.id === hintedOfferId)
      : undefined;
  // Auch neben derselben gewuenschten Kombi: Die zaehlt einmal, der Hinweis versprach sie, so oft sie passt.
  if (hinted !== undefined) groups.push(...suggestedOn(hinted, positions, day, groups));
  if (groups.length === 0) return undefined;
  const bound = bindCombos(input.draft.items, groups);
  if (bound === undefined) return { kind: 'combo_refused', error: 'over_limit' };
  return { ...input.draft, items: bound.items, combos: bound.combos };
}

// Eine Kombi so oft, wie sie auf den noch freien Stuecken etwas spart.
function suggestedOn(
  offer: ComboOffer,
  positions: readonly ComboPosition[],
  day: ComboDay,
  taken: readonly ComboChoice[],
): readonly ComboSuggestion[] {
  const used = taken.flatMap((group) => group.item_indexes);
  const free = positions.flatMap((position, index) => {
    const quantity = position.line.quantity - used.filter((i) => i === index).length;
    return quantity > 0 ? [{ index, position: withQuantity(position, quantity) }] : [];
  });
  return suggestCombos(
    [offer],
    free.map((f) => f.position),
    day,
    allocateByListPrice,
  ).map((suggestion) => ({
    ...suggestion,
    item_indexes: suggestion.item_indexes.map((index) => {
      const entry = free[index];
      if (entry === undefined) throw new Error('saveConversationQuote: piece outside the order');
      return entry.index;
    }),
  }));
}

function withQuantity(position: ComboPosition, quantity: number): ComboPosition {
  return { target: position.target, line: { ...position.line, quantity } };
}

interface Hint {
  readonly name: string;
  readonly saving_cents: number;
  readonly draft: SavedQuoteDraft;
}

// Die Kombi mit der groessten Ersparnis, so oft sie passt — genau das, was ein Ja danach ergibt.
function hintFor(
  draft: SavedQuoteDraft,
  offers: readonly ComboOffer[],
  { positions, day }: Goods,
): Hint | undefined {
  const [best] = suggestCombos(offers, positions, day, allocateByListPrice);
  const offer = best === undefined ? undefined : offers.find((o) => o.id === best.offer_id);
  if (offer === undefined) return undefined;
  const suggestions = suggestedOn(offer, positions, day, []);
  const bound = bindCombos(draft.items, suggestions);
  if (bound === undefined) return undefined;
  return {
    name: offer.name,
    saving_cents: suggestions.reduce((sum, s) => sum + s.saving_cents, 0),
    draft: { ...draft, items: bound.items, combos: bound.combos },
  };
}
