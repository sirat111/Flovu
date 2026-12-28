// VERBOTEN (Gegenprobe für test/module-boundary.test.ts): Die Website importiert @fluvo/core. Sie holt die Karte per
// `fetch` von der API; der Kern zieht die Datenbank herein (ADR 0078 Punkt 1, ADR 0020).
import { businessDateFor } from '@fluvo/core';

export const forbiddenValue = `site darf das nicht: ${businessDateFor.name}`;
