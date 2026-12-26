// Betreiber-Eingang von `@fluvo/db` (Unterpfad `@fluvo/db/operator`, ADR 0069 A): der einzige Weg des
// Betreiber-Bereichs zur Datenbank. Erreichen duerfen ihn nur der Betreiber-Code und die Tests von packages/db (Regel
// `operator-db-unreachable-outside-operator-code` in .dependency-cruiser.cjs). Er selbst baut nur auf `pool-core.ts`, der
// TLS-Einstellung und dem Schema auf, nie auf dem Laufzeit-Pool oder `withTenant` (Regel
// `operator-code-reaches-only-allowed-db`). Was er darf, entscheidet die Datenbank ueber die Rolle
// `fluvo_operator`: keine Restaurant-Tabelle, nur die eigenen.
import { runInTransactionOn } from '../pool-core.js';
import { getOperatorPool } from './pool.js';
import { asOperatorTx, type OperatorTx } from './tx.js';

export { assertOperatorDatabaseEnv, limitOperatorPool, operatorPoolMax } from './pool.js';
export { appendOperatorAudit } from './audit.js';
export { readBillingDetails, saveBillingDetails } from './billing-details.js';
export {
  appendContractVersion,
  readContractVersions,
  type AppendContractVersionInput,
  type AppendContractVersionResult,
  type ContractReading,
} from './contract.js';
export {
  appendPriceListVersion,
  findPriceListVersionOn,
  latestPriceListVersionId,
  listPriceListVersions,
  type AppendPriceListVersionResult,
  type NewPriceListVersion,
} from './price-list.js';
export { listTenantDirectory, type TenantDirectoryListing } from './tenant-directory.js';
// Der Transaktions-Typ und der SQL-Baustein fuer Betreiber-Code, damit er beides nicht aus dem Restaurant-Weg
// `@fluvo/db` holen muss.
export type { OperatorQueryResult, OperatorTx } from './tx.js';
export { sql } from 'drizzle-orm';

// Eine Transaktion als `fluvo_operator`, ohne Restaurant-Kontext: `app.tenant_id` wird nie gesetzt.
export async function withOperator<T>(fn: (tx: OperatorTx) => Promise<T>): Promise<T> {
  return runInTransactionOn(getOperatorPool(), (tx) => fn(asOperatorTx(tx)));
}
