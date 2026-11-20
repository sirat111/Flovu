import { useState, type RefObject } from 'react';
import type { QuoteLine } from '@fluvo/schemas';
import { nextSaid, type Said } from '../new-order/announcements';
import type { MenuEntry } from '../new-order/menu-entries';
import type { DraftCombo, OrderDraft } from '../new-order/order-draft';
import { comboTitle } from '../new-order/ticket-combos';
import type { SetSaid } from '../new-order/use-draft-announcements';
import type { OrderPreview } from '../new-order/use-order-preview';
import { useTicketCombos } from '../new-order/use-ticket-combos';
import { releaseAmendCombo, settleCarriedCombos, type AmendTicket } from './amend-ticket';
import type { FocusTarget } from './use-amend-focus';

// Kombi am Zettel „Bestellung ändern“ (ADR 0065, Nachtrag 2026-11-19; Prototyp annahme-bestellung, Zustände
// kombiaendern und kombiaufgeloest): übernommene Gruppen, Vorschläge und neue Wahl auf neuen Positionen wie auf „Neue
// Bestellung“. Es gilt der Geschäftstag der Bestellung. „Kombi lösen“ lässt den Hinweis stehen, und ist beim Schließen
// des Positionsblatts ein Teil einer übernommenen Kombi berührt, löst sie sich sichtbar auf (Prototyp `closeLine`).
// Jede übernommene Kombi, die ohne „Kombi lösen“ wegfällt (berührtes Teil, Stück dazu oder weg, neu geladene Karte),
// sagt eine eigene Region an: So geht die Ansage des Handgriffs („Stück 2 dazu“) nicht unter.

interface Facts {
  readonly ticket: AmendTicket;
  readonly preview: OrderPreview;
  readonly serverLines: readonly QuoteLine[] | null;
  readonly entries: ReadonlyMap<string, MenuEntry>;
  readonly businessDate: string;
  readonly sheetOpen: boolean;
}

interface Page {
  readonly onDraftChange: (expected: OrderDraft, next: OrderDraft) => boolean;
  readonly setSaid: SetSaid;
  readonly ticketRef: RefObject<AmendTicket>;
  readonly setTicket: (next: AmendTicket) => void;
  readonly requestFocus: (target: FocusTarget) => void;
  readonly ticketHeadingRef: RefObject<HTMLHeadingElement | null>;
  readonly rootRef: RefObject<HTMLDivElement | null>;
}

interface CarriedName {
  readonly comboId: string;
  readonly name: string;
}

function carriedNamesOf(combos: readonly DraftCombo[]): readonly CarriedName[] {
  return combos.flatMap((combo) =>
    combo.carriedGroupNo === undefined ? [] : [{ comboId: combo.comboId, name: combo.name ?? '' }],
  );
}

// Die Ansage, wenn eine übernommene Kombi weggefallen ist; nachgeführt beim Zeichnen. Beim Lösen sagt „Kombi lösen“
// selbst an („… gelöst“).
function useDissolvedSaid(draft: OrderDraft): Said | null {
  const now = carriedNamesOf(draft.combos);
  const [seen, setSeen] = useState(now);
  const [said, setSaid] = useState<Said | null>(null);
  const gone = seen.filter((before) => !now.some((combo) => combo.comboId === before.comboId));
  const [first] = gone;
  if (first !== undefined) {
    setSeen(now);
    const dropped = draft.droppedCombo;
    if (dropped !== null && dropped.reason !== 'released') {
      setSaid(nextSaid(`${comboTitle(first.name)} aufgelöst, Preise nach Karte.`));
    }
  }
  return said;
}

export function useAmendCombos(facts: Facts, page: Page) {
  const combos = useTicketCombos(
    {
      draft: facts.ticket.draft,
      preview: facts.preview,
      serverLines: facts.serverLines,
      entries: facts.entries,
      when: 'minutes',
      today: facts.businessDate,
      sheetOpen: facts.sheetOpen,
    },
    {
      onDraftChange: page.onDraftChange,
      setSaid: page.setSaid,
      focus: {
        ticketHeadingRef: page.ticketHeadingRef,
        rootRef: page.rootRef,
        requestFocus: page.requestFocus,
      },
      releaseOf: releaseAmendCombo,
    },
  );
  const dissolvedSaid = useDissolvedSaid(facts.ticket.draft);

  // Nach dem Positionsblatt: eine berührte übernommene Kombi auflösen. Den Fokus auf die Position hat das Blatt schon
  // angemeldet.
  const settleAfterSheet = () => {
    const current = page.ticketRef.current;
    const settled = settleCarriedCombos(current);
    if (settled.ticket !== current) page.setTicket(settled.ticket);
  };

  // Eine abgelehnte neue Wahl speicherte der Server nicht: Der Grund steht an der Kombi und geht jedem Grund der
  // Vorschau vor.
  const blockOr = (previewReason: () => string | null): string | null =>
    combos.rejectedCombo?.text ?? previewReason();

  return { ...combos, settleAfterSheet, blockOr, dissolvedSaid };
}
