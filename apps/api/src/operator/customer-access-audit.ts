import { appendOperatorAudit, withOperator } from '@fluvo/db/operator';
import type { OperatorAuditEntry, OperatorAuditVia } from '@fluvo/schemas';
import type { StaffAccessAuditEntry } from '../staff-access/access-audit.js';
import type { CustomerAccessRequest } from './customer-access.js';

// Beginn und Ende des Zugriffs auf den Betrieb eines Restaurants im Betreiber-Protokoll (ADR 0075 Punkt 4): Konto,
// Restaurant und Handlung, beim Ende dazu der Grund (Migration 0072), sonst nichts. Die Zeit setzt die Datenbank.
// Geschrieben wird als `fluvo_operator`; die Einhaengestelle reicht diese Funktion an den Ordner der Zugriffs-Sitzung
// weiter, der selbst keinen Betreiber-Code kennt (Nachtrag 2026-12-14 Punkt 5).

// Auch ein Ende, das der Aufraeum-Takt oder das Verdraengen schreibt, ist `web`: Der Weg benennt, worueber der Zugriff
// lief, nicht, was sein Ende ausloeste. `server_command` steht fuer Befehle eines Menschen am Server.
const VIA: OperatorAuditVia = 'web';

function auditEntryOf(entry: StaffAccessAuditEntry): OperatorAuditEntry {
  const subject = { accountId: entry.accountId, customerTenantId: entry.tenantId, via: VIA };
  return entry.event === 'started'
    ? { action: 'operator.customer_access_started', ...subject }
    : { action: 'operator.customer_access_ended', ...subject, endReason: entry.reason };
}

// Die Anfrage nach einem Zugriff, bevor ihr Ticket entsteht (Nachtrag 2026-12-25, Migration 0075): Auch ein nie
// benutztes Ticket hat damit eine Zeile, mit Konto und Restaurant. Nur im Betreiber-Protokoll; im Betrieb des Restaurants
// ist noch nichts geschehen.
export async function writeCustomerAccessRequest(request: CustomerAccessRequest): Promise<void> {
  await withOperator((tx) =>
    appendOperatorAudit(tx, {
      action: 'operator.customer_access_requested',
      accountId: request.accountId,
      customerTenantId: request.tenantId,
      via: VIA,
    }),
  );
}

export async function writeCustomerAccessAudit(entry: StaffAccessAuditEntry): Promise<void> {
  await withOperator((tx) => appendOperatorAudit(tx, auditEntryOf(entry)));
}
