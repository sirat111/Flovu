import { sql, withTenant, type Tx } from '@fluvo/db';
import type {
  VoiceCallEnded,
  VoiceCallRecordResult,
  VoiceCallStarted,
  VoiceProviderName,
} from '@fluvo/schemas';

// Anrufe in `voice_calls` festhalten, je in einer eigenen Transaktion unter dem Tenant, dem der Agent gehoert. Ohne
// Rufnummer und ohne Transkript. Idempotent: Derselbe Beginn zweimal legt eine Zeile an, dasselbe Ende zweimal aendert
// nur beim ersten Mal, und ein Ende vor dem Beginn geht auch; fehlte dem Ende der Beginn, traegt ein spaeter Beginn ihn
// einmal nach. Eine Anruf-ID, die schon einem anderen Restaurant gehoert,
// ergibt `foreign_call` und aendert nichts.
//
// Die Anruf-ID ist ueber alle Restaurants eindeutig (Migration 0050). `on conflict do nothing` legt deshalb nie eine
// zweite Zeile an, auch nicht neben einer fremden, unsichtbaren; ob die vorhandene Zeile die eigene ist, zeigt danach
// eine Abfrage unter dem eigenen Tenant.

const RECORDED: VoiceCallRecordResult = { ok: true, status: 'recorded' };
const DUPLICATE: VoiceCallRecordResult = { ok: true, status: 'duplicate' };
const FOREIGN: VoiceCallRecordResult = { ok: false, error: 'foreign_call' };

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

function timestamp(at: Date | null): string | null {
  return at === null ? null : at.toISOString();
}

// Nach einem Schreibversuch, der nichts aenderte: die eigene Zeile gibt es schon, oder die Anruf-ID ist fremd.
async function unchanged(
  tx: Tx,
  provider: VoiceProviderName,
  callId: string,
): Promise<VoiceCallRecordResult> {
  const own = await tx.execute(
    sql`select 1 from voice_calls
         where tenant_id = ${TENANT} and provider = ${provider} and provider_call_id = ${callId}`,
  );
  return own.rows.length > 0 ? DUPLICATE : FOREIGN;
}

export async function recordCallStarted(
  tenantId: string,
  event: VoiceCallStarted,
): Promise<VoiceCallRecordResult> {
  return withTenant(tenantId, async (tx) => {
    const inserted = await tx.execute(
      sql`insert into voice_calls (tenant_id, provider, provider_call_id, started_at)
          values (${TENANT}, ${event.provider}, ${event.provider_call_id},
                  ${timestamp(event.started_at)}::timestamptz)
          on conflict (provider, provider_call_id) do nothing
          returning id`,
    );
    if (inserted.rows.length > 0) return RECORDED;
    // Kam das Ende ohne Beginn zuerst, traegt der Beginn ihn nach, aber nur, solange er fehlt.
    const filled = await tx.execute(
      sql`update voice_calls
             set started_at = ${timestamp(event.started_at)}::timestamptz
           where tenant_id = ${TENANT} and provider = ${event.provider}
             and provider_call_id = ${event.provider_call_id} and started_at is null
          returning id`,
    );
    if (filled.rows.length > 0) return RECORDED;
    return unchanged(tx, event.provider, event.provider_call_id);
  });
}

export async function recordCallEnded(
  tenantId: string,
  event: VoiceCallEnded,
): Promise<VoiceCallRecordResult> {
  return withTenant(tenantId, async (tx) => {
    const inserted = await tx.execute(
      sql`insert into voice_calls
            (tenant_id, provider, provider_call_id, started_at, ended_at, duration_seconds)
          values (${TENANT}, ${event.provider}, ${event.provider_call_id},
                  ${timestamp(event.started_at)}::timestamptz, ${timestamp(event.ended_at)}::timestamptz,
                  ${event.duration_seconds})
          on conflict (provider, provider_call_id) do nothing
          returning id`,
    );
    if (inserted.rows.length > 0) return RECORDED;
    // Nur ein noch nicht beendeter eigener Anruf: Ein zweites Ende aendert nichts.
    const ended = await tx.execute(
      sql`update voice_calls
             set ended_at = ${timestamp(event.ended_at)}::timestamptz,
                 duration_seconds = ${event.duration_seconds}
           where tenant_id = ${TENANT} and provider = ${event.provider}
             and provider_call_id = ${event.provider_call_id} and ended_at is null
          returning id`,
    );
    if (ended.rows.length > 0) return RECORDED;
    return unchanged(tx, event.provider, event.provider_call_id);
  });
}
