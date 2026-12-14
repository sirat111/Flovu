import { appendOperatorAudit, withOperator } from '@fluvo/db/operator';
import type { OperatorCustomerAuditAction } from '@fluvo/schemas';
import type { StaffAccessAuditEntry } from '../staff-access/access-audit.js';

// Beginn und Ende des Zugriffs auf den Betrieb eines Restaurants im Betreiber-Protokoll (ADR 0075 Punkt 4): Konto,
// Restaurant und Handlung, sonst nichts. Die Zeit setzt die Datenbank. Geschrieben wird als `fluvo_operator`; die
// Einhaengestelle reicht diese Funktion an den Ordner der Zugriffs-Sitzung weiter, der selbst keinen Betreiber-Code
// kennt (Nachtrag 2026-12-14 Punkt 5).

const ACTIONS: Readonly<Record<StaffAccessAuditEntry['event'], OperatorCustomerAuditAction>> = {
  started: 'operator.customer_access_started',
  ended: 'operator.customer_access_ended',
};

export async function writeCustomerAccessAudit(entry: StaffAccessAuditEntry): Promise<void> {
  await withOperator((tx) =>
    appendOperatorAudit(tx, {
      action: ACTIONS[entry.event],
      accountId: entry.accountId,
      customerTenantId: entry.tenantId,
      // Auch ein Ende, das der Aufraeum-Takt oder das Verdraengen schreibt, ist `web`: Der Weg benennt, worueber der
      // Zugriff lief, nicht, was sein Ende ausloeste. `server_command` steht fuer Befehle eines Menschen am Server.
      via: 'web',
    }),
  );
}
