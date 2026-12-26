import { useEffect, useId, useRef } from 'react';
import { SheetAccessEnd } from '../operator/SheetAccessEnd';
import { SheetLiveNote } from '../live/SheetLiveNote';
import { BlockedSaidRegion } from './BlockedSaidRegion';
import {
  ADVANCE_ACTION,
  COMMAND_FAILURE_TEXT,
  type BlockedSaid,
  type CommandFailure,
  type OrderTarget,
} from './end-actions';

// Kurze Rückfrage vor dem Beenden: Regel 4 erlaubt nur Vorwärts-Übergänge, ein
// „Rückgängig" gibt es nicht. Eigene oberste Ebene über Übersicht und Blatt; der Aufrufer macht alles
// darunter inert. Fokus beim Öffnen auf „Abbrechen" — die harmlose Wahl —, Escape bricht ab. Scheitert
// der Aufruf an der Verbindung, bleibt die Rückfrage mit Fehlertext offen. Fällt die Verbindung weg, während
// sie offen ist, bleibt sie offen: Bestätigen ist gesperrt mit Grund, „Abbrechen“ geht. Den Tipp fängt der
// Aufrufer in `onConfirm` ab.

export interface ConfirmAdvanceDialogProps {
  readonly target: OrderTarget;
  readonly busy: boolean;
  readonly failure: CommandFailure | null;
  readonly blockedReason: string | null;
  readonly blockedSaid: BlockedSaid | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function ConfirmAdvanceDialog({
  target,
  busy,
  failure,
  blockedReason,
  blockedSaid,
  onConfirm,
  onCancel,
}: ConfirmAdvanceDialogProps) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const whyId = useId();
  const blocked = blockedReason !== null;
  const disabled = blocked || undefined;
  const why = blocked ? whyId : undefined;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const action = ADVANCE_ACTION[target.orderType];

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancelRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <div className="scrim scrim--confirm" aria-hidden="true" />
      <div className="confirm" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>
          Bestellung {target.orderNumber} als {action.past} beenden?
        </h2>
        <SheetLiveNote headingRef={headingRef} />
        <SheetAccessEnd />
        {failure !== null ? (
          <div className="confirm__error" role="alert">
            <p>{COMMAND_FAILURE_TEXT[failure]}</p>
            {failure === 'forbidden' || failure === 'key_reused' ? null : (
              <button
                type="button"
                className="btn"
                onClick={onConfirm}
                aria-busy={busy}
                aria-disabled={disabled}
                aria-describedby={why}
              >
                Erneut versuchen
              </button>
            )}
          </div>
        ) : null}
        {blocked ? (
          <p className="blocked" id={whyId}>
            {blockedReason}
          </p>
        ) : null}
        <div className="confirm__acts">
          <button ref={cancelRef} type="button" className="btn btn--big" onClick={onCancel}>
            Abbrechen
          </button>
          <button
            type="button"
            className="btn btn--primary btn--big"
            aria-busy={busy}
            aria-disabled={disabled}
            aria-describedby={why}
            onClick={onConfirm}
          >
            Ja, {action.past}
          </button>
        </div>
        <BlockedSaidRegion said={blockedSaid} />
      </div>
    </>
  );
}
