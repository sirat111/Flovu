import { ConfirmSheet } from './ConfirmSheet';
import { useInOperatorAccess } from '../operator/write-lock';
import { articleCount, draftLabel } from './draft-label';
import type { LockReason, OrderDraft } from './order-draft';

// Rückfrage vor dem Verwerfen einer änderbaren Eingabe (Prototyp `confirmSheet`): nichts ist abgeschickt,
// nur der Zettel geht verloren.
function editingDiscardText(count: number): string {
  const lost =
    count === 0
      ? 'Die Angaben gehen verloren.'
      : `${count} Artikel auf dem Zettel ${count === 1 ? 'geht' : 'gehen'} verloren.`;
  return `${lost} Es wird nichts angelegt und nichts gedruckt.`;
}

// Rückfrage vor dem Verwerfen einer gesperrten Eingabe. Nach 401 beim ersten Senden ist sicher nichts
// angelegt; sonst ist offen, ob die Bestellung entstand.
const DISCARD_TEXT: Readonly<Record<LockReason, string>> = {
  unclear:
    'Erst in der Übersicht nachsehen, ob die Bestellung schon da ist. Sonst auf Papier aufnehmen.',
  replay_rejected:
    'Erst in der Übersicht nachsehen, ob die Bestellung schon da ist. Sonst auf Papier aufnehmen.',
  session_expired:
    'Sicher nicht angelegt. Die Angaben gehen verloren; bei Bedarf auf Papier aufnehmen.',
  rejected: 'Sicher nicht angelegt. Die Angaben gehen verloren; bei Bedarf auf Papier aufnehmen.',
};

// Im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier.
const NOT_CREATED_NO_PAPER = 'Sicher nicht angelegt. Die Angaben gehen verloren.';
const UNCLEAR_NO_PAPER =
  'Erst in der Übersicht nachsehen, ob die Bestellung schon da ist. Sonst neu aufnehmen.';
const DISCARD_TEXT_NO_PAPER: Readonly<Record<LockReason, string>> = {
  unclear: UNCLEAR_NO_PAPER,
  replay_rejected: UNCLEAR_NO_PAPER,
  session_expired: NOT_CREATED_NO_PAPER,
  rejected: NOT_CREATED_NO_PAPER,
};

// Rückfrage vor dem Verwerfen der Eingabe, mit Text je Stand des Entwurfs.
export function DiscardSheet({
  draft,
  onConfirm,
  onBack,
}: {
  readonly draft: OrderDraft;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}) {
  const { submission } = draft;
  const lockedText = useInOperatorAccess() ? DISCARD_TEXT_NO_PAPER : DISCARD_TEXT;
  return (
    <ConfirmSheet
      title={`${draftLabel(draft)} verwerfen?`}
      // Änderbar wie im Prototyp: weiter aufnehmen ist die Haupthandlung, verwerfen die kleine.
      confirmLabel={submission.kind === 'editing' ? 'Verwerfen' : 'Eingabe verwerfen'}
      backLabel={submission.kind === 'editing' ? 'Weiter aufnehmen' : 'Zurück'}
      primary={submission.kind === 'editing' ? 'back' : 'confirm'}
      onConfirm={onConfirm}
      onBack={onBack}
    >
      <p className="sheet__hint">
        {submission.kind === 'locked'
          ? lockedText[submission.reason]
          : submission.kind === 'editing'
            ? editingDiscardText(articleCount(draft))
            : lockedText.unclear}
      </p>
    </ConfirmSheet>
  );
}
