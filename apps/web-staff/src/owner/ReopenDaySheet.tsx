import { useEffect, useId, useRef, useState, type ComponentProps, type MouseEvent } from 'react';
import { ReopenReasonSchema, type ReopenReason } from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { BlockedLine, SheetReasonScope, useBlockedReasonId } from '../operator/write-lock';
import { SheetHeadRow } from '../SheetHead';
import { REOPEN_REASON_LABEL } from './business-day-log-text';
import { useUnsavedGuard } from './use-unsaved-guard';

// Rückfrage vor dem Wieder-Öffnen eines abgeschlossenen Tags (ADR 0082): die Folgen und ein Grund aus fester Liste, ohne
// Freitext, denn er steht dauerhaft im Protokoll. Der Fokus beginnt auf „Zurück“, der harmlosen Wahl; Tipp-Schutz und
// Rückfrage vor dem Verwerfen wie in den übrigen Blättern.

function ReopenDaySheetBody({
  dayLabel,
  busy,
  blockedReason,
  onBlocked,
  onConfirm,
  onBack,
}: {
  readonly dayLabel: string;
  readonly busy: boolean;
  // Fällt die Verbindung weg, während das Blatt offen ist: Die Wahl bleibt stehen, der Knopf sagt, warum nicht.
  readonly blockedReason: string | null;
  readonly onBlocked: (why: string) => void;
  readonly onConfirm: (reason: ReopenReason) => void;
  readonly onBack: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const reasonTitleId = useId();
  const whyId = useId();
  const [reason, setReason] = useState<ReopenReason | null>(null);
  const why = blockedReason ?? (reason === null ? 'Erst einen Grund wählen.' : null);
  const blockedBy = useBlockedReasonId(why, whyId);
  const backRef = useRef<HTMLButtonElement>(null);
  const guard = useSheetTapGuard();
  const tap = (action: () => void) => (event: MouseEvent) => {
    if (guard.counts(event)) action();
  };
  const unsaved = useUnsavedGuard({ dirty: reason !== null, saving: busy, onClose: onBack });
  useEffect(() => {
    backRef.current?.focus();
  }, []);
  const confirm = () => {
    if (why !== null) onBlocked(why);
    else if (reason !== null) onConfirm(reason);
  };
  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={tap(unsaved.close)}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Fokus-Einschluss und Tipp-Schutz */}
      <aside
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        inert={unsaved.asking}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetHeadRow>
          <h2 id={titleId}>{`${dayLabel} wieder öffnen?`}</h2>
          <button
            ref={backRef}
            type="button"
            className="btn sheet__close"
            onClick={tap(unsaved.close)}
          >
            Zurück
          </button>
        </SheetHeadRow>
        <div id={textId}>
          <p>Danach gilt für diesen Tag:</p>
          <ul className="consequences">
            <li>
              Neue Bestellungen sind in euren Öffnungszeiten wieder möglich, auch über die KI am
              Telefon.
            </li>
            <li>Erledigte Bestellungen lassen sich wieder stornieren.</li>
            <li>Den Tag schließt du später noch einmal ab.</li>
            <li>
              Der Abschluss bleibt im Protokoll stehen, das Öffnen kommt mit deinem Namen dazu.
            </li>
          </ul>
        </div>
        <div className="cancel">
          <h3 className="form__title" id={reasonTitleId}>
            Grund
          </h3>
          <div className="chips" role="group" aria-labelledby={reasonTitleId}>
            {ReopenReasonSchema.options.map((code) => (
              <button
                key={code}
                type="button"
                className="btn"
                aria-pressed={reason === code}
                onClick={tap(() => setReason(code))}
              >
                {REOPEN_REASON_LABEL[code]}
              </button>
            ))}
          </div>
        </div>
        <div className="sheet__actions">
          <BlockedLine why={why} id={whyId} />
          <button
            type="button"
            className="btn btn--primary btn--big"
            aria-busy={busy}
            aria-disabled={why === null ? undefined : true}
            aria-describedby={blockedBy}
            onClick={tap(confirm)}
          >
            Tag wieder öffnen
          </button>
        </div>
      </aside>
      {unsaved.question}
    </>
  );
}

// Der Grund der Sperre im Kopf gilt für das ganze Blatt, auch für die Verweise, die der Rumpf ausrechnet.
export function ReopenDaySheet(props: ComponentProps<typeof ReopenDaySheetBody>) {
  return (
    <SheetReasonScope>
      <ReopenDaySheetBody {...props} />
    </SheetReasonScope>
  );
}
