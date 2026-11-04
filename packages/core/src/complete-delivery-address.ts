import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CompleteDeliveryAddressInputSchema,
  OPEN_STATES,
  OrderStatusSchema,
  type CompleteDeliveryAddressInput,
  type CompleteDeliveryAddressResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { isDeliveryAddressPending } from './order-list-rows.js';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';

// Traegt fehlende Strasse und Hausnummer nach (ADR 0022, Nachtrag 2026-11-04). Geschrieben wird nur die
// Klasse-a-Zeile und ein leeres Ereignis: keine Fassung, kein Kopf, kein Betrag, denn die Zone haengt
// allein an PLZ und Ort (ADR 0029). Die Adresse steht nie im Ereignis (Regel 8, ADR 0016). Ein Upsert
// waere falsch: Ein Beleg ohne Kundenzeile ist kaputt und wird hier nicht repariert. `deps` bleibt der
// Einheitlichkeit halber in der Signatur (ADR 0020).

type DetailsRow = {
  delivery_street: string | null;
  delivery_house_number: string | null;
  delivery_floor: string | null;
  has_postal_code: boolean;
};

// Traegt die Wiederholung, was gespeichert ist? Die Etage zaehlt nur, wenn sie angegeben ist, denn ohne sie
// bleibt eine vorhandene stehen. Vergleichen laesst sich nur mit der Zeile: Das Ereignis traegt die Werte
// nie, auch keinen Hash, weil sich eine Adresse daraus durchprobieren liesse. Hat `amendOrder` die Adresse
// inzwischen geaendert, ist auch die echte Wiederholung kein Erfolg: Ihre Werte gelten nicht mehr.
function repeatsStored(
  data: CompleteDeliveryAddressInput,
  details: DetailsRow | undefined,
): boolean {
  return (
    details !== undefined &&
    details.delivery_street === data.street &&
    details.delivery_house_number === data.house_number &&
    (data.floor === undefined || details.delivery_floor === data.floor)
  );
}

export async function completeDeliveryAddress(
  tx: Tx,
  input: CompleteDeliveryAddressInput,
  _deps: Clock & IdSource,
): Promise<CompleteDeliveryAddressResult> {
  const parsed = CompleteDeliveryAddressInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Die Zeilensperre serialisiert zwei Geraete und jede laufende Aenderung derselben Bestellung.
  // `id` aus der Zeile: Die Eingabe darf die UUID in Grossbuchstaben tragen, die Datenbank liefert sie klein.
  const orderRes = await tx.execute<{ id: string; status: string; order_type: string }>(sql`
    select id, status, order_type from orders
     where id = ${data.order_id} and tenant_id = ${TENANT} for update
  `);
  const order = orderRes.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };

  // Bewusst eine eigene Abfrage nach der Sperre: Ein Join in der Sperr-Abfrage saehe nach dem Warten die
  // Kundenzeile aus dem alten Schnappschuss, und das zweite Geraet ueberschriebe den ersten Nachtrag.
  const detailsRes = await tx.execute<DetailsRow>(sql`
    select delivery_street, delivery_house_number, delivery_floor,
           (delivery_postal_code is not null) as has_postal_code
      from order_customer_details
     where order_id = ${data.order_id} and tenant_id = ${TENANT}
  `);
  const details = detailsRes.rows[0];

  // Vor der Offen-Pruefung: Eine Wiederholung bleibt wirkungslos, auch wenn die Bestellung inzwischen
  // beendet ist. Am Merkmal wie bei `acknowledgeOrder` liesse sie sich nicht erkennen, weil sie andere
  // Werte tragen kann. Ein Treffer fuer eine andere Bestellung oder Art ist ein Programmierfehler.
  const dup = await tx.execute<{ order_id: string | null; type: string }>(sql`
    select order_id, type from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${data.idempotency_key} limit 1
  `);
  const dupRow = dup.rows[0];
  if (dupRow !== undefined) {
    if (dupRow.type !== 'order.delivery_address_completed' || dupRow.order_id !== order.id) {
      throw new Error(
        'completeDeliveryAddress: idempotency_key bereits für ein anderes Ereignis verwendet',
      );
    }
    return repeatsStored(data, details)
      ? { ok: true, changed: false }
      : { ok: false, error: 'replay_mismatch' };
  }

  // Die Spalte traegt den CHECK auf die Literal-Werte; parse macht den Typ ohne `as`-Cast.
  const status = OrderStatusSchema.parse(order.status);
  if (!OPEN_STATES.includes(status)) return { ok: false, error: 'not_open' };

  if (
    details === undefined ||
    !isDeliveryAddressPending({ order_type: order.order_type, status, ...details })
  ) {
    return { ok: false, error: 'not_pending' };
  }

  // Die Bedingung wiederholt die Pruefung oben im Schreibzugriff, wie bei `acknowledgeOrder`: Geht die Sperre
  // je verloren, schlaegt `assertAffected` an, statt einen fertigen Nachtrag zu ueberschreiben.
  const upd = await tx.execute(sql`
    update order_customer_details set
      delivery_street = ${data.street},
      delivery_house_number = ${data.house_number},
      delivery_floor = coalesce(${data.floor ?? null}, delivery_floor)
    where order_id = ${data.order_id} and tenant_id = ${TENANT}
      and delivery_postal_code is not null
      and (delivery_street is null or delivery_house_number is null)
  `);
  assertAffected(upd, 'completeDeliveryAddress: UPDATE ohne Wirkung trotz Sperre (Invariante)');

  // Leere Payload: Akteur und Zeit stehen in der Ereigniszeile, die Adresse nie.
  const event = await appendOrderEvent(tx, {
    type: 'order.delivery_address_completed',
    order_id: data.order_id,
    actor: data.actor,
    payload: {},
    idempotency_key: data.idempotency_key,
  });
  assertRecorded(event, 'completeDeliveryAddress: Ereignis wurde nicht neu aufgezeichnet');

  return { ok: true, changed: true };
}
