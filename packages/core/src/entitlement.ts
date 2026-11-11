import type { Tx } from '@fluvo/db';

// Ist ein Modul fuer einen Tenant freigeschaltet (ADR 0056 Punkt 7)? Heute gehoeren alle Module zur
// Grundausstattung, deshalb immer `true`. Die Naht besteht trotzdem: Der Verteiler fragt hier je Tenant in
// dessen Transaktion, sodass ein kostenpflichtiges Modul spaeter eine Datenfrage ist, kein neuer Weg.
export function hasEntitlement(_tx: Tx, _tenantId: string, _moduleKey: string): Promise<boolean> {
  return Promise.resolve(true);
}
