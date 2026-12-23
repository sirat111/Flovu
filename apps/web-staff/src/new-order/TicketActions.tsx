import type { ReactNode, RefObject } from 'react';
import { NoteIcon } from '../icons';
import { useInOperatorAccess } from '../operator/write-lock';
import { formatBusinessDay } from '../orders/format';
import { describedBy } from './described-by';
import { isUnclearLock, type DraftStep, type LockReason, type OrderDraft } from './order-draft';

// Hinweis zu einem gesperrten Entwurf: Titel und Satz je Sperrgrund.
const LOCK_TEXT: Readonly<Record<LockReason, { readonly title: string; readonly detail: string }>> =
  {
    unclear: {
      title: 'Unklar, ob die Bestellung angelegt ist',
      detail:
        'Keine sichere Antwort vom Server. „Erneut versuchen“ schickt genau diese Bestellung noch einmal — sie entsteht nur einmal. Bis dahin ist der Zettel gesperrt.',
    },
    replay_rejected: {
      title: 'Unklar, ob die Bestellung angelegt ist',
      detail:
        'Der Server lehnt die Wiederholung ab. In der Übersicht prüfen, ob die Bestellung schon da ist. Sonst die Eingabe verwerfen und auf Papier aufnehmen.',
    },
    session_expired: {
      title: 'Nicht angelegt, bitte erneut senden',
      detail:
        'Die Anmeldung war abgelaufen; die Bestellung ist nicht beim Server angekommen. „Erneut versuchen“ schickt sie mit denselben Angaben.',
    },
    rejected: {
      title: 'Nicht angelegt',
      detail:
        'Der Server hat die Bestellung abgelehnt; sie ist nicht angelegt. Eine Bestellung vom Vortag wird nicht mehr gesendet — bei Bedarf neu aufnehmen.',
    },
  };

// Im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier.
const REPLAY_REJECTED_NO_PAPER =
  'Der Server lehnt die Wiederholung ab. In der Übersicht prüfen, ob die Bestellung schon da ist. Sonst die Eingabe verwerfen und neu aufnehmen.';

function lockDetail(reason: LockReason, withPaper: boolean): string {
  return reason === 'replay_rejected' && !withPaper
    ? REPLAY_REJECTED_NO_PAPER
    : LOCK_TEXT[reason].detail;
}

// Gesperrt und vom Vortag: nicht mehr senden — eine Bestellung von gestern gehört nicht in den neuen Tag.
// Die Übersicht zeigt offene Bestellungen jedes Tages, ältere mit „Vortag“; erledigte vom Vortag zeigt
// keine Ansicht der Annahme — der Text sagt deshalb, was dann zu tun ist.
const CARRIED_DETAIL =
  'Nicht mehr senden. Offene Bestellungen vom Vortag stehen in der Übersicht mit „Vortag“ — steht sie dort, ist sie angelegt. Steht sie nicht da, kann sie schon erledigt oder nie angelegt sein: erst beim Inhaber nachfragen, nur wenn sie fehlt, neu aufnehmen.';

// Vom Vortag und sicher nicht angelegt (abgelehnt oder nach abgelaufener Anmeldung): nicht mehr senden.
const CARRIED_NOT_CREATED_DETAIL =
  'Sie ist nicht angelegt. Eine Bestellung vom Vortag wird nicht mehr gesendet — bei Bedarf neu aufnehmen.';

// Hinweis zu einer gesperrten Eingabe mit „Erneut versuchen“ (nicht vom Vortag), „Übersicht öffnen“ und
// „Eingabe verwerfen“. `retryRef` hängt am ersten Knopf: vom Vortag an „Übersicht öffnen“.
export function LockNote({
  reason,
  carriedFrom,
  connectionReason,
  createWhyId,
  outageText,
  outageId,
  retryRef,
  onRetry,
  onShowOverview,
  onDiscard,
}: {
  readonly reason: LockReason;
  readonly carriedFrom: string | null;
  readonly connectionReason: string | null;
  readonly createWhyId: string;
  readonly outageText: string | null;
  readonly outageId: string;
  readonly retryRef: RefObject<HTMLButtonElement | null>;
  readonly onRetry: () => void;
  readonly onShowOverview: () => void;
  readonly onDiscard: () => void;
}) {
  const withPaper = !useInOperatorAccess();
  return (
    <div className="note note--error">
      <NoteIcon />
      <div>
        <b tabIndex={-1}>
          {carriedFrom === null
            ? LOCK_TEXT[reason].title
            : `Bestellung vom ${formatBusinessDay(carriedFrom)} ${
                isUnclearLock(reason) ? 'ungeklärt' : 'nicht angelegt'
              }`}
        </b>
        <span>
          {carriedFrom === null
            ? lockDetail(reason, withPaper)
            : isUnclearLock(reason)
              ? CARRIED_DETAIL
              : CARRIED_NOT_CREATED_DETAIL}
        </span>
      </div>
      <div className="note__acts">
        {carriedFrom === null ? (
          <button
            ref={retryRef}
            type="button"
            className="btn btn--primary"
            aria-disabled={connectionReason !== null || undefined}
            aria-describedby={describedBy(
              connectionReason === null ? null : createWhyId,
              outageText === null ? null : outageId,
            )}
            onClick={onRetry}
          >
            Erneut versuchen
          </button>
        ) : null}
        <button
          ref={carriedFrom === null ? undefined : retryRef}
          type="button"
          className="btn"
          onClick={onShowOverview}
        >
          Übersicht öffnen
        </button>
        <button type="button" className="btn" onClick={onDiscard}>
          Eingabe verwerfen
        </button>
      </div>
    </div>
  );
}

// Sichere Ablehnung mit ihrem Grund; der Titel ist das Fokusziel nach „… öffnen“ der Hülle.
export function RejectionNote({ reason }: { readonly reason: string }) {
  return (
    <div className="note note--error">
      <NoteIcon />
      <div>
        <b tabIndex={-1}>Nicht angelegt: {reason}</b>
      </div>
    </div>
  );
}

// Fußleiste des Zettels: die Alarm-Region (Sperre), die höfliche Region (sichere Ablehnung), dann je
// Schritt „Weiter“ oder „Bestellung anlegen“ mit Grund, und „Eingabe verwerfen“. Die Regionen stehen
// immer da, damit ein neuer Stand angesagt wird.
export function TicketActions({
  alert,
  lockKnownAtMount,
  rejectionNote,
  step,
  submissionKind,
  carriedFrom,
  choiceBlock,
  nextWhyId,
  nextLabel,
  onNext,
  connectionReason,
  createWhyId,
  blockReason,
  blockedByAccess,
  minimumHint,
  createRef,
  unavailable,
  sending,
  createDescribedBy,
  onCreate,
  discardRef,
  onAskDiscard,
}: {
  readonly alert: ReactNode;
  // Eine Sperre, die beim Einhängen schon bestand, steht außerhalb der Alarm-Region.
  readonly lockKnownAtMount: boolean;
  readonly rejectionNote: ReactNode;
  readonly step: DraftStep;
  readonly submissionKind: OrderDraft['submission']['kind'];
  readonly carriedFrom: string | null;
  readonly choiceBlock: string | null;
  readonly nextWhyId: string;
  readonly nextLabel: string;
  readonly onNext: () => void;
  readonly connectionReason: string | null;
  readonly createWhyId: string;
  readonly blockReason: string | null;
  // Die Sperre des Betreiber-Zugriffs ist gewollt und steht in der Farbe eines Hinweises.
  readonly blockedByAccess: boolean;
  readonly minimumHint: string | null;
  readonly createRef: RefObject<HTMLButtonElement | null>;
  readonly unavailable: boolean;
  readonly sending: boolean;
  readonly createDescribedBy: string | undefined;
  readonly onCreate: () => void;
  readonly discardRef: RefObject<HTMLButtonElement | null>;
  readonly onAskDiscard: () => void;
}) {
  return (
    <>
      <div role="alert" className="ticket__alert">
        {lockKnownAtMount ? null : alert}
      </div>
      {lockKnownAtMount ? <div className="ticket__alert">{alert}</div> : null}
      <div role="status" className="ticket__notice">
        {rejectionNote}
      </div>
      {step === 'items' ? (
        <>
          {choiceBlock === null ? null : (
            <p className="blocked" id={nextWhyId}>
              {choiceBlock}
            </p>
          )}
          <button
            type="button"
            className="btn btn--primary btn--big ticket__next"
            aria-disabled={choiceBlock === null ? undefined : true}
            aria-describedby={choiceBlock === null ? undefined : nextWhyId}
            onClick={onNext}
          >
            <span>
              Weiter<span className="next__more">: {nextLabel}</span>
            </span>
          </button>
        </>
      ) : submissionKind === 'locked' ? (
        // Grund, warum „Erneut versuchen“ gerade nicht geht — außerhalb der Alarm-Region.
        connectionReason === null || carriedFrom !== null ? null : (
          <p className="blocked" id={createWhyId}>
            {connectionReason}
          </p>
        )
      ) : (
        <>
          {blockReason !== null ? (
            <p className={blockedByAccess ? 'blocked blocked--info' : 'blocked'} id={createWhyId}>
              {blockReason}
            </p>
          ) : minimumHint !== null ? (
            <p className="warn-note" id={createWhyId}>
              {minimumHint}
            </p>
          ) : null}
          <button
            ref={createRef}
            type="button"
            className="btn btn--primary btn--big ticket__create"
            aria-disabled={unavailable || undefined}
            aria-busy={sending || undefined}
            aria-describedby={createDescribedBy}
            onClick={onCreate}
          >
            Bestellung anlegen
          </button>
          {sending ? <p className="sum__hint">Wird angelegt …</p> : null}
        </>
      )}
      {submissionKind === 'editing' ? (
        <button ref={discardRef} type="button" className="btn btn--big" onClick={onAskDiscard}>
          Eingabe verwerfen
        </button>
      ) : null}
    </>
  );
}
