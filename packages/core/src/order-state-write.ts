import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  type Actor,
  type CancelReason,
  type EndedUnpaidReason,
  type OrderEventType,
  type OrderStatus,
} from '@fluvo/schemas';

// Gemeinsamer Schreibweg der Zustandsmaschine (AP-022, Plan B4): den Bestellstatus VORWAERTS setzen
// und in DERSELBEN Transaktion genau ein Ereignis ins append-only Log schreiben. Von `advanceOrder`
// und `cancelOrder` genutzt. Die Entscheidung (welcher Uebergang, welches Recht, welcher Grund) faellt
// im jeweiligen Befehl; hier steht nur das bedingte UPDATE + die Nebenwirkungen.
//
// Die Bestellzeile ist vom Aufrufer bereits mit `select … for update` gesperrt; das UPDATE ist
// bedingt (`where status = <from>`) als Tiefenverteidigung. 0 betroffene Zeilen trotz gehaltener
// Sperre = verletzte Invariante → laut werfen (kein stilles Nichtstun).

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

function rowCountOf(res: { readonly rowCount?: number | null }): number {
  return res.rowCount ?? 0;
}

function assertAffected(count: number): void {
  if (count === 0) {
    throw new Error('Statuswechsel trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  }
}

export interface TransitionWrite {
  readonly orderId: string;
  readonly from: OrderStatus;
  readonly to: OrderStatus;
  readonly eventType: OrderEventType;
  readonly actor: Actor;
  // Feste Kategorie (Basis-Grund) — steht im Ereignis als `reason_code`, nie Freitext. Eng typisiert,
  // damit die Verengung aus den Befehlen bis zum Schreibweg traegt (kein beliebiger String).
  readonly reasonCode?: EndedUnpaidReason | CancelReason;
  // Eigener Freitext (nur bei `sonstiges`, Klasse a) — wird GETRENNT in order_customer_details
  // gespeichert, NIE in den Ereignis-Payload (security.md, [FEST 8]).
  readonly note?: string;
  readonly idempotencyKey?: string;
  // Zusaetzliche, PERSONENFREIE Payload-Felder des Uebergangs (z. B. bei `order.handed_over` die
  // kassierten Betraege + `collected_late` + tatsaechliche/erfasste Zeit, FA-15). Nur IDs/Betraege/
  // Zeiten/Flags — nie Name/Adresse/Freitext. Wird in den Ereignis-Payload gemischt.
  readonly extraPayload?: Record<string, unknown>;
}

export async function writeTransition(tx: Tx, w: TransitionWrite): Promise<void> {
  const upd = await tx.execute(
    sql`update orders set status = ${w.to} where id = ${w.orderId} and status = ${w.from}`,
  );
  assertAffected(rowCountOf(upd));

  // Freitext getrennt ablegen (Upsert: Mitnehmen ohne Angaben hat keine Kundendaten-Zeile → anlegen).
  if (w.note !== undefined) {
    await tx.execute(sql`
      insert into order_customer_details (order_id, tenant_id, end_reason_note)
      values (${w.orderId}, ${TENANT}, ${w.note})
      on conflict (order_id) do update set end_reason_note = ${w.note}
    `);
  }

  // Genau ein Ereignis, Payload personenfrei: nur from/to und (bei End-/Storno) die Grund-Kategorie.
  const event = await appendOrderEvent(tx, {
    type: w.eventType,
    order_id: w.orderId,
    actor: w.actor,
    payload: {
      from: w.from,
      to: w.to,
      ...(w.reasonCode !== undefined ? { reason_code: w.reasonCode } : {}),
      ...(w.extraPayload ?? {}),
    },
    ...(w.idempotencyKey !== undefined ? { idempotency_key: w.idempotencyKey } : {}),
  });
  // Der Status wurde gerade tatsaechlich geaendert (assertAffected oben) → es MUSS ein neues Ereignis
  // sein. Ein `already_recorded` hiesse: der Kopf wandert, der Trail aber nicht — Kopf und Protokoll
  // liefen still auseinander. Das ist eine verletzte Invariante → laut werfen (symmetrisch zu
  // assertAffected), ohne Personendaten in der Meldung.
  if (event.status !== 'recorded') {
    throw new Error('Statuswechsel ohne neues Ereignis (already_recorded trotz Aenderung)');
  }
}
