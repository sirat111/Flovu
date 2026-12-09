// Gegenprobe-Fixture: eine Datei in packages/db außerhalb von src/operator/ und test/, die den
// Betreiber-Zugang weiterreicht. So käme er über einen zweiten Eingang aus dem Paket heraus. Die Regel
// `operator-db-unreachable-outside-operator-code` muss ihn melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
export { withOperator } from '../../src/operator/index.js';
