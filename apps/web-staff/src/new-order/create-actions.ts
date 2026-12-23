import { previewRejectsPlace } from './DeliveryFields';
import type { CreateSheet } from './CreateSheet';
import {
  connectionReasonOf,
  isAddressGap,
  submitOptionsOf,
  submittedTotalOf,
  type CreateFacts,
  type MissingField,
} from './create-block';
import type { DraftStep, OrderDraft } from './order-draft';
import { exceptionsLockText } from './person-exceptions';
import type { RequestedText } from './time-text';
import type { useCreateOrder } from './use-create-order';
import type { FocusTarget } from './use-draft-focus';
import type { OrderPreviewState } from './use-order-preview';

// Die Handgriffe rund um „Bestellung anlegen“ der Seite „Neue Bestellung“: Anlegen, Erneut versuchen und
// die Knöpfe der Rückfrage vor dem Anlegen. Ohne eigenen Zustand: die Seite ruft das bei jedem Zeichnen
// auf, die Handler lesen genau die Werte dieses Zeichnens (den Sendestand liest `sendDraft` selbst aus
// seiner Ref).

// Das Senden durfte nicht beginnen, weil sich der Entwurf inzwischen geändert hat.
const STALE_TEXT = 'Die Eingabe hat sich gerade geändert. Bitte noch einmal „Bestellung anlegen“.';

export interface CreateActionsInput {
  readonly draft: OrderDraft;
  readonly preview: OrderPreviewState;
  readonly facts: CreateFacts;
  readonly locked: boolean;
  readonly connectionReason: string | null;
  readonly closedReason: string | null;
  readonly preorderBlock: string | null;
  readonly preorderField: RequestedText['field'];
  readonly preselectedMinutes: number | null;
  readonly sendDraft: ReturnType<typeof useCreateOrder>;
  readonly say: (text: string) => void;
  readonly setNotice: (notice: string | null) => void;
  readonly requestFocus: (target: FocusTarget) => void;
  readonly setAddressTried: (tried: boolean) => void;
  readonly setSheet: (sheet: CreateSheet | null) => void;
  readonly goToStep: (next: DraftStep, focus: FocusTarget) => void;
  readonly moreItems: () => void;
  readonly backToFill: (missing: MissingField) => void;
  readonly dismissCreateSheet: (shown: CreateSheet) => void;
  // Ob der Weg auf Papier genannt wird; im Betreiber-Zugriff nicht.
  readonly withPaper: boolean;
  // Fragt beim Tipp auf das gesperrte Anlegen, ob inzwischen geöffnet ist; `null`, wo die Seite das von selbst fragt.
  readonly recheckClosed: (() => void) | null;
}

export function createActionsOf(input: CreateActionsInput) {
  const { draft, preview, facts, connectionReason, say, requestFocus, setSheet } = input;

  const send = (text: string, waive: boolean) => {
    const payable = submittedTotalOf(preview, draft, waive, facts.shortfall);
    const refused = input.sendDraft(payable, submitOptionsOf(waive, input.preselectedMinutes));
    if (refused !== null && typeof refused === 'object') {
      const locked = exceptionsLockText(refused.exceptions);
      input.setNotice(locked);
      say(locked);
      return;
    }
    switch (refused) {
      case null:
        say(text);
        return;
      case 'stale':
        input.setNotice(STALE_TEXT);
        say(STALE_TEXT);
        return;
      // Inzwischen ohne Verbindung: nichts ging hinaus, der Knopf nennt den Grund.
      case 'offline':
        say(connectionReason ?? connectionReasonOf('offline', input.withPaper) ?? '');
        return;
      // Schon vorher abgefangen und sichtbar: der Knopf ist gesperrt und nennt den Grund (leerer
      // Zettel, Adresse), läuft gerade, ist angelegt oder vom Vortag.
      case 'no_items':
      case 'address':
      case 'time':
      case 'sending':
      case 'created':
      case 'carried':
        return;
      default: {
        const unknown: never = refused;
        return unknown;
      }
    }
  };

  // Gesperrt: die Ansage nennt den Grund, der Fokus geht dorthin, wo er sich beheben lässt.
  const onBlocked = (said: string) => {
    say(said);
    if (input.closedReason !== null) input.recheckClosed?.();
    // Ist geschlossen, hilft kein Feld und keine Position: Es gibt nichts, wohin der Fokus führen könnte.
    if (draft.lines.length === 0 || input.closedReason !== null) return;
    if (input.preorderBlock !== null) {
      requestFocus({ preorder: input.preorderField === 'date' ? 'date' : 'clock' });
    } else if (facts.comboRelease !== undefined) {
      // Abgelehnte Kombi: dorthin, wo sie sich lösen lässt; der Grund hängt dort am Knopf.
      requestFocus({ combo: facts.comboRelease, button: 'release' });
    } else if (facts.placeMissing) {
      input.setAddressTried(true);
      requestFocus({ address: 'place' });
    } else if (draft.orderType === 'delivery' && previewRejectsPlace(preview)) {
      requestFocus({ address: 'place' });
    } else if (facts.unavailableEntry !== undefined) {
      // Wie bei einer Ablehnung der Position: zu den Artikeln, Fokus auf die Position.
      input.goToStep('items', { line: facts.unavailableEntry.lineId });
    } else if (facts.block?.exception === 'address') {
      const gap = facts.missing.find(({ field }) => isAddressGap(field));
      if (gap !== undefined) input.backToFill(gap);
    } else if (facts.block?.exception === 'minimum') {
      input.moreItems();
    }
  };

  const onCreate = () => {
    if (input.locked) return;
    if (connectionReason !== null) {
      say(connectionReason);
      return;
    }
    if (facts.block !== null) {
      onBlocked(facts.block.said);
      return;
    }
    const { belowMinimum, shortfall, missing } = facts;
    if (belowMinimum || missing.length > 0) {
      setSheet({ kind: 'create', belowMinimum, shortfall, missing });
      return;
    }
    send('Bestellung wird angelegt …', false);
  };

  // Der Anlegen-Knopf bleibt während des Sendens stehen (beschäftigt): ein bleibendes Fokusziel.
  const retry = () => {
    // Ohne gesicherte Verbindung nichts senden; nach der Rückkehr nur auf ausdrücklichen Tipp (ADR 0043).
    if (connectionReason !== null) {
      say(connectionReason);
      return;
    }
    requestFocus('create');
    // Der abgeschickte Body geht unverändert noch einmal hinaus, mit oder ohne Ausnahme.
    send('Bestellung wird erneut angelegt …', false);
  };

  // Die Knöpfe der Rückfrage; `sheet` ist der beim Öffnen festgehaltene Inhalt.
  const sheetActionsOf = (sheet: CreateSheet) => ({
    onConfirm: () => {
      setSheet(null);
      requestFocus('create');
      send('Bestellung wird angelegt …', sheet.belowMinimum);
    },
    onBack: () => {
      setSheet(null);
      const first = sheet.missing[0];
      if (first === undefined) input.moreItems();
      else input.backToFill(first);
    },
    onDismiss: () => {
      setSheet(null);
      input.dismissCreateSheet(sheet);
    },
  });

  return { onCreate, retry, sheetActionsOf };
}
