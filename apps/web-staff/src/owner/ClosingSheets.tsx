import { useEffect, useId, useRef, useState, type ComponentProps, type MouseEvent } from 'react';
import type { ClosingOpenOrder } from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { AlertIcon, TickIcon } from '../icons';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { BlockedLine, SheetReasonScope, useBlockedReasonId } from '../operator/write-lock';
import { CancelSheet, type CancelSheetProps } from '../orders/CancelSheet';
import {
  ConfirmAdvanceDialog,
  type ConfirmAdvanceDialogProps,
} from '../orders/ConfirmAdvanceDialog';
import { ADVANCE_ACTION, UNPAID_ACTION_LABEL } from '../orders/end-actions';
import { ORDER_TYPE_LABEL, formatClock } from '../orders/format';
import { SheetHeadRow } from '../SheetHead';
import { useOwnerSheetEntry } from './owner-sheet-history';
import { useUnsavedGuard } from './use-unsaved-guard';

// Die Blätter der Seite Tagesabschluss (Prototyp `endSheet()`, `confirmSheet()`). „Wie ist sie ausgegangen?“
// fragt nur die Art des Endes und reicht dann an die bestehenden Wege der Annahme weiter (Rückfrage „als … beenden?“
// bzw. Grund-Blatt); die Rückfrage vor dem Abschließen nennt die Folgen. Fokus beim Öffnen hinein, Escape und
// „Zurück“ schließen, Tab bleibt im Blatt. Beide haben den Tipp-Schutz der übrigen Blätter: ein Doppeltipp, der das
// Blatt öffnet, löst darin nichts aus. Die Rückfrage zum Abschließen fokussiert „Zurück“, die harmlose Wahl.

export type EndChoiceKind = 'done' | 'unpaid' | 'cancel';

export function EndChoiceSheet({
  order,
  timezone,
  onChoose,
  onBack,
}: {
  readonly order: ClosingOpenOrder;
  readonly timezone: string;
  readonly onChoose: (kind: EndChoiceKind) => void;
  readonly onBack: () => void;
}) {
  const titleId = useId();
  const howId = useId();
  const firstRef = useRef<HTMLButtonElement>(null);
  const guard = useSheetTapGuard();
  const tap = (action: () => void) => (event: MouseEvent) => {
    if (guard.counts(event)) action();
  };
  const { close } = useUnsavedGuard({ dirty: false, onClose: onBack });
  useEffect(() => {
    firstRef.current?.focus();
  }, []);
  const choices: readonly (readonly [EndChoiceKind, string])[] = [
    ['done', ADVANCE_ACTION[order.order_type].label],
    ['unpaid', UNPAID_ACTION_LABEL[order.order_type]],
    ['cancel', 'Storniert'],
  ];
  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={tap(close)}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Fokus-Einschluss und Tipp-Schutz */}
      <aside
        className="sheet sheet--line"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetReasonScope>
          <SheetHeadRow>
            <h2 id={titleId}>Bestellung {order.order_number} beenden</h2>
            <button type="button" className="btn sheet__close" onClick={tap(close)}>
              Zurück
            </button>
          </SheetHeadRow>
          <p className="cancel__what">
            <b>{order.contact_name ?? 'Gast ohne Namen'}</b>
            {` · ${ORDER_TYPE_LABEL[order.order_type]} · Eingang ${formatClock(order.received_at, timezone)}`}
          </p>
          <div className="endsheet">
            <h3 className="form__title" id={howId}>
              Wie ist sie ausgegangen?
            </h3>
            <div className="seg" role="group" aria-labelledby={howId}>
              {choices.map(([kind, label], index) => (
                <button
                  key={kind}
                  ref={index === 0 ? firstRef : undefined}
                  type="button"
                  className="btn"
                  onClick={tap(() => onChoose(kind))}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </SheetReasonScope>
      </aside>
    </>
  );
}

// Grund-Blatt der Annahme; hier fragt es nach, bevor ein gewählter Grund verloren geht.
export function EndReasonSheet(props: Omit<CancelSheetProps, 'asking' | 'onChosen'>) {
  const [chosen, setChosen] = useState(false);
  const unsaved = useUnsavedGuard({ dirty: chosen, saving: props.busy, onClose: props.onBack });
  return (
    <>
      <CancelSheet
        {...props}
        onBack={unsaved.close}
        asking={unsaved.asking}
        onChosen={() => setChosen(true)}
      />
      {unsaved.question}
    </>
  );
}

// Rückfrage der Annahme ohne Eingabe; die Zurück-Taste bricht sie ab.
export function EndConfirmDialog(props: ConfirmAdvanceDialogProps) {
  useOwnerSheetEntry(true, props.onCancel);
  return <ConfirmAdvanceDialog {...props} />;
}

function CloseDaySheetBody({
  dayLabel,
  isToday,
  openUntil,
  busy,
  blockedReason,
  onConfirm,
  onBack,
}: {
  readonly dayLabel: string;
  // Wieder öffnen lässt sich nur der laufende Geschäftstag (ADR 0082).
  readonly isToday: boolean;
  // Laut Öffnungszeiten ist noch bis dahin geöffnet; `null`: nicht.
  readonly openUntil: string | null;
  readonly busy: boolean;
  // Fällt die Verbindung weg, während die Rückfrage offen ist: Abschließen bleibt antippbar, sagt aber warum nicht.
  readonly blockedReason: string | null;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const whyId = useId();
  const blockedBy = useBlockedReasonId(blockedReason, whyId);
  const backRef = useRef<HTMLButtonElement>(null);
  const guard = useSheetTapGuard();
  const tap = (action: () => void) => (event: MouseEvent) => {
    if (guard.counts(event)) action();
  };
  const { close } = useUnsavedGuard({ dirty: false, onClose: onBack });
  useEffect(() => {
    backRef.current?.focus();
  }, []);
  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={tap(close)}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Fokus-Einschluss und Tipp-Schutz */}
      <aside
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetHeadRow>
          <h2 id={titleId}>{`${dayLabel} abschließen?`}</h2>
          <button ref={backRef} type="button" className="btn sheet__close" onClick={tap(close)}>
            Zurück
          </button>
        </SheetHeadRow>
        <div id={textId}>
          {openUntil === null ? null : (
            <div className="note note--warning">
              <AlertIcon />
              <div>
                <b>{`Laut Öffnungszeiten ist noch bis ${openUntil} geöffnet.`}</b>
              </div>
            </div>
          )}
          <p>Danach gilt für diesen Tag:</p>
          <ul className="consequences">
            <li>Erledigte Bestellungen lassen sich nicht mehr stornieren.</li>
            <li>
              Neue Bestellungen sind für diesen Tag nicht mehr möglich, auch nicht über die KI am
              Telefon.
            </li>
            <li>Kulanz läuft außerhalb von flovu.</li>
            <li>
              {isToday
                ? 'Aus Versehen? Solange der Geschäftstag läuft, kannst du ihn wieder öffnen.'
                : 'Ein vergangener Tag lässt sich danach nicht wieder öffnen.'}
            </li>
          </ul>
        </div>
        <div className="sheet__actions">
          <BlockedLine why={blockedReason} id={whyId} />
          <button
            type="button"
            className="btn btn--primary btn--big"
            aria-busy={busy}
            aria-disabled={blockedReason === null ? undefined : true}
            aria-describedby={blockedBy}
            onClick={tap(onConfirm)}
          >
            <TickIcon />
            Tag abschließen
          </button>
        </div>
      </aside>
    </>
  );
}

// Der Grund der Sperre im Kopf gilt für das ganze Blatt, auch für die Verweise, die der Rumpf ausrechnet.
export function CloseDaySheet(props: ComponentProps<typeof CloseDaySheetBody>) {
  return (
    <SheetReasonScope>
      <CloseDaySheetBody {...props} />
    </SheetReasonScope>
  );
}
