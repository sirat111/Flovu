import { sql } from 'drizzle-orm';
import { getDb } from './pool.js';

// Mini-Abfrage der Erreichbarkeitsprüfung (`GET /api/health`, ADR 0013): beweist nur, dass die
// Datenbank mit der Laufzeitrolle antwortet. Bewusst ohne `withTenant`: sie liest keine Tabelle und
// berührt keine Mandantendaten, also gibt es nichts, was RLS schützen müsste. Kein Rückgabewert — nach
// außen gibt es nur „geht“ oder einen Fehler.
export async function pingDatabase(): Promise<void> {
  await getDb().execute(sql`select 1`);
}
