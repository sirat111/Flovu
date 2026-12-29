import { sql, type Tx } from '@fluvo/db';

// Schluessel fuer den Advisory-Lock je (Tenant, Geschaeftstag). `closeBusinessDay`, `reopenBusinessDay` und der
// Endzustands-Storno nehmen ihn vor ihrer Entscheidung, so gewinnt bei gleichzeitigem Storno und Abschluss genau
// einer (ADR 0023). Der Marker `:businessday:` trennt diesen Lock-Raum von anderen (z. B. der seq-Vergabe
// `tenant:order_id`). Geht in `hashtextextended(…, 0)`.
// Die Kennung des Tenants fuer diesen Schluessel, so wie die Datenbank eine UUID schreibt (klein, mit
// Bindestrichen). `withTenant` nimmt sie auch in Grossbuchstaben an; ohne die einheitliche Form sperrten zwei
// Wege desselben Restaurants verschiedene Schluessel und schloessen einander nicht aus.
export const LOCK_TENANT_ID = sql`current_setting('app.tenant_id')::uuid::text`;

export function closingLockKey(tenantId: string, businessDate: string): string {
  return `${tenantId}:businessday:${businessDate}`;
}

// Exklusiv bis zum Ende der Transaktion: Abschliessen, Wieder-Oeffnen (ADR 0082) und Endzustands-Storno desselben
// Geschaeftstags laufen nacheinander, und solange legt niemand eine Bestellung an (`business-day-gate.ts`).
export async function lockBusinessDay(tx: Tx, businessDate: string): Promise<void> {
  const tenantRes = await tx.execute<{ tid: string }>(sql`select ${LOCK_TENANT_ID} as tid`);
  const tid = tenantRes.rows[0]?.tid;
  if (tid === undefined) throw new Error('lockBusinessDay: app.tenant_id nicht gesetzt');
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${closingLockKey(tid, businessDate)}, 0))`,
  );
}
