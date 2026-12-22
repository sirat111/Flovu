import { OperatorAuditEntrySchema, type OperatorAuditEntry } from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import type { OperatorTx } from './tx.js';

// Ein Eintrag im Protokoll des Betreiber-Bereichs (ADR 0069 A, ADR 0071 Punkt 6). `fluvo_operator` darf nur
// `action`, `account_id`, `via`, `customer_tenant_id`, `changed_fields` und `end_reason` einfuegen; der Insert des
// Query-Builders nennt jede Spalte und scheitert deshalb (siehe Schema). Parametrisiert, kein zusammengesetztes SQL.
//
// Der Typ verlangt einen geprueften Eintrag; geprueft wird trotzdem hier an der Grenze, weil ein Cast den Typ umgehen
// kann. Ein ungueltiger Eintrag ist ein Fehler im Betreiber-Code, kein erwartbarer Fall: Er wirft, bevor etwas
// geschrieben wird. Die Datenbank prueft Liste, Konto, Weg, Kunde, Feldnamen und Grund noch einmal (CHECKs der
// Tabelle).
export async function appendOperatorAudit(
  tx: OperatorTx,
  entry: OperatorAuditEntry,
): Promise<void> {
  const checked = OperatorAuditEntrySchema.parse(entry);
  const customerTenantId = 'customerTenantId' in checked ? checked.customerTenantId : null;
  // Als ein Parameter: Eine Liste direkt im Baustein zerlegte drizzle in einzelne Werte.
  const changedFields = sql.param('changedFields' in checked ? checked.changedFields : null);
  const endReason = 'endReason' in checked ? checked.endReason : null;
  await tx.execute(
    sql`insert into operator_audit_log (action, account_id, via, customer_tenant_id, changed_fields, end_reason)
        values (${checked.action}, ${checked.accountId}, ${checked.via}, ${customerTenantId}, ${changedFields}, ${endReason})`,
  );
}
