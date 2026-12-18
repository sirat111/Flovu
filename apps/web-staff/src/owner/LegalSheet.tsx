import { useEffect, useId, useRef, type MouseEvent } from 'react';
import { keepFocusInside } from '../focus-trap';
import { AlertIcon } from '../icons';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { BlockedLine, SheetReasonScope } from '../operator/write-lock';
import { SheetHeadRow } from '../SheetHead';

// Warnung vor Allergenen und Steuersatz (Prototyp inhaber-speisekarte, Zustand „Allergen-Warnung“, FA-12): nennt
// jede Änderung gegenüber dem gespeicherten Stand; erst „Änderung bestätigen“ schickt sie, mit dem Stand, den die
// Warnung gezeigt hat. Zurück, Escape und der Schleier führen ohne Änderung zum Gericht zurück. Erstfokus auf
// „Zurück“: Ein zweites Drücken bestätigt nichts.

export function LegalSheet({
  name,
  lines,
  why,
  error,
  said,
  onConfirm,
  onBack,
  onBlocked,
}: {
  readonly name: string;
  readonly lines: readonly string[];
  readonly why: string | null;
  // Meldung des Servers nach einem Versuch, der nicht geklappt hat.
  readonly error: string | null;
  readonly said: { readonly id: number; readonly text: string } | null;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  const titleId = useId();
  const textId = useId();
  const linesId = useId();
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
        // Warnung und konkrete Änderungen zusammen: Beides wird beim Öffnen vorgelesen.
        aria-describedby={`${textId} ${linesId}`}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetReasonScope>
          <SheetHeadRow>
            <h2 id={titleId}>Rechtliche Angaben ändern?</h2>
            <button type="button" className="btn sheet__close" ref={backRef} onClick={backTap}>
              Zurück
            </button>
          </SheetHeadRow>
          <div className="sheet__body">
            <div className="note note--warning" id={textId}>
              <AlertIcon />
              <div>
                <b>Du bist für diese Angaben verantwortlich</b>
                <span>Die KI nennt genau, was hier steht. Die Änderung wird protokolliert.</span>
              </div>
            </div>
            <div className="sheet__group">
              <h3>{name}</h3>
              <ul className="consequences" id={linesId}>
                {lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="sheet__actions">
            <BlockedLine why={why} />
            {error === null ? null : (
              <p className="blocked" role="alert">
                {error}
              </p>
            )}
            <ActButton
              label="Änderung bestätigen"
              kind="attention"
              big
              why={why}
              focusKey="legal-yes"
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
