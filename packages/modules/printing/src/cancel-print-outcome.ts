import { sql, type Tx } from '@fluvo/db';
import { OrderTypeSchema, type CancelPrintOutcome } from '@fluvo/schemas';
import { onActivePrinter, onPaper, waitingOnActivePrinter } from './paper-rule.js';
import { receiptCopies } from './receipt-layout.js';

// Was beim Storno mit dem Bon ist (ADR 0009: kein Storno-Bon), für den Satz in der Annahme. Gelesen in der Transaktion
// der Storno-Route direkt nach dem Kern-Befehl, der die Bestellzeile hält; die Aufträge werden nur gelesen, nie
// gesperrt — das Abholen sperrt erst den Auftrag, dann die Bestellung, so entsteht kein Zyklus. Ein Abholen, das die
// Bestellung vorher geteilt gesperrt hatte, ist vor dem Storno fertig; sein `fetched` ist hier schon sichtbar. Ein noch
// wartender Auftrag wird nicht mehr gedruckt: Der Verteiler zieht ihn zurück, das Abholen fragt vorher die Bestellung.
// Draussen ist, was auf Papier ist (`onPaper`): auch nach verlorener Bestätigung, nicht nach „nochmal“ oder einem
// gemeldeten Fehlschlag. Zurückgezogen durch diesen Storno ist nur der jüngste Auftrag eines Exemplars der heutigen Art
// — so findet auch eine Wiederholung nach dem Verteiler denselben Ausgang; was ein früherer Artwechsel zurückzog, zählt
// nicht. Ein Auftrag an einem widerrufenen Drucker wäre nie gedruckt worden: Er zählt weder als wartend noch als
// zurückgezogen. Wird der Drucker zwischen Storno und Wiederholung widerrufen, antwortet die Wiederholung deshalb
// `none`, auch wenn der erste Aufruf einen zurückgezogenen Auftrag nannte — hingenommen: Gedruckt wird in beiden Fällen
// nichts.
export async function readCancelPrintOutcome(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderId: string },
): Promise<CancelPrintOutcome> {
  const orders = await tx.execute<{ order_type: string }>(sql`
    select order_type from orders where tenant_id = ${scope.tenantId} and id = ${scope.orderId}
  `);
  const order = orders.rows[0];
  if (order === undefined) return 'none';
  const orderType = OrderTypeSchema.parse(order.order_type);
  const res = await tx.execute<{ out: boolean; waiting: boolean }>(sql`
    select
      exists (
        select 1 from print_jobs p
         where p.tenant_id = ${scope.tenantId} and p.order_id = ${scope.orderId}
           and ${onPaper(sql`p`)}
      ) as out,
      exists (
        select 1 from print_jobs j
         where j.tenant_id = ${scope.tenantId} and j.order_id = ${scope.orderId}
           and (${waitingOnActivePrinter(sql`j`)}
             or (j.status = 'withdrawn' and ${onActivePrinter(sql`j`)}
               and j.copy_label in (${sql.join(
                 receiptCopies(orderType).map((copy) => sql`${copy}`),
                 sql`, `,
               )})
               and not exists (
                 select 1 from print_jobs newer
                  where newer.tenant_id = j.tenant_id and newer.order_id = j.order_id
                    and newer.copy_label = j.copy_label
                    and (newer.created_at, newer.id) > (j.created_at, j.id)
               )))
      ) as waiting
  `);
  const row = res.rows[0];
  if (row?.out === true) return 'already_out';
  if (row?.waiting === true) return 'withdrawn';
  return 'none';
}
