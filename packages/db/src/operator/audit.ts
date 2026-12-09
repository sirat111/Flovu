import { OperatorAuditEntrySchema, type OperatorAuditEntry } from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import type { OperatorTx } from './tx.js';

// Ein Eintrag im Protokoll des Betreiber-Bereichs (ADR 0069 A, ADR 0070 Punkt 6). `fluvo_operator` darf nur
// `action`, `account_id` und `via` einfuegen; der Insert des Query-Builders nennt jede Spalte und scheitert deshalb
// (siehe Schema). Parametrisiert, kein zusammengesetztes SQL.
//
// Der Typ verlangt einen geprueften Eintrag; geprueft wird trotzdem hier an der Grenze, weil ein Cast den Typ umgehen
// kann. Ein ungueltiger Eintrag ist ein Fehler im Betreiber-Code, kein erwartbarer Fall: Er wirft, bevor etwas
// geschrieben wird. Die Datenbank prueft Liste, Konto und Weg noch einmal (CHECK in Migration 0056).
export async function appendOperatorAudit(
  tx: OperatorTx,
  entry: OperatorAuditEntry,
): Promise<void> {
  const checked = OperatorAuditEntrySchema.parse(entry);
  await tx.execute(
    sql`insert into operator_audit_log (action, account_id, via)
        values (${checked.action}, ${checked.accountId}, ${checked.via})`,
  );
}
