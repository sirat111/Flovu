import { OperatorAuditActionSchema, type OperatorAuditAction } from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import type { Tx } from '../pool-core.js';

// Ein Eintrag im Protokoll des Betreiber-Bereichs (ADR 0069 A). `fluvo_operator` darf nur die Spalte `action`
// einfuegen; der Insert des Query-Builders nennt jede Spalte und scheitert deshalb (siehe Schema). Parametrisiert,
// kein zusammengesetztes SQL.
//
// `action` ist ein fester Name der Handlung, kein Freitext. Der Typ verlangt einen geprueften Namen; geprueft wird
// trotzdem hier an der Grenze, weil ein Cast den Typ umgehen kann. Ein ungueltiger Name ist ein Fehler im
// Betreiber-Code, kein erwartbarer Fall: Er wirft, bevor etwas geschrieben wird. Die Datenbank prueft dasselbe
// Muster noch einmal (CHECK in Migration 0053).
export async function appendOperatorAudit(tx: Tx, action: OperatorAuditAction): Promise<void> {
  const checked = OperatorAuditActionSchema.parse(action);
  await tx.execute(sql`insert into operator_audit_log (action) values (${checked})`);
}
