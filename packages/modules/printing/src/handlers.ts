import { pgError, sql, type Tx } from '@fluvo/db';
import {
  OrderReprintedPayloadSchema,
  OrderStatusSchema,
  OrderTypeSchema,
  type DispatchedEvent,
  type PrintBonType,
  type PrintJobTrigger,
} from '@fluvo/schemas';
import { hasOpenCopyJob, type OrderCopy } from './print-queue.js';
import { warnReprintSkipped, type ReprintSkipReason } from './printing-log.js';
import { receiptCopies } from './receipt-layout.js';

// Druckauftraege beim Anlegen (FA-06, ADR 0056 Punkt 6). Entschieden wird am Merkmal `acknowledged`, nie am Kanal
// (Regel 3): Die Handanlage ist quittiert (ADR 0010), eine KI-Bestellung ohne Quittierung bekommt hier nichts. Der
// Handler laeuft in der Tenant-Transaktion des Verteilers; jede Abfrage bindet zusaetzlich an `tenant_id` (Regel 6).
// Zugestellt wird mindestens einmal, deshalb ist das Anlegen ueber den Idempotenz-Schluessel wiederholbar.

const BON_TYPE: Extract<PrintBonType, 'initial'> = 'initial';
const TRIGGER: Extract<PrintJobTrigger, 'ack'> = 'ack';
const REPRINT: Extract<PrintBonType, 'reprint'> = 'reprint';
const MANUAL: Extract<PrintJobTrigger, 'manual'> = 'manual';

const UNIQUE_VIOLATION = '23505';
// Hoechstens ein offener Auftrag je Bestellung und Exemplar (ADR 0056 Punkt 6); pg meldet den Indexnamen.
const OPEN_COPY_UNIQUE = 'print_jobs_open_copy_uq';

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

  const printer = await oldestActivePrinter(tx, tenantId);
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
        (${tenantId}, ${orderId}, ${printer}, ${copy}, ${BON_TYPE}, ${order.current_revision},
         ${idempotencyKey}, 'queued', ${TRIGGER})
      on conflict do nothing
    `);
  }
}

// Nachdruck eines Exemplars (FA-06 4d): Das Personal hat ihn ausdruecklich gewuenscht, der Kern hat den Wunsch als
// `order.reprinted` protokolliert. Der Auftrag geht an denselben Drucker wie der Erstdruck. Der Schluessel haengt am
// Ereignis: Eine erneute Zustellung legt keinen zweiten Auftrag an und warnt nicht, zwei Tipps legen zwei an. Entfaellt
// der Wunsch — Bestellung inzwischen storniert, kein aktiver Drucker, fuer das Exemplar schon ein Auftrag eines anderen
// Ursprungs offen —, bleibt eine Warnzeile, statt zu werfen: Ein Wurf liesse die Zustellung scheitern und hielte alle
// juengeren Ereignisse der Bestellung an (ADR 0056 Punkt 2).
export async function queueReprintJob(tx: Tx, event: DispatchedEvent): Promise<void> {
  if (event.order_id === null) return;
  // Der Kern schreibt die Payload mit demselben Schema; passt sie nicht, ist eine Invariante verletzt.
  const { copy_label: copyLabel } = OrderReprintedPayloadSchema.parse(event.payload);
  const copy: OrderCopy = { tenantId: event.tenant_id, orderId: event.order_id, copyLabel };
  const idempotencyKey = `${REPRINT}:${event.id}`;
  // Gleich in welchem Zustand der eigene Auftrag ist: Der Wunsch ging nicht verloren.
  if (await hasJobWithKey(tx, copy.tenantId, idempotencyKey)) return;

  const orders = await tx.execute<{ current_revision: number; status: string }>(sql`
    select current_revision, status
      from orders
     where tenant_id = ${copy.tenantId} and id = ${copy.orderId}
  `);
  const order = orders.rows[0];
  if (order === undefined) throw new Error('printing: order of order.reprinted not found');

  const skipped = await reprintOutcome(tx, copy, order, idempotencyKey);
  if (skipped !== 'queued') {
    warnReprintSkipped(skipped, {
      tenant_id: copy.tenantId,
      order_id: copy.orderId,
      event_id: event.id,
      copy_label: copyLabel,
    });
  }
}

// Ein Storno bekommt keinen Bon (ADR 0009), auch keinen Nachdruck, der vor dem Storno gewuenscht wurde.
async function reprintOutcome(
  tx: Tx,
  copy: OrderCopy,
  order: { readonly current_revision: number; readonly status: string },
  idempotencyKey: string,
): Promise<'queued' | ReprintSkipReason> {
  if (OrderStatusSchema.parse(order.status) === 'cancelled') return 'order_cancelled';
  const printer = await oldestActivePrinter(tx, copy.tenantId);
  if (printer === undefined) return 'no_printer';
  if (await hasOpenCopyJob(tx, copy)) return 'open_copy_job';
  return insertReprintJob(tx, copy, printer, order.current_revision, idempotencyKey);
}

// Fuer eine Route, die vorab sagen will, ob ein Nachdruck ueberhaupt gedruckt wuerde: dieselbe Wahl wie die Handler.
export async function hasActivePrinter(
  tx: Tx,
  scope: { readonly tenantId: string },
): Promise<boolean> {
  return (await oldestActivePrinter(tx, scope.tenantId)) !== undefined;
}

async function hasJobWithKey(tx: Tx, tenantId: string, idempotencyKey: string): Promise<boolean> {
  const res = await tx.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from print_jobs where tenant_id = ${tenantId} and idempotency_key = ${idempotencyKey}
    ) as found
  `);
  return res.rows[0]?.found === true;
}

// Der aelteste nicht widerrufene Drucker; bei gleicher Zeit entscheidet die ID, damit die Wahl stabil bleibt.
async function oldestActivePrinter(tx: Tx, tenantId: string): Promise<string | undefined> {
  const printers = await tx.execute<{ id: string }>(sql`
    select id
      from devices
     where tenant_id = ${tenantId} and kind = 'printer' and revoked_at is null
     order by created_at, id
     limit 1
  `);
  return printers.rows[0]?.id;
}

// Die Vorab-Pruefung sieht keinen Auftrag, den eine andere Transaktion gerade anlegt; dann wartet das Einfuegen am
// Index und scheitert nach deren Commit. Der eigene Savepoint nimmt nur diesen Versuch zurueck, die Transaktion des
// Verteilers bleibt benutzbar. Ein schon angelegter Auftrag desselben Ereignisses bleibt still stehen.
async function insertReprintJob(
  tx: Tx,
  copy: OrderCopy,
  printer: string,
  revision: number,
  idempotencyKey: string,
): Promise<'queued' | 'open_copy_job'> {
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into print_jobs
          (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, status, triggered_by)
        values
          (${copy.tenantId}, ${copy.orderId}, ${printer}, ${copy.copyLabel}, ${REPRINT}, ${revision},
           ${idempotencyKey}, 'queued', ${MANUAL})
        on conflict (tenant_id, idempotency_key) do nothing
      `);
    });
    return 'queued';
  } catch (error) {
    const { code, constraint } = pgError(error);
    if (code === UNIQUE_VIOLATION && constraint === OPEN_COPY_UNIQUE) return 'open_copy_job';
    throw error;
  }
}
