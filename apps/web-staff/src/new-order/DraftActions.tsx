import type { CreateFacts } from './create-block';
import { describedBy } from './described-by';
import { stepLabel } from './EntryTop';
import type { DraftStep, OrderDraft } from './order-draft';
import { LockNote, RejectionNote, TicketActions } from './TicketActions';
import type { DraftFocus } from './use-draft-focus';

// Die Knöpfe unter dem Bestellzettel der Seite „Neue Bestellung“ mit allem, was an ihnen hängt: der
// Hinweis zu einem gesperrten Entwurf, eine sichere Ablehnung, „Weiter“ und „Bestellung anlegen“ mit
// Grund, Mindestwert-Hinweis und Hinweis nach einer Störung.
export function DraftActions({
  draft,
  step,
  choiceBlock,
  connectionReason,
  outageText,
  ids,
  focus,
  facts,
  rejectionText,
  lockKnownAtMount,
  onRetry,
  onShowOverview,
  onDiscardLocked,
  onNext,
  onCreate,
  onAskDiscard,
}: {
  readonly draft: OrderDraft;
  readonly step: DraftStep;
  readonly choiceBlock: string | null;
  readonly connectionReason: string | null;
  readonly outageText: string | null;
  readonly ids: {
    readonly createWhyId: string;
    readonly nextWhyId: string;
    readonly outageId: string;
  };
  readonly focus: DraftFocus;
  readonly facts: CreateFacts;
  // Grund einer sicheren Ablehnung; `null`: keine.
  readonly rejectionText: string | null;
  readonly lockKnownAtMount: boolean;
  readonly onRetry: () => void;
  readonly onShowOverview: () => void;
  readonly onDiscardLocked: () => void;
  readonly onNext: () => void;
  readonly onCreate: () => void;
  readonly onAskDiscard: () => void;
}) {
  const { submission } = draft;
  const { createWhyId, nextWhyId, outageId } = ids;
  const sending = submission.kind === 'sending';
  const alert =
    submission.kind === 'locked' ? (
      <LockNote
        reason={submission.reason}
        carriedFrom={draft.carriedFrom}
        connectionReason={connectionReason}
        createWhyId={createWhyId}
        outageText={outageText}
        outageId={outageId}
        retryRef={focus.retryRef}
        onRetry={onRetry}
        onShowOverview={onShowOverview}
        onDiscard={onDiscardLocked}
      />
    ) : null;
  // Sichere Ablehnung: höflich (Status), damit sie beim Korrigieren nicht erneut dringend vorgelesen wird.
  const rejectionNote = rejectionText === null ? null : <RejectionNote reason={rejectionText} />;
  return (
    <TicketActions
      alert={alert}
      lockKnownAtMount={lockKnownAtMount}
      rejectionNote={rejectionNote}
      step={step}
      submissionKind={submission.kind}
      carriedFrom={draft.carriedFrom}
      choiceBlock={choiceBlock}
      nextWhyId={nextWhyId}
      nextLabel={stepLabel('customer', draft.orderType)}
      onNext={onNext}
      connectionReason={connectionReason}
      createWhyId={createWhyId}
      blockReason={facts.blockReason}
      blockedByAccess={facts.block?.exception !== undefined}
      minimumHint={facts.minimumHint}
      createRef={focus.createRef}
      unavailable={facts.blockReason !== null || sending}
      sending={sending}
      createDescribedBy={describedBy(
        facts.createHint === null ? null : createWhyId,
        outageText === null ? null : outageId,
      )}
      onCreate={onCreate}
      discardRef={focus.discardRef}
      onAskDiscard={onAskDiscard}
    />
  );
}
