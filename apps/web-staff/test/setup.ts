// Ohne @testing-library/jest-dom (Abhaengigkeit nicht freigegeben): nur der automatische Abbau
// des jsdom-Baums nach jedem Test, damit sich gerenderte Komponenten nicht zwischen Tests ueberlagern.
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// Obergrenze fuer findBy/waitFor: Tests, die die ganze App einhaengen, brauchen unter Volllast
// (pnpm check, CI) gelegentlich mehr als die voreingestellte Sekunde. Gelingt die Erwartung frueher,
// endet das Warten sofort; die Grenze aendert also nur, wann ein echter Fehler gemeldet wird.
configure({ asyncUtilTimeout: 3_000 });

afterEach(() => {
  cleanup();
});
