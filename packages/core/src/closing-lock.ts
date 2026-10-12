// Reine Regel (AP-024, Plan B5; ADR 0023 Punkt 6): Der Schluessel fuer den transaktionsgebundenen
// Advisory-Lock je (Tenant, Geschaeftstag). `closeBusinessDay` UND der Endzustands-Storno nehmen vor
// der Entscheidung `pg_advisory_xact_lock` auf einen aus `tenant_id` + `business_date` abgeleiteten
// Schluessel — so gewinnt bei gleichzeitigem Storno/Abschluss genau einer, nie beide. Die Ableitung ist
// DETERMINISTISCH (gleiche Eingabe → gleicher Schluessel) und KOLLISIONSFREI je Tenant+Tag (ein anderer
// Tenant oder ein anderer Tag ergibt einen anderen Schluessel). Rueckgabe ist die String-Form, die in
// `hashtextextended(…, 0)` geht (Muster `appendOrderEvent` mit `tenant || ':' || order_id`).
//
// Deterministische, kollisionsfreie String-Form aus Tenant + Tag + festem Zweck-Marker. Der Marker
// (`:businessday:`) trennt diesen Lock-Zweck von anderen (z. B. der seq-Vergabe `tenant:order_id`),
// sodass sich die Lock-Raeume nicht ueberschneiden. Geht in `hashtextextended(…, 0)`.
export function closingLockKey(tenantId: string, businessDate: string): string {
  return `${tenantId}:businessday:${businessDate}`;
}
