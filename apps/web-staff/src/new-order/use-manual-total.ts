import type { Cents } from '@fluvo/schemas';
import {
  clearManualTotal,
  isLocked,
  setManualTotal,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import type { OrderPreviewState } from './use-order-preview';

// Gesamtpreis von Hand auf „Neue Bestellung“ (ADR 0046, ADR 0048 §8): Verdrahtung zwischen Zettel, Blatt
// und Entwurf, damit die Seite nicht weiter wächst. Angeboten wird das Blatt nur, wenn eine angenommene
// Summe des Servers dasteht, die Eingabe änderbar ist und online (ohne Summe nichts anzubieten;
// ADR 0013). Alle Beträge kommen aus der Antwort des Servers; verglichen wird nur, ob der getippte
// Betrag gleich der berechneten Summe ist (dann keine Ausnahme, ADR 0048). Ansagen nennen nie einen Betrag.

// Was das Blatt aus einer angenommenen Antwort des Servers zeigt.
export interface ManualTotalFacts {
  readonly computedCents: Cents;
  // Liefergebühr der Zone (nur Lieferung); `null` sonst.
  readonly deliveryFeeCents: Cents | null;
  // Zahlbarer Betrag: der gesetzte, wenn der Server ihn nennt, sonst die berechnete Summe.
  readonly payableCents: Cents;
}

export const MANUAL_TOTAL_SET_TEXT = 'Gesamtpreis von Hand gesetzt.';
export const MANUAL_TOTAL_CLEARED_TEXT = 'Gesamtpreis zurückgenommen.';
export const MANUAL_TOTAL_EQUAL_TEXT = 'Betrag entspricht der berechneten Summe — nichts geändert.';
export const MANUAL_TOTAL_PENDING_TEXT = 'Summe wird gerade berechnet — bitte kurz warten.';
export const MANUAL_TOTAL_UNAVAILABLE_TEXT =
  'Summe gerade nicht verfügbar — Blatt schließen und am Zettel neu versuchen.';
const MANUAL_TOTAL_EQUAL_CLEARED_TEXT =
  'Betrag entspricht der berechneten Summe — Gesamtpreis zurückgenommen.';

// Beträge einer angenommenen Summe; `null`, solange keine dasteht (auch bei jeder Ablehnung).
export function manualTotalFactsOf(preview: OrderPreviewState): ManualTotalFacts | null {
  if (preview.kind !== 'ready') return null;
  const { quote, verdict, manual_total: manual } = preview.preview;
  if (!verdict.ok || quote.charge === null) return null;
  const computedCents = quote.charge.computed_total_cents;
  const deliveryFeeCents =
    quote.order_type === 'delivery' ? quote.delivery.terms.delivery_fee_cents : null;
  return { computedCents, deliveryFeeCents, payableCents: manual?.total_cents ?? computedCents };
}

// Steht der gesetzte Betrag gerade nicht als Summe da (Ablehnung, Mindestwert, leerer Zettel, offline,
// gleich berechnet)? Dann zeigt der Zettel nur das Merkmal mit „Zurücknehmen“ — ein gesetzter Preis ist
// nie unsichtbar. Während neu gerechnet wird, steht nichts dazu da.
export function isSetWithoutSum(draft: OrderDraft, preview: OrderPreviewState): boolean {
  if (draft.manualTotalCents === null || preview.kind === 'pending') return false;
  return !(
    preview.kind === 'ready' &&
    preview.preview.verdict.ok &&
    preview.preview.manual_total !== null
  );
}

export type ManualTotalFocus = 'ticket' | 'sum';

// Ausgang von „Übernehmen“: `done` (Blatt zu), sonst bleibt das Blatt offen und nennt den Grund —
// `equal`: gleich der berechneten Summe ohne gesetzten Betrag, `pending`: gerade keine angenommene Summe
// (wird berechnet), `unavailable`: keine Summe (Fehler, Bremse, Ablehnung), `offline`: ohne Verbindung.
export type ManualTotalOutcome = 'done' | 'equal' | 'pending' | 'unavailable' | 'offline';

// Stand der Summe für das offene Blatt.
export type ManualTotalSumState = 'ready' | 'pending' | 'unavailable' | 'offline';

function sumStateOf(
  preview: OrderPreviewState,
  ready: ManualTotalFacts | null,
  offline: boolean,
): ManualTotalSumState {
  if (offline) return 'offline';
  if (ready !== null) return 'ready';
  return preview.kind === 'pending' ? 'pending' : 'unavailable';
}

export interface ManualTotal {
  // Beträge zum Summen-Knopf; `null`: kein Knopf.
  readonly facts: ManualTotalFacts | null;
  // Beträge der aktuellen Antwort für das offene Blatt; `null`: gerade keine (offline, wird berechnet).
  readonly current: ManualTotalFacts | null;
  readonly sumState: ManualTotalSumState;
  readonly setWithoutSum: boolean;
  // Der Betrag lässt sich zurücknehmen (am Zettel, ohne Blatt).
  readonly canRevert: boolean;
  // Warum der Summen-Knopf nichts öffnet; `null`: er öffnet das Blatt.
  readonly lockedWhy: string | null;
  readonly open: () => void;
  readonly apply: (cents: Cents) => ManualTotalOutcome;
  readonly revert: () => void;
  readonly dismiss: () => void;
}

export function useManualTotal({
  draft,
  preview,
  offline,
  lockedWhy,
  applyEdit,
  say,
  onOpen,
  onClose,
}: {
  readonly draft: OrderDraft;
  readonly preview: OrderPreviewState;
  readonly offline: boolean;
  // Sperre des Betreiber-Zugriffs (`person-exceptions.ts`); sonst `null`.
  readonly lockedWhy: string | null;
  // Änderung am Entwurf übernehmen (Seite: Hinweis bei Sperre); `null`: nicht übernommen.
  readonly applyEdit: (edit: DraftEdit) => OrderDraft | null;
  readonly say: (text: string) => void;
  readonly onOpen: (facts: ManualTotalFacts) => void;
  // Blatt zu; danach Fokus auf die Überschrift des Zettels oder zurück auf den Summen-Knopf.
  readonly onClose: (focus: ManualTotalFocus) => void;
}): ManualTotal {
  const editable = !isLocked(draft) && draft.carriedFrom === null;
  const ready = manualTotalFactsOf(preview);
  const facts = editable && !offline ? ready : null;
  const sumState = sumStateOf(preview, ready, offline);

  const open = () => {
    if (lockedWhy !== null) {
      say(lockedWhy);
      return;
    }
    if (facts !== null) onOpen(facts);
  };

  // Verglichen wird mit der Antwort zum Zeitpunkt des Tipps, nicht mit dem Stand beim Öffnen.
  const apply = (cents: Cents): ManualTotalOutcome => {
    if (sumState !== 'ready') return sumState;
    if (ready === null) return 'unavailable';
    if (cents === ready.computedCents) {
      // Keine Ausnahme (ADR 0048): ohne gesetzten Betrag ändert sich nichts, das Blatt sagt es.
      if (draft.manualTotalCents === null) return 'equal';
      // Ein gesetzter Betrag entfällt.
      const cleared = applyEdit(clearManualTotal(draft)) !== null;
      onClose('ticket');
      if (cleared) say(MANUAL_TOTAL_EQUAL_CLEARED_TEXT);
      return 'done';
    }
    const unchanged = draft.manualTotalCents === cents;
    const next = applyEdit(setManualTotal(draft, cents));
    onClose('ticket');
    if (next !== null && !unchanged) say(MANUAL_TOTAL_SET_TEXT);
    return 'done';
  };

  const revert = () => {
    const next = applyEdit(clearManualTotal(draft));
    onClose('ticket');
    if (next !== null) say(MANUAL_TOTAL_CLEARED_TEXT);
  };

  return {
    facts,
    current: offline ? null : ready,
    sumState,
    setWithoutSum: isSetWithoutSum(draft, preview),
    canRevert: editable && draft.manualTotalCents !== null,
    lockedWhy,
    open,
    apply,
    revert,
    dismiss: () => onClose('sum'),
  };
}
