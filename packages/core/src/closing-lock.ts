// Schluessel fuer den Advisory-Lock je (Tenant, Geschaeftstag). `closeBusinessDay` und der
// Endzustands-Storno nehmen ihn vor ihrer Entscheidung, so gewinnt bei gleichzeitigem Storno und
// Abschluss genau einer (ADR 0023). Der Marker `:businessday:` trennt diesen Lock-Raum von anderen
// (z. B. der seq-Vergabe `tenant:order_id`). Geht in `hashtextextended(…, 0)`.
export function closingLockKey(tenantId: string, businessDate: string): string {
  return `${tenantId}:businessday:${businessDate}`;
}
