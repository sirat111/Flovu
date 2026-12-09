// Gegenprobe-Fixture: der Index der Test-Helfer (wie `@fluvo/db/testing`) erreicht über einen anderen Helfer die
// Test-Verbindung als `fluvo_operator`. So käme sie an Tests anderer Pakete. Die Regel
// `operator-client-stays-out-of-test-helpers` muss diese Datei melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
export { probe } from './seed-like.js';
