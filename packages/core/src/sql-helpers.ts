import { pgError, sql, type AppendOrderEventResult, type Tx } from '@fluvo/db';
import type { OrderEventType } from '@fluvo/schemas';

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

// Wem gehoert ein Idempotenz-Schluessel? `free`: noch nicht vergeben. `same`: dieselbe Aktion auf derselben
// Bestellung, also eine Wiederholung. `other`: eine andere Bestellung oder ein anderer Befehl; der Befehl lehnt
// dann typisiert ab, bevor er etwas schreibt. Die Bestell-ID wird klein verglichen, wie die Datenbank sie
// liefert, denn die Eingabe darf die UUID gross schreiben.
export type KeyUse = 'free' | 'same' | 'other';

export async function keyUseOf(
  tx: Tx,
  key: string,
  type: OrderEventType,
  orderId: string,
): Promise<KeyUse> {
  const res = await tx.execute<{ order_id: string | null; type: string }>(sql`
    select order_id, type from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return 'free';
  return row.type === type && row.order_id === orderId.toLowerCase() ? 'same' : 'other';
}

// Hat der Befehl tatsaechlich geaendert, MUSS `appendOrderEvent` ein neues Ereignis liefern. Ein
// `already_recorded` hiesse: Zustand und Protokoll liefen still auseinander → laut werfen. Einen fremd
// vergebenen Schluessel fangen die Befehle vorher mit `keyUseOf` ab; trifft er hier doch ein (zwei Anfragen
// mit demselben Schluessel gleichzeitig), ist schon geschrieben, und nur der Wurf rollt es zurueck.
export function assertRecorded(event: AppendOrderEventResult, message: string): void {
  if (event.status === 'idempotency_key_reused') {
    throw new Error(`${message}: idempotency_key gleichzeitig für ein anderes Ereignis verwendet`);
  }
  if (event.status !== 'recorded') {
    throw new Error(message);
  }
}

// Unique-Verletzung (SQLSTATE 23505) auf genau dem genannten Constraint.
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  const pg = pgError(error);
  return pg.code === UNIQUE_VIOLATION && pg.constraint === constraint;
}
