// Betreiber-Eingang von `@fluvo/db` (Unterpfad `@fluvo/db/operator`, ADR 0069 A): der einzige Weg des
// Betreiber-Bereichs zur Datenbank. Erreichen duerfen ihn nur der Betreiber-Code und die Tests von packages/db (Regel
// `operator-db-unreachable-outside-operator-code` in .dependency-cruiser.cjs). Er selbst baut nur auf `pool-core.ts`, der
// TLS-Einstellung und dem Schema auf, nie auf dem Laufzeit-Pool oder `withTenant` (Regel
// `operator-code-reaches-only-allowed-db`). Was er darf, entscheidet die Datenbank ueber die Rolle
// `fluvo_operator`: keine Restaurant-Tabelle, nur die eigenen.
import { type Tx, runInTransactionOn } from '../pool-core.js';
import { getOperatorPool } from './pool.js';

export { assertOperatorDatabaseEnv } from './pool.js';
export { appendOperatorAudit } from './audit.js';
// Der Transaktions-Typ fuer Betreiber-Code, damit er ihn nicht aus dem Restaurant-Weg `@fluvo/db` holen muss.
export type { Tx } from '../pool-core.js';

// Eine Transaktion als `fluvo_operator`, ohne Restaurant-Kontext: `app.tenant_id` wird nie gesetzt.
export async function withOperator<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return runInTransactionOn(getOperatorPool(), fn);
}
