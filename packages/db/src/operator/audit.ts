import { OperatorAuditEntrySchema, type OperatorAuditEntry } from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import type { OperatorTx } from './tx.js';

// Ein Eintrag im Protokoll des Betreiber-Bereichs (ADR 0069 A, ADR 0071 Punkt 6). `fluvo_operator` darf nur
// `action`, `account_id`, `via` und `customer_tenant_id` einfuegen; der Insert des Query-Builders nennt jede Spalte und
// scheitert deshalb (siehe Schema). Parametrisiert, kein zusammengesetztes SQL.
//
// Der Typ verlangt einen geprueften Eintrag; geprueft wird trotzdem hier an der Grenze, weil ein Cast den Typ umgehen
// kann. Ein ungueltiger Eintrag ist ein Fehler im Betreiber-Code, kein erwartbarer Fall: Er wirft, bevor etwas
// geschrieben wird. Die Datenbank prueft Liste, Konto, Weg und Kunde noch einmal (CHECK in Migration 0057 und 0060).
export async function appendOperatorAudit(
  tx: OperatorTx,
  entry: OperatorAuditEntry,
): Promise<void> {
  const checked = OperatorAuditEntrySchema.parse(entry);
  const customerTenantId = 'customerTenantId' in checked ? checked.customerTenantId : null;
  await tx.execute(
    sql`insert into operator_audit_log (action, account_id, via, customer_tenant_id)
        values (${checked.action}, ${checked.accountId}, ${checked.via}, ${customerTenantId})`,
  );
}
