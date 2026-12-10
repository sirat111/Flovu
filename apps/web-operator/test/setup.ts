// Ohne @testing-library/jest-dom: nach jedem Test den jsdom-Baum, die Browser-Speicher und nachgestellte Globale
// abbauen, damit sich Tests nicht überlagern.
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Obergrenze für findBy/waitFor unter Last (volle Prüfkette); gelingt die Erwartung früher, endet das Warten sofort.
configure({ asyncUtilTimeout: 3_000 });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});
