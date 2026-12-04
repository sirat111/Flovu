import { sql, type Tx } from '@fluvo/db';
import { PrintCopyLabelSchema, type CopyPrintState } from '@fluvo/schemas';
import { onPaper, waitingOnActivePrinter } from './paper-rule.js';

// Wo der Bon jedes Exemplars steht, für die Annahme direkt nach dem Ändern (FA-11: der geänderte Bon wird nur
// angeboten). Draußen ist ein Exemplar, sobald ein Auftrag auf Papier ist (`onPaper`): auch bei verlorener Bestätigung,
// nicht nach „nochmal“ oder einem gemeldeten Fehlschlag. Sonst wartet es, wenn ein Auftrag an einem aktiven Drucker
// wartet; sonst ist es gescheitert, wenn sein jüngster Auftrag gescheitert ist. Nur Exemplare mit mindestens einem
// Auftrag, Station zuerst. Gelesen in der Transaktion der Änderungs-Route, ohne Sperre: Das Abholen sperrt erst den
// Auftrag, dann die Bestellung, die Änderung hält die Bestellung — so entsteht kein Zyklus.
export async function readCopyPrintStates(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderId: string },
): Promise<CopyPrintState[]> {
  const res = await tx.execute<{
    copy_label: string;
    out: boolean;
    pending: boolean;
    failed: boolean;
  }>(sql`
    select j.copy_label,
           bool_or(${onPaper(sql`j`)}) as out,
           bool_or(${waitingOnActivePrinter(sql`j`)}) as pending,
           (array_agg(j.status order by j.created_at desc, j.id desc))[1] = 'failed' as failed
      from print_jobs j
     where j.tenant_id = ${scope.tenantId} and j.order_id = ${scope.orderId}
     group by j.copy_label
     order by case j.copy_label when 'station' then 0 when 'fahrer_kunde' then 1 else 2 end
  `);
  return res.rows.map((row) => ({
    copy_label: PrintCopyLabelSchema.parse(row.copy_label),
    print: row.out ? 'out' : row.pending ? 'pending' : row.failed ? 'failed' : 'none',
  }));
}
