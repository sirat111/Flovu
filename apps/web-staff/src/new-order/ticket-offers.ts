import { useState } from 'react';
import type { QuoteLine } from '@fluvo/schemas';
import { offerLineText } from '../orders/format';
import type { DraftLine, OrderDraft } from './order-draft';
import type { OrderPreviewState } from './use-order-preview';

// Angebot an einer Position des Zettels (ADR 0065 Punkt 4). Mit passender Rechnung des Servers steht der volle Text mit
// beiden Stückpreisen da. Rechnet der Server gerade neu, bleibt an einer inhaltlich unveränderten Position der zuletzt
// bestätigte Name stehen, ohne Betrag: Sonst verschwände die Zeile bei jedem Tipp, und alles darunter spränge. Ohne
// Verbindung, bei einem Fehler oder einer geänderten Position steht nichts (keine Aussage ohne aktuelle Antwort).

// Zuletzt bestätigtes Angebot je Zeile, mit dem Inhalt der Zeile zu diesem Zeitpunkt.
export type ConfirmedOffers = ReadonlyMap<
  string,
  { readonly content: string; readonly name: string }
>;

const NONE: ConfirmedOffers = new Map();

// Gericht, Größe, Wahl, Extras und Weggelassenes; Menge und Notiz ändern das Angebot nicht.
function contentOf(line: DraftLine): string {
  return JSON.stringify([
    line.itemId,
    line.variantId,
    [...line.choiceIds].sort(),
    [...line.optionIds].sort(),
    [...line.removedIngredientIds].sort(),
  ]);
}

export function confirmedOffersOf(
  draft: OrderDraft,
  pricedLines: readonly QuoteLine[],
): ConfirmedOffers {
  const confirmed = new Map<string, { readonly content: string; readonly name: string }>();
  draft.lines.forEach((line, index) => {
    const offer = pricedLines[index]?.offer ?? null;
    if (offer !== null) confirmed.set(line.lineId, { content: contentOf(line), name: offer.name });
  });
  return confirmed;
}

// Hält den Stand der letzten passenden Rechnung. Er wird im Rendern angepasst, sobald eine neue passende Rechnung
// dasteht (Muster „Zustand aus Eingaben ableiten“), nicht in einem Effekt: Sonst stünde für einen Durchlauf der alte
// Stand neben der neuen Rechnung.
export function useConfirmedOffers(
  draft: OrderDraft,
  pricedLines: readonly QuoteLine[] | null,
): ConfirmedOffers {
  const [held, setHeld] = useState<{
    readonly source: readonly QuoteLine[] | null;
    readonly offers: ConfirmedOffers;
  }>(() => ({
    source: pricedLines,
    offers: pricedLines === null ? NONE : confirmedOffersOf(draft, pricedLines),
  }));
  if (pricedLines !== null && pricedLines !== held.source) {
    const next = { source: pricedLines, offers: confirmedOffersOf(draft, pricedLines) };
    setHeld(next);
    return next.offers;
  }
  return held.offers;
}

export const CHECKING_TEXT = 'wird geprüft';

export function ticketOfferOf(
  line: DraftLine | undefined,
  priced: QuoteLine | undefined,
  preview: OrderPreviewState,
  confirmed: ConfirmedOffers,
): string | null {
  if (priced !== undefined) {
    return priced.offer === null ? null : offerLineText(priced.offer, priced.unit_price_cents);
  }
  if (preview.kind !== 'pending' || line === undefined) return null;
  const last = confirmed.get(line.lineId);
  return last !== undefined && last.content === contentOf(line)
    ? `Angebot ${last.name} · ${CHECKING_TEXT}`
    : null;
}

// Für den Zettel: das Angebot der Position an einer Stelle, aus derselben Zuordnung wie die Zeilenbeträge.
export function useTicketOffers(
  draft: OrderDraft,
  pricedLines: readonly QuoteLine[] | null,
  preview: OrderPreviewState,
): (index: number) => string | null {
  const confirmed = useConfirmedOffers(draft, pricedLines);
  return (index) => ticketOfferOf(draft.lines[index], pricedLines?.[index], preview, confirmed);
}
