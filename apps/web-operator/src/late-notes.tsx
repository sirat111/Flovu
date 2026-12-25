import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ErrorIcon, WarningIcon } from './icons';
import { renderKeepingFocus } from './keep-focus';
import type { LateFailure, PageHooks } from './page-hooks';
import { Link, usePathname } from './router';
import { combined, usePart } from './unsaved-input';

// Wer ein Formular während des Speicherns verlässt, sieht dessen Meldung nicht mehr. Schlägt das Speichern fehl, steht es
// deshalb über der Seite, auf der er inzwischen ist, und bleibt dort über jeden Seitenwechsel, bis er es schließt. Endet
// vorher die Sitzung, sagt es die Anmelde-Seite.

export interface LateNotes {
  readonly notes: readonly LateFailure[];
  readonly add: (note: LateFailure) => void;
  readonly close: (note: LateFailure) => void;
  readonly newAttempt: PageHooks['newAttempt'];
}

const same = (a: LateFailure, b: LateFailure): boolean =>
  a.link.to === b.link.to && a.title === b.title;

export function useLateNotes(shout: (text: string) => void, focusHeading: () => void): LateNotes {
  const [notes, setNotes] = useState<readonly LateFailure[]>([]);
  usePart(() => ({ typed: false, fate: combined(notes.map(({ input }) => input)) }));
  const add = useCallback(
    (note: LateFailure): void => {
      // Dieselbe Meldung zum selben Ziel steht nur einmal da; eine andere sagt etwas Eigenes und verdrängt sie nicht.
      setNotes((current) => [...current.filter((other) => !same(other, note)), note]);
      shout(`${note.title} ${note.text}`);
    },
    [shout],
  );
  const close = useCallback(
    (note: LateFailure): void => {
      setNotes((current) => current.filter((other) => other !== note));
      // Der Knopf verschwindet mit der Meldung.
      focusHeading();
    },
    [focusHeading],
  );
  const standing = useRef(notes);
  useLayoutEffect(() => {
    standing.current = notes;
  }, [notes]);
  const newAttempt = useCallback(
    (to: string) => {
      // Ein unklarer Versuch bleibt unklar. Was erst später scheitert, gehört zu einem anderen Versuch.
      const settled = standing.current.filter(
        ({ link, input }) => link.to === to && input === 'lost',
      );
      return (): void =>
        renderKeepingFocus(
          () => setNotes((current) => current.filter((note) => !settled.includes(note))),
          focusHeading,
        );
    },
    [focusHeading],
  );
  return { notes, add, close, newAttempt };
}

// Keine Live-Rolle: Vorgelesen wird die Meldung über die dauerhafte Region der App.
export function LateNoteList({ late }: { readonly late: LateNotes }) {
  const path = usePathname();
  if (late.notes.length === 0) return null;
  return (
    <section className="notes" aria-label="Meldungen">
      {late.notes.map((note) => (
        <div
          key={`${note.link.to} ${note.title}`}
          className={`note ${note.tone === 'error' ? 'note--error' : 'note--warning'}`}
        >
          {note.tone === 'error' ? <ErrorIcon /> : <WarningIcon />}
          <div>
            <b>{note.title}</b>
            <span>{note.text}</span>
          </div>
          <div className="note__acts">
            {note.link.to === path ? null : (
              <Link className="btn" to={note.link.to}>
                {note.link.text}
              </Link>
            )}
            <button type="button" className="btn" onClick={() => late.close(note)}>
              Schließen
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
