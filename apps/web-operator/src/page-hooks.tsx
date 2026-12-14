import { createContext, useContext } from 'react';

// Was eine Seite von der Hülle braucht, ohne sie zu kennen: eine dringende Ansage für Vorleser und die Meldung, dass
// der Server die Sitzung nicht mehr kennt. Sichtbare Meldungen tragen selbst keine Live-Rolle (siehe `announcer.tsx`).
export interface PageHooks {
  readonly shout: (text: string) => void;
  readonly sessionLost: () => void;
  // Setzt den Fokus auf die Hauptüberschrift der Seite, etwa wenn das fokussierte Bedienelement verschwindet.
  readonly focusHeading: () => void;
}

const NOTHING: PageHooks = {
  shout: () => undefined,
  sessionLost: () => undefined,
  focusHeading: () => undefined,
};

export const PageHooksContext = createContext<PageHooks>(NOTHING);

export function usePageHooks(): PageHooks {
  return useContext(PageHooksContext);
}
