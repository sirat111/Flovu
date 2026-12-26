import { createContext, useContext } from 'react';
import type { Question } from './leave-question';
import type { RefusedFate } from './unsaved-input';

// Was eine Seite von der Hülle braucht, ohne sie zu kennen: Ansagen für Vorleser (höflich und dringend) und die
// Meldung, dass der Server die Sitzung nicht mehr kennt. Sichtbare Meldungen tragen selbst keine Live-Rolle (siehe
// `announcer.tsx`).
export interface PageHooks {
  // Führt aus, was Getipptes verwirft, etwa „Abbrechen“; ist etwas geändert, erst nach der Rückfrage. Für Links braucht es
  // das nicht: Vor jedem Seitenwechsel fragt die App von selbst.
  readonly leave: (changed: boolean, run: () => void) => void;
  // Eigene Rückfrage der Seite, etwa vor dem Senden: `run` läuft erst nach dem Ja.
  readonly ask: (question: Question, run: () => void) => void;
  // Höflich: etwa wenn Felder erscheinen oder verschwinden.
  readonly say: (text: string) => void;
  readonly shout: (text: string) => void;
  // `refused`: Der Server hat gerade ein Speichern abgewiesen. Sonst schließt die App aus dem, was auf der Seite steht.
  readonly sessionLost: (refused?: RefusedFate) => void;
  // Ein Speichern ist fehlgeschlagen, nachdem die Person das Formular verlassen hat: sichtbar und angesagt.
  readonly lateFailure: (failure: LateFailure) => void;
  // Beim Absenden zu rufen; `to` zeigt, was gespeichert wird. Die Rückgabe, nach dem Gelingen gerufen, nimmt die Meldungen
  // weg, die beim Absenden schon sagten, dort sei nichts angelegt: Sie stünden sonst über der neuen Fassung.
  readonly newAttempt: (to: string) => () => void;
  // Setzt den Fokus auf die Hauptüberschrift der Seite, etwa wenn das fokussierte Bedienelement verschwindet.
  readonly focusHeading: () => void;
}

export interface LateFailure {
  readonly tone: 'error' | 'warning';
  readonly input: RefusedFate;
  readonly title: string;
  readonly text: string;
  // Wo der Stand nachzusehen ist.
  readonly link: { readonly to: string; readonly text: string };
}

const NOTHING: PageHooks = {
  leave: (_changed, run) => run(),
  ask: (_question, run) => run(),
  say: () => undefined,
  shout: () => undefined,
  sessionLost: () => undefined,
  lateFailure: () => undefined,
  newAttempt: () => () => undefined,
  focusHeading: () => undefined,
};

export const PageHooksContext = createContext<PageHooks>(NOTHING);

export function usePageHooks(): PageHooks {
  return useContext(PageHooksContext);
}
