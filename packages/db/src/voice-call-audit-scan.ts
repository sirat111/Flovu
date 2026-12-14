import { sql } from 'drizzle-orm';
import { runInTransaction } from './pool.js';

// Rundblick des Abgleichs der Anrufe der Telefon-KI ([FEST 21]): welche Restaurants ihre Anrufliste beim Anbieter
// wieder gegen `voice_calls` abgleichen muessen. Ohne Rolle mit erhoehten Rechten — die Policies
// `voice_call_audit_scan` (Migration 0062) geben bei transaktionslokal gesetztem `app.voice_call_audit_scan` die Zeilen
// von `voice_agents` und `voice_call_audits` zum Lesen frei, und nur solange kein Tenant gesetzt ist. Gelesen werden nur
// Kennung, Widerrufszeit und Faelligkeit, zurueck geht nur die Kennung. Der Abgleich selbst laeuft danach je Restaurant
// unter `withTenant`.

type TenantRow = { tenant_id: string };

// Ein widerrufener Agent kann noch Anrufe im geprueften Zeitraum haben (hoechstens 24 Stunden zurueck); so lange zaehlt
// er mit, mit Abstand.
const REVOKED_GRACE = '2 days';

// Restaurants mit mindestens einem Agenten, der aktiv ist oder vor hoechstens 2 Tagen widerrufen wurde, und faelligem
// Abgleich: noch nie abgeglichen (keine Zeile) oder `due_at` erreicht. Hoechstens `limit`, das am laengsten faellige
// zuerst (nie abgeglichene vor allen anderen), bei gleicher Faelligkeit nach Kennung. Eigene kurze Transaktion, damit
// der Schalter mit ihr verfaellt. `app.tenant_id` wird nie gesetzt.
export async function listTenantsWithDueVoiceCallAudit(
  now: Date,
  limit: number,
): Promise<readonly string[]> {
  const at = sql`${now.toISOString()}::timestamptz`;
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.voice_call_audit_scan', 'on', true)`);
    const res = await tx.execute<TenantRow>(sql`
      with agents as (
        select distinct tenant_id
          from voice_agents
         where revoked_at is null or revoked_at > ${at} - ${REVOKED_GRACE}::interval
      )
      select agents.tenant_id
        from agents
        left join voice_call_audits audits on audits.tenant_id = agents.tenant_id
       where audits.due_at is null or audits.due_at <= ${at}
       order by coalesce(audits.due_at, '-infinity'::timestamptz), agents.tenant_id
       limit ${limit}
    `);
    return res.rows.map((row) => row.tenant_id);
  });
}
