// Gegenprobe-Fixture: der Betreiber-Zugang benutzt nur, was die Positivliste erlaubt (Kern-Modul ohne App-Pool,
// TLS, Schema). Die Regel `operator-code-reaches-only-allowed-db` darf diese Datei nicht melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-import-rule.test.ts` cruist sie gezielt.
import { runInTransactionOn } from '../../../../src/pool-core.js';
import { resolveDatabaseSsl } from '../../../../src/database-tls.js';
import { operatorAuditLog } from '../../../../src/schema/index.js';

export const probe = [runInTransactionOn, resolveDatabaseSsl, operatorAuditLog];
