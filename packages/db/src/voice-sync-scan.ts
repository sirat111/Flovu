import { sql } from 'drizzle-orm';
import { runInTransaction } from './pool.js';

// Rundblick des Abgleich-Takts der Telefon-KI (ADR 0068 Punkt 5): welche Restaurants einen fälligen Abgleich haben.
// Ohne Rolle mit erhöhten Rechten — die Policy `voice_sync_scan` gibt bei transaktionslokal gesetztem
// `app.voice_sync_scan` die Zeilen von `voice_agent_syncs` zum Lesen frei, und nur solange kein Tenant gesetzt ist. Die
// Policy gibt zeilenweise alle Spalten frei; die Abfrage liest nur die Kennung und die Spalten, aus denen sich die
// Fälligkeit ergibt (Status, Zeiten, Vorlagen-Version, Sperre), und gibt nur die Kennung zurück. Der Abgleich selbst läuft
// danach je Restaurant unter `withTenant`.

type TenantRow = { tenant_id: string };

// Ein `pending` wartet nach der letzten Änderung diese Ruhezeit ab, aber nie länger als die Höchstwartezeit.
const QUIET = '2 minutes';
const MAX_WAIT = '15 minutes';
// Ein `synced` wird täglich lokal geprüft; ein `failed` wird täglich erinnert.
const DAILY = '24 hours';

// Höchstens `limit` Restaurants, das am längsten fällige zuerst, bei gleicher Fälligkeit nach Kennung. `templateVersion`:
// die Vorlagen-Version, nach der der Adapter heute baut; ein Stand mit älterer Version ist fällig. Ein gesetzter Rückzug
// (`next_attempt_at`) gilt in jedem Status: Vorher ist nichts fällig; ein `synced` ist zu diesem Zeitpunkt fällig, auch
// vor seiner täglichen Prüfung. Ein `failed`, das nie gemeldet wurde, ist sofort fällig, sobald sein Rückzug es zulässt.
// Eigene kurze Transaktion, damit der Schalter mit ihr verfällt und keine Pool-Verbindung ihn weiterträgt.
// `app.tenant_id` wird nie gesetzt.
export async function listTenantsWithDueVoiceSync(
  now: Date,
  templateVersion: number,
  limit: number,
): Promise<readonly string[]> {
  const at = sql`${now.toISOString()}::timestamptz`;
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.voice_sync_scan', 'on', true)`);
    const res = await tx.execute<TenantRow>(sql`
      with due as (
        select tenant_id,
               case status
                 when 'pending' then greatest(
                   case when template_version < ${templateVersion} then '-infinity'::timestamptz
                        else least(coalesce(changed_at, pending_since, updated_at) + ${QUIET}::interval,
                                   coalesce(pending_since, updated_at) + ${MAX_WAIT}::interval)
                   end,
                   coalesce(next_attempt_at, '-infinity'::timestamptz))
                 when 'synced' then
                   case when next_attempt_at is not null then next_attempt_at
                        when template_version < ${templateVersion} or checked_at is null
                          then '-infinity'::timestamptz
                        else checked_at + ${DAILY}::interval
                   end
                 else greatest(coalesce(reported_at + ${DAILY}::interval, '-infinity'::timestamptz),
                               coalesce(next_attempt_at, '-infinity'::timestamptz))
               end as due_at
          from voice_agent_syncs
         where status in ('pending', 'synced', 'failed')
           and (lease_until is null or lease_until <= ${at})
      )
      select tenant_id from due
       where due_at <= ${at}
       group by tenant_id
       order by min(due_at), tenant_id
       limit ${limit}
    `);
    return res.rows.map((row) => row.tenant_id);
  });
}

// Die veroeffentlichte Einrichtung wird taeglich beim Anbieter gegen den Soll-Stand geprueft.
const LIVE_CHECK = '24 hours';

// Rundblick des Drift-Abgleichs ueber dieselbe Lesefreigabe (`app.voice_sync_scan`): Restaurants mit einem Stand
// `synced`, dessen Fassung veroeffentlicht ist und dessen letzte Pruefung beim Anbieter fehlt oder einen Tag her ist,
// ohne gueltige Sperre und nicht nach einem Fehler bis `live_retry_at` zurueckgehalten. Hoechstens `limit`, das am
// laengsten faellige zuerst, bei gleicher Faelligkeit nach Kennung.
export async function listTenantsWithDueVoiceDrift(
  now: Date,
  limit: number,
): Promise<readonly string[]> {
  const at = sql`${now.toISOString()}::timestamptz`;
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.voice_sync_scan', 'on', true)`);
    const res = await tx.execute<TenantRow>(sql`
      select tenant_id from voice_agent_syncs
       where status = 'synced' and published_version is not null
         and (live_checked_at is null or live_checked_at + ${LIVE_CHECK}::interval <= ${at})
         and (lease_until is null or lease_until <= ${at})
         and (live_retry_at is null or live_retry_at <= ${at})
       group by tenant_id
       order by min(coalesce(live_checked_at, '-infinity'::timestamptz)), tenant_id
       limit ${limit}
    `);
    return res.rows.map((row) => row.tenant_id);
  });
}
