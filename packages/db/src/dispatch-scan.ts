import { sql } from 'drizzle-orm';
import { runInTransaction } from './pool.js';

// Tenant-agnostischer Rundblick des Verteilers (ADR 0056): welche Tenants offene Outbox-Zeilen
// haben. Ohne Rolle mit erhoehten Rechten — die Policy `dispatch_scan` (Migration 0035) gibt bei
// transaktionslokal gesetztem `app.dispatch_scan` nur offene Zeilen zum Lesen frei, und nur solange
// kein Tenant gesetzt ist. Gelesen wird ausschliesslich die Kennung; die eigentliche Arbeit laeuft
// danach je Tenant unter `withTenant`.

type TenantRow = { tenant_id: string };

// Eigene kurze Transaktion, damit der Scan-Wert mit ihr verfaellt und keine Pool-Verbindung ihn
// weitertraegt. `app.tenant_id` wird nie gesetzt.
export async function listTenantsWithPendingDispatch(): Promise<readonly string[]> {
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.dispatch_scan', 'on', true)`);
    const res = await tx.execute<TenantRow>(sql`
      select distinct tenant_id from event_dispatch
      where status = 'pending'
      order by tenant_id
    `);
    return res.rows.map((row) => row.tenant_id);
  });
}
