// Gegenprobe-Fixture: ein Index der Test-Helfer (wie `@fluvo/db/testing`) reicht eine Testdatei weiter, die den
// Betreiber-Zugang benutzt. So käme der Zugang über die Test-Helfer an Tests anderer Pakete. Die Regel
// `operator-db-unreachable-outside-operator-code` muss diese Datei melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
export { probe } from '../operator-probe.js';
