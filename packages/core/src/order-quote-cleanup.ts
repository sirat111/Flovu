import { listTenantIds, withTenant } from '@fluvo/db';
import type { Clock } from './deps.js';
import { classifyHandlerError, type HandlerErrorClass } from './dispatch-failure-class.js';
import { deleteExpiredOrderQuotes } from './saved-quotes.js';

// Aufraeum-Takt der Angebote (ADR 0070, Abschnitt „Loeschweg“, Weg a): je Restaurant eine `withTenant`-Transaktion, die
// nur abgelaufene Angebote loescht, nach dem Muster der Loeschfrist-Durchsicht. Ein scheiterndes Restaurant haelt die
// uebrigen nicht auf; nach dem Durchlauf wird es geworfen, damit der Aufrufer es meldet. Die Uhr wird hereingereicht und
// einmal je Durchlauf gelesen.

export interface OrderQuoteCleanupDeps extends Clock {
  // Vorgabe: alle Restaurants (`listTenantIds`).
  readonly listTenants?: () => Promise<readonly string[]>;
}

export interface OrderQuoteCleanupSummary {
  // Durchgesehene Restaurants, auch die gescheiterten.
  readonly tenants: number;
  readonly deleted: number;
}

// Ein Restaurant, fuer das das Aufraeumen scheiterte: nur ID, Klasse und hoechstens SQLSTATE.
export type OrderQuoteCleanupTenantFailure = { readonly tenantId: string } & HandlerErrorClass;

// Die rohen Fehler nur fuer den Aufrufer, nie ins Log. Ohne Parameter-Properties: Node fuehrt den Kern auch per
// Typ-Entfernung aus.
export class OrderQuoteCleanupError extends AggregateError {
  readonly summary: OrderQuoteCleanupSummary;
  readonly tenantFailures: readonly OrderQuoteCleanupTenantFailure[];
  constructor(
    errors: readonly unknown[],
    summary: OrderQuoteCleanupSummary,
    tenantFailures: readonly OrderQuoteCleanupTenantFailure[],
  ) {
    super(errors, 'runOrderQuoteCleanup: tenant pass failed');
    this.name = 'OrderQuoteCleanupError';
    this.summary = summary;
    this.tenantFailures = tenantFailures;
  }
}

export async function runOrderQuoteCleanup(
  deps: OrderQuoteCleanupDeps,
): Promise<OrderQuoteCleanupSummary> {
  const at = deps.now();
  const listTenants = deps.listTenants ?? listTenantIds;
  const tenantIds = await listTenants();
  let deleted = 0;
  const tenantErrors: unknown[] = [];
  const tenantFailures: OrderQuoteCleanupTenantFailure[] = [];
  for (const tenantId of tenantIds) {
    try {
      const result = await withTenant(tenantId, (tx) =>
        deleteExpiredOrderQuotes(tx, { now: () => at }),
      );
      deleted += result.deleted;
    } catch (error) {
      tenantErrors.push(error);
      tenantFailures.push({ tenantId, ...classifyHandlerError(error) });
    }
  }
  const summary: OrderQuoteCleanupSummary = { tenants: tenantIds.length, deleted };
  if (tenantFailures.length > 0) {
    throw new OrderQuoteCleanupError(tenantErrors, summary, tenantFailures);
  }
  return summary;
}
