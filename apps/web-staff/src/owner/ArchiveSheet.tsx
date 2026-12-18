import { useEffect, useId, useRef, type MouseEvent } from 'react';
import { keepFocusInside } from '../focus-trap';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { BlockedLine, SheetReasonScope } from '../operator/write-lock';
import { SheetHeadRow } from '../SheetHead';

// Rückfrage vor „Von der Karte nehmen“ (Prototyp inhaber-speisekarte). Zurück, Escape und der Schleier führen zum
// Blatt des Gerichts zurück, ohne etwas zu ändern. Erstfokus auf „Zurück“: Ein zweites Drücken nimmt nichts weg.

export function ArchiveSheet({
  name,
  why,
  error,
  said,
  onConfirm,
  onBack,
  onBlocked,
}: {
  readonly name: string;
  readonly why: string | null;
  // Meldung des Servers nach einem Versuch, der nicht geklappt hat.
  readonly error: string | null;
  readonly said: { readonly id: number; readonly text: string } | null;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  const titleId = useId();
  const backRef = useRef<HTMLButtonElement>(null);
  const guard = useSheetTapGuard();
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  });

  useEffect(() => {
    backRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onBackRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const backTap = (event: MouseEvent) => {
    if (guard.counts(event)) onBack();
  };

  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={backTap}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
      <div
        className="sheet owner-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetReasonScope>
          <SheetHeadRow>
            <h2 id={titleId}>{`${name} von der Karte nehmen?`}</h2>
            <button type="button" className="btn sheet__close" ref={backRef} onClick={backTap}>
              Zurück
            </button>
          </SheetHeadRow>
          <div className="sheet__body">
            <ul className="consequences">
              <li>Nicht mehr bestellbar.</li>
              <li>Größen und Preise bleiben gespeichert.</li>
              <li>Wiederherstellen geht mit einem Tipp.</li>
            </ul>
          </div>
          <div className="sheet__actions">
            <BlockedLine why={why} />
            {error === null ? null : (
              <p className="blocked" role="alert">
                {error}
              </p>
            )}
            <ActButton
              label="Von der Karte nehmen"
              kind="primary"
              big
              why={why}
              focusKey="archive-yes"
              counts={guard.counts}
              onBlocked={onBlocked}
              onPress={onConfirm}
            />
          </div>
          <p className="visually-hidden" role="status">
            {said === null ? null : <span key={said.id}>{said.text}</span>}
          </p>
        </SheetReasonScope>
      </div>
    </>
  );
}
