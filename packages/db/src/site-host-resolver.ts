import { SiteHostSchema } from '@fluvo/schemas/site';
import { sql } from 'drizzle-orm';
import { runInTransaction } from './pool.js';

// Zuordnung eines Auftritts zu einem Restaurant ueber den vom Gast aufgerufenen Rechnernamen, bevor ein Tenant gesetzt
// ist (ADR 0078 Punkt 2). Vorbild ist `resolveVoiceAgent`: ohne Rolle mit erhoehten Rechten. Der Lookup-Modus der
// Policy auf `site_hosts` (Migration 0077) gibt bei transaktionslokal gesetztem `app.site_host_lookup` genau die Zeile
// mit diesem Namen zum Lesen frei, und nur solange kein Tenant gesetzt ist. Eigene kurze Transaktion; `app.tenant_id`
// wird nie gesetzt.

// `null` fuer unbekannt und ungueltig gleichermassen — keine Existenz-Auskunft.
export interface ResolvedSiteHost {
  readonly tenant_id: string;
}

export async function resolveTenantByHost(host: string): Promise<ResolvedSiteHost | null> {
  // Vereinheitlicht und geprueft vor der Abfrage: Was kein Rechnername ist, kann kein Auftritt sein und erreicht die
  // Datenbank nicht. Ein leerer Lookup-Wert liesse die Policy ohne Tenant laut scheitern, statt „unbekannt“ zu sagen.
  const siteHost = SiteHostSchema.safeParse(host);
  if (!siteHost.success) return null;
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.site_host_lookup', ${siteHost.data}, true)`);
    const res = await tx.execute<{ tenant_id: string }>(
      sql`select tenant_id from site_hosts where host = ${siteHost.data}`,
    );
    const row = res.rows[0];
    return row === undefined ? null : { tenant_id: row.tenant_id };
  });
}
