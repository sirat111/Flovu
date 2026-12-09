// Gegenprobe-Fixture: eine Datei unter test/ (nicht unter helpers/), die den Betreiber-Zugang benutzen darf wie
// die Tests von packages/db. Kein `.test.ts`, damit Vitest sie nicht als Test startet.
import { withOperator } from '../../../src/operator/index.js';

export const probe = withOperator;
