import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { type Tx, getDb } from './pool.js';

// Fruehe Pruefung: tenantId muss eine UUID sein (Grenzschutz, bevor sie in SET LOCAL / Policies geht).
const TenantIdSchema = z.uuid();

// Der einzige erlaubte Weg zur Datenbank (Skill fluvo-multi-tenant). Setzt den Tenant mit
// `set_config(..., true)` **innerhalb** der Transaktion (SET LOCAL): Am Transaktionsende verfaellt
// der Wert automatisch, sodass keine Pool-Verbindung mit fremdem Tenant weitergereicht wird.
export async function withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const id = TenantIdSchema.parse(tenantId);
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${id}, true)`);
    return fn(tx);
  });
}
