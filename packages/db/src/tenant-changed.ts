import { sql } from 'drizzle-orm';
import type { Tx } from './pool-core.js';

// „Im Restaurant hat sich etwas geaendert“ fuer die Live-Meldung (ADR 0076 Punkt 3). Laeuft in der Transaktion der
// Aenderung: Das Signal kommt erst nach dem Commit an, verfaellt beim Rollback, und mehrere in einer Transaktion werden
// eines. NOTIFY umgeht RLS, jede lauschende Verbindung bekaeme die Nutzlast: Sie traegt deshalb nur die Kennung des
// Restaurants, und `tenant-signals.ts` verteilt streng danach.
export const TENANT_CHANGED_CHANNEL = 'tenant_changed';

export async function notifyTenantChanged(tx: Tx): Promise<void> {
  await tx.execute(
    sql`select pg_notify(${TENANT_CHANGED_CHANNEL}, current_setting('app.tenant_id'))`,
  );
}
