// Gegenprobe-Fixture: Stellvertreter der Test-Verbindung als `fluvo_operator` (test/helpers/operator-client.ts).
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
export const connectOperator = (): string => 'erfunden';
