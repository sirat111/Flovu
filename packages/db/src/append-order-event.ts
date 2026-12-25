import {
  type Actor,
  actorKindOf,
  type OrderEventInput,
  OrderEventInputSchema,
  type OrderEventType,
  OwnerLogEventTypeSchema,
} from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from './pool.js';
import { notifyTenantChanged } from './tenant-changed.js';

// Schreibt genau ein Ereignis ins append-only Log. Der Tenant kommt aus dem Transaktionskontext
// (app.tenant_id), damit die RLS-Policy greift. `seq` = max(seq)+1 je (tenant_id, order_id), ohne
// `order_id` null. Kein BIGSERIAL: eine globale Folge verriete das Volumen anderer Tenants.
//
// Zwei verschiedene Unique-Verletzungen (beide 23505):
//  - seq-Unique: Kollision der laufenden Nummer → begrenzt erneut versuchen (Sicherung; der
//    Advisory-Lock unten serialisiert ohnehin).
//  - idempotency-Unique: die Aktion gab es schon → wirkungslos, kein Fehler; das vorhandene Ereignis
//    als `already_recorded` zurueckgeben, ohne eine seq zu verbrauchen. Gehoert der Schluessel zu einem
//    anderen Ereignis, ist es keine Wiederholung: `idempotency_key_reused`, nichts geschrieben.
//
// Jedes neu aufgezeichnete Ereignis bekommt in derselben Transaktion seine Outbox-Zeile in
// `event_dispatch` (Zustand `pending`), die der Verteiler den Modulen zustellt (ADR 0056).

export type AppendOrderEventResult =
  | { readonly status: 'recorded'; readonly id: string; readonly seq: number | null }
  | { readonly status: 'already_recorded'; readonly id: string; readonly seq: number | null }
  | { readonly status: 'idempotency_key_reused' };

// Type-Alias (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown>
// erfuellt ist (Interfaces haben keine implizite Index-Signatur).
type InsertedRow = {
  id: string;
  seq: string | number | null;
};

type ExistingRow = {
  id: string;
  seq: string | number | null;
  type: string;
  order_id: string | null;
};

const UNIQUE_VIOLATION = '23505';
// Namen der partiellen Unique-Indizes aus Migration 0000 (pg meldet den Indexnamen in `constraint`).
const SEQ_UNIQUE_CONSTRAINT = 'order_events_tenant_order_seq_uq';
const IDEMPOTENCY_UNIQUE_CONSTRAINT = 'order_events_tenant_idempotency_uq';
const MAX_SEQ_ATTEMPTS = 5;

// SQLSTATE und Constraint stehen direkt (roher pg-Fehler) oder in `cause` (von drizzle umhuellt).
const PgErrorSchema = z.object({
  code: z.string().optional(),
  constraint: z.string().optional(),
  cause: z.object({ code: z.string().optional(), constraint: z.string().optional() }).optional(),
});

// Exportiert, damit Kern-Befehle eigene Unique-Kollisionen erkennen, ohne die Form des
// Treiberfehlers kennen zu muessen.
export function pgError(error: unknown): {
  code: string | undefined;
  constraint: string | undefined;
} {
  const parsed = PgErrorSchema.safeParse(error);
  if (!parsed.success) return { code: undefined, constraint: undefined };
  return {
    code: parsed.data.code ?? parsed.data.cause?.code,
    constraint: parsed.data.constraint ?? parsed.data.cause?.constraint,
  };
}

// SQLSTATE lock_not_available: Die Sperrfrist (`lock_timeout`) ist abgelaufen.
const LOCK_NOT_AVAILABLE = '55P03';

export function isLockTimeout(error: unknown): boolean {
  return pgError(error).code === LOCK_NOT_AVAILABLE;
}

// SQLSTATE deadlock_detected: PostgreSQL hat eine Verklemmung aufgeloest und diese Transaktion abgebrochen.
const DEADLOCK_DETECTED = '40P01';

// Ein Sperrkonflikt: abgelaufene Sperrfrist oder aufgeloeste Verklemmung. In beiden Faellen ist die Transaktion ganz
// zurueckgerollt; ein neuer Versuch ist gefahrlos.
export function isLockConflict(error: unknown): boolean {
  const { code } = pgError(error);
  return code === LOCK_NOT_AVAILABLE || code === DEADLOCK_DETECTED;
}

// Die Bestell-ID so, wie die Datenbank sie liefert: klein geschrieben. Die Eingabe darf die UUID gross
// schreiben; wer sie mit einer gelesenen ID vergleicht oder daraus einen Sperrschluessel bildet, nimmt diese Form.
export function canonicalOrderId(orderId: string): string {
  return orderId.toLowerCase();
}

function normalizeSeq(seq: string | number | null): number | null {
  if (seq === null) return null;
  return typeof seq === 'number' ? seq : Number(seq);
}

// Der Betreiber handelt nie, ohne dass der Inhaber es in seinem Protokoll sieht (ADR 0075 Punkt 4). Eine Art, die dort
// fehlt, ist mit ihm als Akteur ein Programmierfehler: Eine Route wurde fuer ihn freigeschaltet, ohne dass das Protokoll
// ihre Ereignisse kennt. Der Wurf bricht die Transaktion ab, die Handlung findet nicht statt.
function assertSeenByOwner(type: OrderEventType, actor: Actor): void {
  if (actorKindOf(actor) !== 'operator' || OwnerLogEventTypeSchema.safeParse(type).success) return;
  throw new Error(`appendOrderEvent: ${type} des Betreibers fehlt im Inhaber-Protokoll`);
}

export async function appendOrderEvent(
  tx: Tx,
  input: OrderEventInput,
): Promise<AppendOrderEventResult> {
  // Vor jedem Schreiben pruefen: eine ungueltige Eingabe darf keine Zeile im Log hinterlassen.
  const parsed = OrderEventInputSchema.parse(input);
  const type = parsed.type;
  const actor = parsed.actor;
  assertSeenByOwner(type, actor);
  // Sonst waere eine Wiederholung mit grossgeschriebener UUID ein anderes Ereignis, und der Advisory-Lock
  // unten traefe einen anderen Schluessel.
  const orderId = parsed.order_id === undefined ? null : canonicalOrderId(parsed.order_id);
  const idempotencyKey = parsed.idempotency_key ?? null;
  const payloadJson = parsed.payload === undefined ? null : JSON.stringify(parsed.payload);

  // Gleiche `type` und `order_id` → dieselbe Aktion. Sonst ist der Schluessel fuer ein anderes Ereignis
  // vergeben; der Aufrufer lehnt typisiert ab. Die Payload wird nicht verglichen, weil ihre Form je
  // Ereignistyp noch nicht festgelegt ist.
  const findExisting = async (): Promise<AppendOrderEventResult> => {
    const res = await tx.execute<ExistingRow>(sql`
      select id, seq, type, order_id from order_events
      where tenant_id = current_setting('app.tenant_id')::uuid and idempotency_key = ${idempotencyKey}
    `);
    const row = res.rows[0];
    if (row === undefined) {
      throw new Error(
        'appendOrderEvent: Idempotenz-Kollision, aber vorhandenes Ereignis nicht gefunden',
      );
    }
    const sameType = row.type === type;
    const sameOrder = (row.order_id ?? null) === orderId;
    if (!sameType || !sameOrder) return { status: 'idempotency_key_reused' };
    return { status: 'already_recorded', id: row.id, seq: normalizeSeq(row.seq) };
  };

  // SAVEPOINT, damit ein 23505 die aeussere Transaktion nicht abbricht und danach noch gelesen
  // werden kann.
  const insertOnce = (seqValue: ReturnType<typeof sql>): Promise<AppendOrderEventResult> =>
    tx.transaction(async (sp) => {
      const res = await sp.execute<InsertedRow>(sql`
        insert into order_events (tenant_id, seq, order_id, type, payload, actor, idempotency_key)
        values (
          current_setting('app.tenant_id')::uuid,
          ${seqValue},
          ${orderId},
          ${type},
          ${payloadJson}::jsonb,
          ${actor},
          ${idempotencyKey}
        )
        returning id, seq
      `);
      const row = res.rows[0];
      if (row === undefined) throw new Error('appendOrderEvent: insert returned no row');
      // Outbox-Zeile im selben Savepoint (ADR 0056): Log und Outbox entstehen zusammen oder gar
      // nicht, damit der Verteiler kein Ereignis verpasst. Nur neue Ereignisse, keine Wiederholungen.
      await sp.execute(sql`
        insert into event_dispatch (tenant_id, event_id)
        values (current_setting('app.tenant_id')::uuid, ${row.id})
      `);
      // Live-Meldung (ADR 0076): nur was eine Bestellung betrifft, und ebenfalls nie bei Wiederholungen.
      if (orderId !== null) await notifyTenantChanged(sp);
      return { status: 'recorded', id: row.id, seq: normalizeSeq(row.seq) };
    });

  if (orderId === null) {
    try {
      return await insertOnce(sql`null`);
    } catch (error) {
      const { code, constraint } = pgError(error);
      if (code === UNIQUE_VIOLATION && constraint === IDEMPOTENCY_UNIQUE_CONSTRAINT) {
        return findExisting();
      }
      throw error;
    }
  }

  // Advisory-Lock je (tenant, order): Reines max+1 mit Retry konvergiert bei vielen gleichzeitigen
  // Inserts auf dieselbe Bestellung nicht. Der Lock haelt seq lueckenlos; verschiedene Bestellungen
  // blockieren sich nicht. 64-bit-Hash fuer geringe Kollisionsgefahr.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(current_setting('app.tenant_id') || ':' || ${orderId}::text, 0))`,
  );
  const nextSeq = sql`coalesce((select max(seq) from order_events where tenant_id = current_setting('app.tenant_id')::uuid and order_id = ${orderId}), 0) + 1`;
  for (let attempt = 1; attempt <= MAX_SEQ_ATTEMPTS; attempt += 1) {
    try {
      return await insertOnce(nextSeq);
    } catch (error) {
      const { code, constraint } = pgError(error);
      if (code === UNIQUE_VIOLATION && constraint === IDEMPOTENCY_UNIQUE_CONSTRAINT) {
        return findExisting();
      }
      if (
        code === UNIQUE_VIOLATION &&
        constraint === SEQ_UNIQUE_CONSTRAINT &&
        attempt < MAX_SEQ_ATTEMPTS
      ) {
        continue;
      }
      throw error;
    }
  }
  throw new Error('appendOrderEvent: seq konnte nach mehreren Versuchen nicht vergeben werden');
}
