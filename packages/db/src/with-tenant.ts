import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { type Tx, runInTransaction } from './pool.js';

const TenantIdSchema = z.uuid();

// Der einzige erlaubte Weg zur Datenbank. Der Tenant gilt transaktionslokal (SET LOCAL) und verfaellt
// am Transaktionsende, sodass keine Pool-Verbindung einen fremden Tenant weitertraegt.
export async function withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const id = TenantIdSchema.parse(tenantId);
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${id}, true)`);
    return fn(tx);
  });
}
