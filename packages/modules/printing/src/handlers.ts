import { sql, type Tx } from '@fluvo/db';
import {
  OrderTypeSchema,
  type DispatchedEvent,
  type PrintBonType,
  type PrintJobTrigger,
} from '@fluvo/schemas';
import { receiptCopies } from './receipt-layout.js';

// Druckauftraege beim Anlegen (FA-06, ADR 0056 Punkt 6). Entschieden wird am Merkmal `acknowledged`, nie am Kanal
// (Regel 3): Die Handanlage ist quittiert (ADR 0010), eine KI-Bestellung ohne Quittierung bekommt hier nichts. Der
// Handler laeuft in der Tenant-Transaktion des Verteilers; jede Abfrage bindet zusaetzlich an `tenant_id` (Regel 6).
// Zugestellt wird mindestens einmal, deshalb ist das Anlegen ueber den Idempotenz-Schluessel wiederholbar.

const BON_TYPE: Extract<PrintBonType, 'initial'> = 'initial';
const TRIGGER: Extract<PrintJobTrigger, 'ack'> = 'ack';

type OrderRow = { order_type: string; current_revision: number; acknowledged: boolean };

export async function queueInitialPrintJobs(tx: Tx, event: DispatchedEvent): Promise<void> {
  if (event.order_id === null) return;
  const tenantId = event.tenant_id;
  const orderId = event.order_id;

  // Der aktuelle Stand, nicht die Payload des Ereignisses: Bei verspaeteter Zustellung zaehlt die heutige Fassung.
  const orders = await tx.execute<OrderRow>(sql`
    select order_type, current_revision, acknowledged
      from orders
     where tenant_id = ${tenantId} and id = ${orderId}
  `);
  const order = orders.rows[0];
  // Das Ereignis verweist per Fremdschluessel auf die Bestellung; fehlt sie, ist eine Invariante verletzt.
  if (order === undefined) throw new Error('printing: order of order.created not found');
  if (!order.acknowledged) return;

  // Der aelteste nicht widerrufene Drucker; bei gleicher Zeit entscheidet die ID, damit die Wahl stabil bleibt.
  const printers = await tx.execute<{ id: string }>(sql`
    select id
      from devices
     where tenant_id = ${tenantId} and kind = 'printer' and revoked_at is null
     order by created_at, id
     limit 1
  `);
  const printer = printers.rows[0];
  // Ohne Drucker gibt es nichts zu drucken; die Zustellung gilt trotzdem als erledigt.
  if (printer === undefined) return;

  const orderType = OrderTypeSchema.parse(order.order_type);
  for (const copy of receiptCopies(orderType)) {
    // Der Schluessel haengt bewusst nicht vom Ausloeser ab: Ein spaeterer Druck nach Quittierung findet denselben
    // Schluessel vor und erzeugt keinen zweiten Erstdruck.
    const idempotencyKey = `${BON_TYPE}:${orderId}:${copy}`;
    await tx.execute(sql`
      insert into print_jobs
        (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, status, triggered_by)
      values
        (${tenantId}, ${orderId}, ${printer.id}, ${copy}, ${BON_TYPE}, ${order.current_revision},
         ${idempotencyKey}, 'queued', ${TRIGGER})
      on conflict do nothing
    `);
  }
}
