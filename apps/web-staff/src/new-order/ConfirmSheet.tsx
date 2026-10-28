import { useEffect, useId, useRef, type ReactNode } from 'react';
import { keepFocusInside } from '../focus-trap';

// Rückfrage als modales Blatt (Prototyp annahme-bestellung, `emptySheet`/`confirmSheet`): „Trotzdem
// anlegen“ bei fehlenden Angaben, „… verwerfen?“ vor dem Verwerfen. `primary` sagt, welcher Knopf die
// große Haupthandlung ist (beim Verwerfen einer änderbaren Eingabe „Weiter aufnehmen“, wie im Prototyp
// `confirmSheet`); der andere steht klein darunter. Fokus beim Öffnen auf der
// Überschrift — so sagt der Vorleser die Frage an, und ein wiederholtes Enter löst nichts aus. Tab kreist
// im Blatt, der Rest der Seite ist inert. Escape und der zweite Knopf schließen es ohne Wirkung. Der
// Schleier ist nur Fläche zum Antippen.

export function ConfirmSheet({
  title,
  children,
  confirmLabel,
  backLabel,
  onConfirm,
  onBack,
  primary = 'confirm',
}: {
  readonly title: string;
  // Beschreibung des Blatts (Liste der fehlenden Angaben oder ein Satz).
  readonly children: ReactNode;
  readonly confirmLabel: string;
  readonly backLabel: string;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
  readonly primary?: 'confirm' | 'back';
}) {
  const titleId = useId();
  const bodyId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onBackRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <div className="scrim" aria-hidden="true" onClick={() => onBackRef.current()} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab), keine eigene Bedienung */}
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={keepFocusInside}
      >
        <div className="sheet__head">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {title}
          </h2>
        </div>
        <div id={bodyId}>{children}</div>
        <div className="sheet__actions">
          <button
            type="button"
            className="btn btn--primary btn--big"
            onClick={primary === 'confirm' ? onConfirm : () => onBackRef.current()}
          >
            {primary === 'confirm' ? confirmLabel : backLabel}
          </button>
          <div className="secondary">
            <button
              type="button"
              className="btn"
              onClick={primary === 'confirm' ? () => onBackRef.current() : onConfirm}
            >
              {primary === 'confirm' ? backLabel : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
