import { type OrderEventInput, OrderEventInputSchema } from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from './pool.js';

// Schreibt genau ein Ereignis ins append-only Log (fluvo-core-domain). Der Tenant steckt im
// Transaktionskontext (`withTenant` → app.tenant_id); die Zeile uebernimmt ihn, damit die RLS-Policy
// greift. `seq` je `(tenant_id, order_id)` = max(seq)+1 (architect-Entscheidung 1): ohne `order_id`
// bleibt `seq` null. Kein BIGSERIAL (verraet Fremdvolumen nicht).
//
// Eine Definition je Datenform: Die Eingabe IST `OrderEventInput` aus `@fluvo/schemas` (kein
// zweiter, handgeschriebener Typ). Durchgehend snake_case — dieselbe Schreibweise wie die
// Zod-Schema-Felder und die DB-Spalten, daher KEIN camel/snake-Mapping noetig. Die GESAMTE Eingabe
// wird an der Grenze mit `OrderEventInputSchema` (.strict) geprueft, bevor irgendetwas geschrieben wird.
//
// Idempotenz vs. seq-Kollision (zwei verschiedene Unique-Verletzungen, beide SQLSTATE 23505):
//  - seq-Unique (`order_events_tenant_order_seq_uq`): zwei Inserts haben dieselbe laufende Nummer
//    gewaehlt → als Kollision begrenzt per SAVEPOINT erneut versuchen. (Entfaellt praktisch, weil der
//    Advisory-Lock je Bestellung serialisiert; bleibt als Sicherung.)
//  - idempotency-Unique (`order_events_tenant_idempotency_uq`): die Aktion gab es schon → doppelte
//    Aktion ist WIRKUNGSLOS, kein Fehler (K3/FA-06 4c). Nicht wiederholen, sondern das bereits
//    vorhandene Ereignis als `already_recorded` zurueckgeben. So wird keine seq verbraucht.

export type AppendOrderEventResult =
  | { readonly status: 'recorded'; readonly id: string; readonly seq: number | null }
  | { readonly status: 'already_recorded'; readonly id: string; readonly seq: number | null };

// Type-Alias (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown>
// erfuellt ist (Interfaces haben keine implizite Index-Signatur).
type InsertedRow = {
  id: string;
  seq: string | number | null;
};

// Zur Prüfung einer Idempotenz-Kollision: zusätzlich type und order_id des vorhandenen Ereignisses.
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

// Form eines PG-Fehlers, soweit wir ihn auswerten: SQLSTATE in `code` und Constraint-/Indexname in
// `constraint` — jeweils direkt (roher pg-Fehler) oder in `cause` (von drizzle umhuellter Fehler).
// Zod statt `as`-Narrowing (unknown → geprueft).
const PgErrorSchema = z.object({
  code: z.string().optional(),
  constraint: z.string().optional(),
  cause: z.object({ code: z.string().optional(), constraint: z.string().optional() }).optional(),
});

// Auch fuer Kern-Befehle exportiert (ueber @fluvo/db), die eigene Unique-Kollisionen im SAVEPOINT
// fangen (z. B. createOrder: Idempotenz-Schluessel). Die Form des Treiberfehlers ist Wissen der
// db-Schicht (Regel 10) — kein zweites Zod-Parsing in core.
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

function normalizeSeq(seq: string | number | null): number | null {
  if (seq === null) return null;
  return typeof seq === 'number' ? seq : Number(seq);
}

export async function appendOrderEvent(
  tx: Tx,
  input: OrderEventInput,
): Promise<AppendOrderEventResult> {
  // Grenzschutz: die GESAMTE Eingabe wird geprueft (Ereignisart, Akteur, order_id als UUID,
  // idempotency_key nicht leer, keine unbekannten Felder dank .strict). Wirft bei Ungueltigkeit
  // einen typisierten ZodError, BEVOR etwas geschrieben wird → keine Zeile im Log.
  const parsed = OrderEventInputSchema.parse(input);
  const type = parsed.type;
  const actor = parsed.actor;
  const orderId = parsed.order_id ?? null;
  const idempotencyKey = parsed.idempotency_key ?? null;
  const payloadJson = parsed.payload === undefined ? null : JSON.stringify(parsed.payload);

  // Das bereits vorhandene Ereignis zu diesem Idempotenz-Schluessel (nach einer Idempotenz-Kollision).
  // Stimmen `type` und `order_id` mit der aktuellen Eingabe ueberein, ist es dieselbe Aktion →
  // `already_recorded` (wirkungslos). Weichen sie ab, ist der Schluessel fuer ein ANDERES Ereignis
  // vergeben — Programmierfehler → laut werfen (unerwartet, Exception, kein typisiertes Ergebnis),
  // ohne Payload/Personendaten in der Meldung. Die Payload wird bewusst NICHT verglichen: ihre Form
  // je Ereignistyp wird erst mit K6 festgelegt.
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
    if (!sameType || !sameOrder) {
      throw new Error(
        'appendOrderEvent: idempotency_key bereits für ein anderes Ereignis verwendet',
      );
    }
    return { status: 'already_recorded', id: row.id, seq: normalizeSeq(row.seq) };
  };

  // Ein Insert-Versuch in einem SAVEPOINT (damit ein 23505 die aeussere Transaktion nicht abbricht und
  // wir danach das vorhandene Ereignis lesen koennen). `seqValue` ist entweder SQL-null (ohne Bestellung)
  // oder die berechnete max+1-Nummer.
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
      return { status: 'recorded', id: row.id, seq: normalizeSeq(row.seq) };
    });

  // Ohne Bestellbezug: seq bleibt null, keine Sequenz, kein seq-Retry — nur Idempotenz.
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

  // Mit Bestellbezug: seq = max(seq)+1 je (tenant_id, order_id). Die Vergabe wird je (tenant, order)
  // ueber eine Transaktions-Advisory-Lock serialisiert (architect-Alternative C, Jarvis 2026-10-06).
  // WARUM: Reines "max+1 + SAVEPOINT-Retry (~5)" konvergiert bei vielen gleichzeitigen Inserts auf
  // DIESELBE Bestellung nicht (der 10. braeuchte 10 Retries, real fehlgeschlagen). Der Lock
  // serialisiert → lueckenlos auch nebenlaeufig. Verschiedene Bestellungen blockieren sich nicht.
  // 64-bit-Schluessel (hashtextextended): groesserer Raum, geringere Kollisionsgefahr.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(current_setting('app.tenant_id') || ':' || ${orderId}::text, 0))`,
  );
  const nextSeq = sql`coalesce((select max(seq) from order_events where tenant_id = current_setting('app.tenant_id')::uuid and order_id = ${orderId}), 0) + 1`;
  for (let attempt = 1; attempt <= MAX_SEQ_ATTEMPTS; attempt += 1) {
    try {
      return await insertOnce(nextSeq);
    } catch (error) {
      const { code, constraint } = pgError(error);
      // Idempotenz-Kollision: doppelte Aktion → vorhandenes Ereignis zurueckgeben, kein Retry.
      if (code === UNIQUE_VIOLATION && constraint === IDEMPOTENCY_UNIQUE_CONSTRAINT) {
        return findExisting();
      }
      // seq-Kollision: begrenzt erneut versuchen.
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
  // Nach allen Versuchen laut scheitern (kein stilles Verschlucken), ohne Personendaten.
  throw new Error('appendOrderEvent: seq konnte nach mehreren Versuchen nicht vergeben werden');
}
