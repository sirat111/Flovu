// VERBOTEN (Gegenprobe für test/module-boundary.test.ts): Die Betreiber-App importiert @fluvo/core. Oberflächen
// sprechen nur über @fluvo/schemas mit dem Server; der Kern zieht die Datenbank herein (ADR 0020).
import { businessDateFor } from '@fluvo/core';

export const forbiddenValue = `web-operator darf das nicht: ${businessDateFor.name}`;
