import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from 'react';
import { keepFocusInside } from '../focus-trap';
import { useSheetTapGuard } from './use-sheet-tap-guard';

// Rückfrage als modales Blatt (Prototyp annahme-bestellung, `emptySheet`/`confirmSheet`): „Trotzdem
// anlegen“ bei fehlenden Angaben, „… verwerfen?“ vor dem Verwerfen. `primary` sagt, welcher Knopf die
// große Haupthandlung ist (beim Verwerfen einer änderbaren Eingabe „Weiter aufnehmen“, wie im Prototyp
// `confirmSheet`); der andere steht klein darunter. Fokus beim Öffnen auf der
// Überschrift — so sagt der Vorleser die Frage an, und ein wiederholtes Enter löst nichts aus. Tab kreist
// im Blatt, der Rest der Seite ist inert. Escape und der zweite Knopf schließen es ohne Wirkung. Der
// Schleier ist nur Fläche zum Antippen. Hat der zweite Knopf eine eigene Wirkung (beim Mindestbestellwert
// „Artikel ergänzen“), schließen Escape und Schleier über `onDismiss` nur das Blatt.
//
// Tipp-Schutz für Knöpfe und Schleier: `useSheetTapGuard`.

export function ConfirmSheet({
  title,
  children,
  confirmLabel,
  backLabel,
  onConfirm,
  onBack,
  onDismiss,
  primary = 'confirm',
}: {
  readonly title: string;
  // Beschreibung des Blatts (Liste der fehlenden Angaben oder ein Satz).
  readonly children: ReactNode;
  readonly confirmLabel: string;
  readonly backLabel: string;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
  // Escape und Schleier; ohne Angabe wie der zweite Knopf.
  readonly onDismiss?: () => void;
  readonly primary?: 'confirm' | 'back';
}) {
  const titleId = useId();
  const bodyId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onBackRef = useRef(onBack);
  const onDismissRef = useRef(onDismiss ?? onBack);
  useEffect(() => {
    onBackRef.current = onBack;
    onDismissRef.current = onDismiss ?? onBack;
  }, [onBack, onDismiss]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const { onPointerDown: touch, counts } = useSheetTapGuard();
  const onPrimary = (event: MouseEvent) => {
    if (!counts(event)) return;
    if (primary === 'confirm') onConfirm();
    else onBackRef.current();
  };
  const onSecondary = (event: MouseEvent) => {
    if (!counts(event)) return;
    if (primary === 'confirm') onBackRef.current();
    else onConfirm();
  };
  const onScrim = (event: MouseEvent) => {
    if (counts(event)) onDismissRef.current();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismissRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <div className="scrim" aria-hidden="true" onPointerDown={touch} onClick={onScrim} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={keepFocusInside}
        onPointerDown={touch}
      >
        <div className="sheet__head">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {title}
          </h2>
        </div>
        <div id={bodyId}>{children}</div>
        <div className="sheet__actions">
          <button type="button" className="btn btn--primary btn--big" onClick={onPrimary}>
            {primary === 'confirm' ? confirmLabel : backLabel}
          </button>
          <div className="secondary">
            <button type="button" className="btn" onClick={onSecondary}>
              {primary === 'confirm' ? backLabel : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
