import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { runInTransactionOn } from '../pool-core.js';
import { getOperatorPool } from './pool.js';
import { asOperatorTx, type OperatorTx } from './tx.js';

// Eine Transaktion als `fluvo_operator` für genau einen Kunden (ADR 0069, Nachtrag 2026-12-16 Punkt 3): Die
// Schreib-Policies der Tabellen mit Kunden-Kennung lassen nur die Zeile zu, deren Kennung hier gesetzt ist. Die
// Einstellung gilt nur für diese Transaktion, deshalb eine eigene statt einer fremden. Die einzige Stelle, die sie
// setzt; packages/db/test/operator-setting-rule.test.ts verbietet den Umweg im übrigen Betreiber-Code.
//
// Nicht in `index.ts`: Nach außen gehen nur benannte Funktionen, die den Kunden einmal entgegennehmen.
const CustomerIdSchema = z.uuid();

export async function withOperatorCustomer<T>(
  tenantId: string,
  fn: (tx: OperatorTx) => Promise<T>,
): Promise<T> {
  const customerId = CustomerIdSchema.parse(tenantId);
  return runInTransactionOn(getOperatorPool(), async (plain) => {
    const tx = asOperatorTx(plain);
    await tx.execute(sql`select set_config('app.operator_customer_id', ${customerId}, true)`);
    return fn(tx);
  });
}
