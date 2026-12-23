import { createContext, useContext } from 'react';

// Was eine Seite von der Hülle braucht, ohne sie zu kennen: Ansagen für Vorleser (höflich und dringend) und die
// Meldung, dass der Server die Sitzung nicht mehr kennt. Sichtbare Meldungen tragen selbst keine Live-Rolle (siehe
// `announcer.tsx`).
export interface PageHooks {
  // Höflich: etwa wenn Felder erscheinen oder verschwinden.
  readonly say: (text: string) => void;
  readonly shout: (text: string) => void;
  readonly sessionLost: () => void;
  // Setzt den Fokus auf die Hauptüberschrift der Seite, etwa wenn das fokussierte Bedienelement verschwindet.
  readonly focusHeading: () => void;
}

const NOTHING: PageHooks = {
  say: () => undefined,
  shout: () => undefined,
  sessionLost: () => undefined,
  focusHeading: () => undefined,
};

export const PageHooksContext = createContext<PageHooks>(NOTHING);

export function usePageHooks(): PageHooks {
  return useContext(PageHooksContext);
}
