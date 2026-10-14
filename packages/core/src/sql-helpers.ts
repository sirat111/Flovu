import { pgError, sql, type AppendOrderEventResult } from '@fluvo/db';

// Gemeinsame SQL-Helfer der Kern-Befehle. Nur intern — bewusst NICHT aus index.ts exportiert.

// Tenant aus dem Transaktions-Kontext, den der Aufrufer per `withTenant` (`SET LOCAL app.tenant_id`)
// gesetzt hat.
export const TENANT = sql`current_setting('app.tenant_id')::uuid`;

const UNIQUE_VIOLATION = '23505';

// Betroffene Zeilenzahl eines UPDATE/INSERT (node-postgres QueryResult.rowCount). Optional typisiert,
// damit kein `as`-Cast noetig ist; fehlt der Wert, zaehlt 0.
export function rowCountOf(res: { readonly rowCount?: number | null }): number {
  return res.rowCount ?? 0;
}

// Unter einer `for update`-Sperre MUSS ein bedingtes UPDATE bei beabsichtigter Aenderung mindestens eine
// Zeile treffen. 0 Zeilen hiesse: der Zustand hat sich trotz gehaltener Sperre geaendert — eine verletzte
// Invariante. Dann laut werfen (unerwartet), statt still nichts zu tun. Die Meldung nennt den Befehl und
// enthaelt nie Personendaten.
export function assertAffected(res: { readonly rowCount?: number | null }, message: string): void {
  if (rowCountOf(res) === 0) {
    throw new Error(message);
  }
}

// Hat der Befehl tatsaechlich geaendert, MUSS `appendOrderEvent` ein neues Ereignis liefern. Ein
// `already_recorded` hiesse: Zustand und Protokoll liefen still auseinander → laut werfen.
export function assertRecorded(event: AppendOrderEventResult, message: string): void {
  if (event.status !== 'recorded') {
    throw new Error(message);
  }
}

// Unique-Verletzung (SQLSTATE 23505) auf genau dem genannten Constraint.
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  const pg = pgError(error);
  return pg.code === UNIQUE_VIOLATION && pg.constraint === constraint;
}
