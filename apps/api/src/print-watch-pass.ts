import { listTenantIds, withTenant } from '@fluvo/db';
import { findOverduePrintJobs, type OverduePrintJob } from '@fluvo/module-printing';
import { sqlstateOf } from './sqlstate.js';

// Ein Durchlauf des Waechter-Takts ueber alle Restaurants: je Restaurant eine Tenant-Transaktion, die die zu lange
// wartenden Bons mit der Ursache liest. Ein scheiterndes Restaurant haelt die uebrigen nicht auf.

// So viele wartende Bons liest der Durchlauf je Restaurant hoechstens, die am laengsten wartenden zuerst, und so viele
// merkt sich der Takt je Restaurant. Mehr zu lesen braechte nichts: Was der Takt sich nicht merken kann, meldete er in
// jedem Durchlauf neu. Ein Bon darueber kommt an die Reihe, sobald aeltere gedruckt sind oder ihre Bestellung endet.
// Tausend wartende Bons eines Restaurants sind ohnehin ein Ausfall, den schon die ersten Meldungen zeigen.
export const REPORTED_JOBS_LIMIT = 1_000;

// `error`: der Fehler selbst, fuer Logzeile und Meldepunkt. Beide lesen nur Typ und Code, nie die Meldung (Regel 8).
export interface PrintWatchTenantFailure {
  readonly tenantId: string;
  readonly sqlstate?: string;
  readonly error: unknown;
}

// `tenantCount`: wie viele Restaurants der Rundblick nannte; null heisst, der Takt bewacht nichts.
export interface PrintWatchPassResult {
  readonly overdue: readonly OverduePrintJob[];
  readonly failedTenants: readonly PrintWatchTenantFailure[];
  readonly tenantCount: number;
}

export interface PrintWatchPassDeps {
  readonly now: () => Date;
  // Vorgabe: alle Restaurants (`listTenantIds`).
  readonly listTenants?: () => Promise<readonly string[]>;
}

// Ein Scheitern des Rundblicks wirft: Dann weiss der Takt von keinem Restaurant etwas und meldet den Durchlauf.
export async function runPrintWatchPass(deps: PrintWatchPassDeps): Promise<PrintWatchPassResult> {
  const now = deps.now();
  const listTenants = deps.listTenants ?? listTenantIds;
  const tenantIds = await listTenants();
  const overdue: OverduePrintJob[] = [];
  const failedTenants: PrintWatchTenantFailure[] = [];
  for (const tenantId of tenantIds) {
    try {
      const found = await withTenant(tenantId, (tx) =>
        findOverduePrintJobs(tx, tenantId, now, REPORTED_JOBS_LIMIT),
      );
      overdue.push(...found);
    } catch (error) {
      const sqlstate = sqlstateOf(error);
      failedTenants.push(
        sqlstate === undefined ? { tenantId, error } : { tenantId, sqlstate, error },
      );
    }
  }
  return { overdue, failedTenants, tenantCount: tenantIds.length };
}
