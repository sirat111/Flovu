import { useEffect, useRef } from 'react';
import { Brand, ErrorIcon } from './icons';

// Seite, solange beim Start noch keine Antwort zur Sitzung da ist, und wenn der Server nichts Verlässliches gesagt
// hat. Beide Zustände teilen eine Seite, damit die Überschrift beim erneuten Versuch dieselbe bleibt und der Fokus
// nicht verloren geht.
export function StartStatusPage({
  unreachable,
  focusHeading,
  onRetry,
}: {
  readonly unreachable: boolean;
  readonly focusHeading: boolean;
  readonly onRetry: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusHeading) headingRef.current?.focus();
  }, [focusHeading]);

  return (
    <main className="op-signin" aria-busy={unreachable ? undefined : true}>
      <header className="op-signin__head">
        <Brand />
        <h1 ref={headingRef} tabIndex={-1}>
          Betreiber-Bereich
        </h1>
        {unreachable ? null : <p className="op-signin__sub">Wird geprüft …</p>}
      </header>
      {unreachable ? (
        <>
          <div className="notes">
            <div className="note note--error op-error">
              <ErrorIcon />
              <div>
                <b>Server nicht erreichbar.</b>
                <span>Bitte später erneut versuchen.</span>
              </div>
            </div>
          </div>
          <button type="button" className="btn btn--primary btn--big op-submit" onClick={onRetry}>
            Erneut versuchen
          </button>
        </>
      ) : null}
    </main>
  );
}
