import { countValidConversationQuotes, discardConversationQuotes } from '@fluvo/core';
import { isLockConflict, sql, withTenant, type Tx } from '@fluvo/db';
import { VoiceWebhookDecisionSchema } from '@fluvo/schemas';
import type {
  VoiceCallEnded,
  VoiceCallEndResult,
  VoiceCallRecordResult,
  VoiceCallStarted,
  VoiceProviderName,
  VoiceWebhookDecision,
} from '@fluvo/schemas';

// Anrufe in `voice_calls` festhalten, je in einer eigenen Transaktion unter dem Tenant, dem der Agent gehoert. Ohne
// Rufnummer und ohne Transkript. Idempotent: Derselbe Beginn zweimal legt eine Zeile an, dasselbe Ende zweimal aendert
// nur beim ersten Mal, und ein Ende vor dem Beginn geht auch; fehlte dem Ende der Beginn, traegt ein spaeter Beginn ihn
// einmal nach. Eine Anruf-ID, die schon einem anderen Restaurant gehoert, ergibt `foreign_call` und aendert nichts.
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

// Wie lange das Ende eines Anrufs auf eine Sperre wartet, je Wartestelle und unabhaengig von `FLOVU_LOCK_TIMEOUT_MS`:
// Retell erwartet die Antwort auf ein Ereignis binnen 10 s und schickt es sonst erneut; ein 503 `busy` muss Retell
// vorher erreichen, auch wenn mehrere Wartestellen nacheinander warten.
const CALL_END_LOCK_TIMEOUT = '2000ms';

// Das Ende festhalten und die Angebote des Gespraechs verwerfen, in einer Transaktion (ADR 0070, Loeschweg). Ein Anruf
// ohne Bestellung bekommt dabei das Ergebnis `no_order`; einer mit Bestellung behaelt `ordered` und seine Bestellung,
// gleich mit welchem Grund er endet (ADR 0069 Messvorgabe). Danach
// laesst sich aus keinem Angebot des Anrufs mehr anlegen, und ein spaeteres Ablegen findet einen beendeten Anruf. Auch
// ein zweites Ende verwirft, was noch liegt. Sperr-Reihenfolge wie beim Ablegen: erst die Zeile des Anrufs, dann das
// Gespraech. Laeuft die Sperrfrist ab oder loest PostgreSQL eine Verklemmung auf, ist das Gespraech gerade belegt
// (`busy`); nichts ist geaendert.
// Schliesst dieses Ende einen Anruf ohne Bestellung ab und verwirft dabei noch gueltige Angebote, ging womoeglich eine
// Bestellung verloren: `lost_quotes` nennt ihre Zahl. Gueltig heisst nicht ungueltig gemacht und zum Ende des Anrufs
// (`ended_at` des Anbieters) nicht abgelaufen.
export async function recordCallEndedDiscardingQuotes(
  tenantId: string,
  event: VoiceCallEnded,
): Promise<VoiceCallEndResult> {
  try {
    return await withTenant(tenantId, async (tx): Promise<VoiceCallEndResult> => {
      await limitCallEndLockWait(tx);
      const ending = await endCallDiscardingQuotes(tx, event);
      if (!ending.ok) return ending;
      return {
        ok: true,
        status: ending.recorded === 'duplicate' ? 'duplicate' : 'recorded',
        discarded: ending.discarded,
        ...(ending.lost_quotes > 0 ? { lost_quotes: ending.lost_quotes } : {}),
      };
    });
  } catch (error: unknown) {
    if (isLockConflict(error)) return { ok: false, error: 'busy' };
    throw error;
  }
}

// Die Sperrfrist des Anruf-Endes fuer den Rest dieser Transaktion.
export async function limitCallEndLockWait(tx: Tx): Promise<void> {
  await tx.execute(sql`select set_config('lock_timeout', ${CALL_END_LOCK_TIMEOUT}, true)`);
}

// Wie ein Ende festgehalten wurde. `inserted`: Es gab noch keine Zeile, der Anruf ist mit Ende angelegt. `ended`: Eine
// eigene Zeile ohne Ende hat es bekommen. `duplicate`: Sie war schon beendet, nichts geaendert.
export type CallEnding =
  | {
      readonly ok: true;
      readonly recorded: 'inserted' | 'ended' | 'duplicate';
      readonly discarded: number;
      readonly lost_quotes: number;
    }
  | { readonly ok: false; readonly error: 'foreign_call' };

// Das Ende eines Anrufs in der Transaktion des Restaurants festhalten und die Angebote des Gespraechs verwerfen, wie
// oben beschrieben; geteilt vom Ende-Ereignis und vom Abgleich der Anrufe mit der Liste des Anbieters. Eine Sperre, die
// nicht frei wird, wirft (`isLockConflict`); der Aufrufer setzt die Sperrfrist.
export async function endCallDiscardingQuotes(tx: Tx, event: VoiceCallEnded): Promise<CallEnding> {
  const recorded = await recordEnded(tx, event);
  if (recorded === 'foreign_call') return { ok: false, error: 'foreign_call' };
  const call = await lockOwnCall(tx, event.provider, event.provider_call_id);
  if (call === undefined) throw new Error('endCallDiscardingQuotes: eigener Anruf fehlt');
  const lost =
    recorded !== 'duplicate' && call.order_id === null
      ? await countValidConversationQuotes(
          tx,
          { conversation_ref: call.id },
          { now: () => event.ended_at },
        )
      : 0;
  const discarded = await discardConversationQuotes(tx, { conversation_ref: call.id });
  if (!discarded.ok) {
    throw new Error('endCallDiscardingQuotes: Kennung des Anrufs unlesbar');
  }
  return { ok: true, recorded, discarded: discarded.discarded, lost_quotes: lost };
}

async function recordEnded(
  tx: Tx,
  event: VoiceCallEnded,
): Promise<'inserted' | 'ended' | 'duplicate' | 'foreign_call'> {
  const inserted = await tx.execute(
    sql`insert into voice_calls
          (tenant_id, provider, provider_call_id, started_at, ended_at, duration_seconds, outcome)
        values (${TENANT}, ${event.provider}, ${event.provider_call_id},
                ${timestamp(event.started_at)}::timestamptz, ${timestamp(event.ended_at)}::timestamptz,
                ${event.duration_seconds}, 'no_order')
        on conflict (provider, provider_call_id) do nothing
        returning id`,
  );
  if (inserted.rows.length > 0) return 'inserted';
  // Nur ein noch nicht beendeter eigener Anruf: Ein zweites Ende aendert nichts. Legte ein Funktionsaufruf die Zeile
  // ohne Beginn an und ging `call_started` verloren, traegt das Ende den Beginn aus seinem Payload nach; einen
  // gesetzten Beginn ueberschreibt es nie. Ein gesetztes Ergebnis bleibt: `ordered` steht nur mit Bestellung, und die
  // Bedingung der Tabelle verlangt es dort.
  const ended = await tx.execute(
    sql`update voice_calls
           set ended_at = ${timestamp(event.ended_at)}::timestamptz,
               duration_seconds = ${event.duration_seconds},
               started_at = coalesce(started_at, ${timestamp(event.started_at)}::timestamptz),
               outcome = coalesce(outcome, 'no_order')
         where tenant_id = ${TENANT} and provider = ${event.provider}
           and provider_call_id = ${event.provider_call_id} and ended_at is null
        returning id`,
  );
  if (ended.rows.length > 0) return 'ended';
  const result = await unchanged(tx, event.provider, event.provider_call_id);
  return result.ok ? 'duplicate' : 'foreign_call';
}

// Die eigene Zeile eines Anrufs, gesperrt bis zum Ende der Transaktion; ihre `id` ist die Gespraechs-Kennung der
// Angebote (ADR 0070), erzeugt vom Server, nie die Anruf-ID des Anbieters. `order_id`: die Bestellung, die der Anruf
// angelegt hat, sonst `null`. `undefined`: Es gibt keine eigene Zeile, die Anruf-ID ist unbekannt oder gehoert einem
// anderen Restaurant.
export type LockedCall = {
  readonly id: string;
  readonly ended: boolean;
  readonly order_id: string | null;
};

export async function lockOwnCall(
  tx: Tx,
  provider: VoiceProviderName,
  callId: string,
): Promise<LockedCall | undefined> {
  const res = await tx.execute<LockedCall>(
    sql`select id::text as id, ended_at is not null as ended, order_id::text as order_id from voice_calls
         where tenant_id = ${TENANT} and provider = ${provider} and provider_call_id = ${callId}
         for update`,
  );
  return res.rows[0];
}

// Wie `lockOwnCall`; fehlt die Zeile, wird sie angelegt (ein Funktionsaufruf kann vor `call_started` kommen). Ein
// spaeterer Beginn traegt dann `started_at` nach. Eine fremde Anruf-ID legt nichts an.
export async function lockOrCreateOwnCall(
  tx: Tx,
  provider: VoiceProviderName,
  callId: string,
): Promise<LockedCall | undefined> {
  await tx.execute(
    sql`insert into voice_calls (tenant_id, provider, provider_call_id)
        values (${TENANT}, ${provider}, ${callId})
        on conflict (provider, provider_call_id) do nothing`,
  );
  return lockOwnCall(tx, provider, callId);
}

// Haelt die Bestellung am Anruf fest, zusammen mit dem Ergebnis `ordered` (ADR 0069 Messvorgabe), in der Transaktion,
// die sie angelegt hat. Nur an einem Anruf ohne Bestellung: `order_id` wird nie umgehaengt oder geleert.
export async function linkCallOrder(tx: Tx, call: LockedCall, orderId: string): Promise<void> {
  const res = await tx.execute(
    sql`update voice_calls set order_id = ${orderId}::uuid, outcome = 'ordered'
         where tenant_id = ${TENANT} and id = ${call.id}::uuid and order_id is null
        returning id`,
  );
  if (res.rows.length !== 1) throw new Error('linkCallOrder: Anruf ohne freie Bestellung');
}

// Haelt die Uebergabe an einen Menschen am Anruf fest (ADR 0069 Messvorgabe), solange keine Bestellung an ihm haengt:
// `ordered` geht vor, auch wenn danach uebergeben wird. Auch ein schon beendeter Anruf wird zu `escalated`.
export async function markCallEscalated(tx: Tx, call: LockedCall): Promise<void> {
  if (call.order_id !== null) return;
  await tx.execute(
    sql`update voice_calls set outcome = 'escalated'
         where tenant_id = ${TENANT} and id = ${call.id}::uuid and order_id is null`,
  );
}

// Die Entscheidung vor dem Abheben je Anruf, ohne Rufnummer (K28). Nur das erste Mal wird sie festgehalten; ein
// wiederholter Webhook bekommt die festgehaltene zurueck (`duplicate`). Eine fremde Anruf-ID aendert nichts.
export type WebhookDecisionResult =
  | {
      readonly ok: true;
      readonly status: 'recorded' | 'duplicate';
      readonly decision: VoiceWebhookDecision;
    }
  | { readonly ok: false; readonly error: 'foreign_call' };

export async function recordWebhookDecision(
  tenantId: string,
  call: {
    readonly provider: VoiceProviderName;
    readonly provider_call_id: string;
    readonly decision: VoiceWebhookDecision;
  },
): Promise<WebhookDecisionResult> {
  return withTenant(tenantId, async (tx) => {
    const inserted = await tx.execute(
      sql`insert into voice_calls (tenant_id, provider, provider_call_id, webhook_decision)
          values (${TENANT}, ${call.provider}, ${call.provider_call_id}, ${call.decision})
          on conflict (provider, provider_call_id) do nothing
          returning id`,
    );
    if (inserted.rows.length > 0) {
      return { ok: true, status: 'recorded', decision: call.decision };
    }
    // Es gibt die Zeile schon. Die eigene traegt die erste Entscheidung zurueck; eine fremde Anruf-ID ist unsichtbar.
    const own = await tx.execute<{ webhook_decision: string | null }>(
      sql`select webhook_decision from voice_calls
           where tenant_id = ${TENANT} and provider = ${call.provider}
             and provider_call_id = ${call.provider_call_id}`,
    );
    const row = own.rows[0];
    if (row === undefined) return { ok: false, error: 'foreign_call' };
    // Eine Zeile ohne Webhook-Entscheidung (etwa aus einem fruehen Funktionsaufruf) bekommt die jetzige als Ergebnis;
    // schreiben kann `fluvo_app` die Spalte nicht mehr nachtraeglich.
    const decision =
      row.webhook_decision === null
        ? call.decision
        : VoiceWebhookDecisionSchema.parse(row.webhook_decision);
    return { ok: true, status: 'duplicate', decision };
  });
}

// Die festgehaltene Entscheidung vor dem Abheben zu einem Anruf, unter dem Tenant; `null`, wenn es keine Zeile oder
// keine Entscheidung gibt. Dient dem Meldeweg, wenn der Notfall-Agent abhebt, ohne dass der Server ihn gewaehlt hat.
export async function readWebhookDecision(
  tenantId: string,
  provider: VoiceProviderName,
  callId: string,
): Promise<VoiceWebhookDecision | null> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ webhook_decision: string | null }>(
      sql`select webhook_decision from voice_calls
           where tenant_id = ${TENANT} and provider = ${provider} and provider_call_id = ${callId}`,
    );
    const value = res.rows[0]?.webhook_decision;
    return value === undefined || value === null ? null : VoiceWebhookDecisionSchema.parse(value);
  });
}
