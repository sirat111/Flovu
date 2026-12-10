// VERBOTEN (Gegenprobe für test/module-boundary.test.ts): Die Betreiber-App importiert den Betreiber-Zugang zur
// Datenbank. Den erreicht nur der Server (ADR 0069 A); im Browser gibt es keine Datenbank.
import { withOperator } from '@fluvo/db/operator';

export const forbiddenValue = `web-operator darf das nicht: ${withOperator.name}`;
