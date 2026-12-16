import { sql } from 'drizzle-orm';
import { runInTransaction } from './pool.js';

// Rundblick der Loeschfrist-Durchsicht (ADR 0066 Abschnitt 6): welche Restaurants es gibt. Ohne Rolle mit erhoehten
// Rechten — die Policy `retention_scan` (Migration 0049) gibt bei transaktionslokal gesetztem `app.retention_scan` die
// Zeilen von `tenants` zum Lesen frei, und nur solange kein Tenant gesetzt ist. Gelesen wird ausschliesslich die
// Kennung; die eigentliche Arbeit laeuft danach je Restaurant unter `withTenant`.

type TenantRow = { id: string };

// Eigene kurze Transaktion, damit der Schalter mit ihr verfaellt und keine Pool-Verbindung ihn weitertraegt.
// `app.tenant_id` wird nie gesetzt.
export async function listTenantsForRetention(): Promise<readonly string[]> {
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.retention_scan', 'on', true)`);
    const res = await tx.execute<TenantRow>(sql`select id from tenants order by id`);
    return res.rows.map((row) => row.id);
  });
}

// Neutraler Rundblick fuer jeden Takt, der alle Restaurants einzeln unter `withTenant` durchgeht: heute der
// Waechter-Takt des Drucks (`apps/api/src/print-watch-pass.ts`) und der Takt des Notdrucks im Druck-Modul. Er nutzt bewusst dieselbe Lese-Policy
// `retention_scan` wie die Loeschfrist-Durchsicht (Migration 0049, ADR 0060 Nachtrag): Sie gibt nur die Kennungen von
// `tenants` frei, nichts sonst; eine zweite Policy mit derselben Wirkung braeuchte eine eigene Migration ohne Gewinn.
// Aendert sich die Freigabe der Loeschfrist, aendert sie sich fuer alle Nutzer dieses Wrappers.
export function listTenantIds(): Promise<readonly string[]> {
  return listTenantsForRetention();
}
