import { useEffect, useLayoutEffect, useRef } from 'react';

// Meldung mit „Rückgängig“ nach „Erledigt“ (Baustein Toast): Am Server gilt Erledigt endgültig (ADR 0074 B4), deshalb
// geht es erst nach der Frist hinaus. Steht der Tastatur-Fokus auf „Rückgängig“, wartet die Frist (WCAG 2.2.1); nach
// einem Tipp mit dem Finger läuft sie. Den Text sagt die Ansage-Region der Hülle.

export const CALLBACK_UNDO_MS = 5000;
const FOCUS_RECHECK_MS = 1000;

export interface CallbackUndoProps {
  readonly onUndo: () => void;
  readonly onExpired: () => void;
  // Die Meldung geht; `true`, wenn der Fokus auf ihr stand und einen neuen Platz braucht.
  readonly onGone: (hadFocus: boolean) => void;
}

export function CallbackUndo({ onUndo, onExpired, onGone }: CallbackUndoProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const onExpiredRef = useRef(onExpired);
  const onGoneRef = useRef(onGone);
  useLayoutEffect(() => {
    onExpiredRef.current = onExpired;
    onGoneRef.current = onGone;
  });

  // Aufgeräumt wird im Layout-Effekt: Dann steht der Knopf noch im Baum, und sein Fokus ist noch abzulesen.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    const gone = onGoneRef;
    button?.focus();
    return () => gone.current(button !== null && document.activeElement === button);
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const expire = () => {
      const button = buttonRef.current;
      if (button !== null && document.activeElement === button && button.matches(':focus-visible'))
        timer = setTimeout(expire, FOCUS_RECHECK_MS);
      else onExpiredRef.current();
    };
    timer = setTimeout(expire, CALLBACK_UNDO_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="toast toast--undo">
      <span aria-hidden="true">Rückruf erledigt.</span>
      <button
        ref={buttonRef}
        type="button"
        className="btn toast__undo"
        // Eine auf „Erledigt“ gehaltene Enter-Taste nähme es sonst gleich wieder zurück.
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.repeat) event.preventDefault();
        }}
        onClick={onUndo}
      >
        Rückgängig<span className="visually-hidden">: Rückruf wieder öffnen</span>
      </button>
    </div>
  );
}
