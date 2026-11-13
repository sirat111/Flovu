import { sql } from '@fluvo/db';

// Schluessel fuer den Advisory-Lock je (Tenant, Geschaeftstag). `closeBusinessDay` und der
// Endzustands-Storno nehmen ihn vor ihrer Entscheidung, so gewinnt bei gleichzeitigem Storno und
// Abschluss genau einer (ADR 0023). Der Marker `:businessday:` trennt diesen Lock-Raum von anderen
// (z. B. der seq-Vergabe `tenant:order_id`). Geht in `hashtextextended(…, 0)`.
// Die Kennung des Tenants fuer diesen Schluessel, so wie die Datenbank eine UUID schreibt (klein, mit
// Bindestrichen). `withTenant` nimmt sie auch in Grossbuchstaben an; ohne die einheitliche Form sperrten zwei
// Wege desselben Restaurants verschiedene Schluessel und schloessen einander nicht aus.
export const LOCK_TENANT_ID = sql`current_setting('app.tenant_id')::uuid::text`;

export function closingLockKey(tenantId: string, businessDate: string): string {
  return `${tenantId}:businessday:${businessDate}`;
}
