import { useState, type RefObject } from 'react';
import { NoteIcon } from '../icons';

// Meldung, die stehen bleibt, bis sie geschlossen wird (Baustein Hinweis, `note--warning`): Was die Küche wissen muss,
// etwa dass ein stornierter Bon schon gedruckt ist. Sie steht als eigene Zeile der Seite, nicht als Toast — spätere
// Toasts ersetzen sie nicht, und sie liegt nie über den Knöpfen eines Blatts. Angesagt wird nur ihr Text, beim
// Erscheinen. Nach dem Schließen geht der Fokus auf `focusAfter`, damit er nicht mit dem Knopf verschwindet.

export interface StandingText {
  // Eine neue ID baut die Zeile neu auf; so wird auch ein gleicher Text erneut angesagt.
  readonly id: number;
  readonly text: string;
}

export function StandingNote({
  message,
  onClose,
  focusAfter,
}: {
  readonly message: StandingText | null;
  readonly onClose: () => void;
  readonly focusAfter: RefObject<HTMLElement | null>;
}) {
  if (message === null) return null;
  return (
    <div className="notes">
      <div key={message.id} className="note note--warning">
        <NoteIcon />
        <div role="alert">
          <b>{message.text}</b>
        </div>
        <div className="note__acts">
          <button
            type="button"
            className="btn"
            aria-label="Meldung schließen"
            onClick={() => {
              onClose();
              focusAfter.current?.focus();
            }}
          >
            Schließen
          </button>
        </div>
      </div>
    </div>
  );
}

// Zustand und Zeile zusammen, für Seiten ohne eigene Befehls-Sperre.
export function useStandingNote(focusAfter: RefObject<HTMLElement | null>) {
  const [message, setMessage] = useState<StandingText | null>(null);
  const note = (
    <StandingNote message={message} onClose={() => setMessage(null)} focusAfter={focusAfter} />
  );
  return { set: setMessage, note };
}
