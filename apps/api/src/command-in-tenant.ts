import { withTenant, type Tx } from '@fluvo/db';
import {
  checkOutcome,
  type BodySchema,
  type CheckedOutcome,
  type CommandOutcome,
  type Covered,
  type ReadBy,
} from './http-result.js';

// Ein Befehl in der Transaktion des Restaurants, sein Ergebnis noch darin geprueft: Verletzt die Antwort ihr Schema,
// rollt die Transaktion zurueck. Der Fehler, den der Client dann sieht, stimmt, und eine Wiederholung bucht nichts
// doppelt. Schemas (zuerst das des Erfolgs, dann die der Ablehnungen mit Einzelheiten) und Typ-Pruefung wie bei `checkOutcome`.
export function commandInTenant<
  Result extends CommandOutcome,
  Ok extends CommandOutcome,
  const Conflicts extends readonly BodySchema<CommandOutcome>[] = [],
>(
  tenantId: string,
  schemas: readonly [BodySchema<Ok>, ...Conflicts],
  run: (tx: Tx) => Promise<Result & Covered<Result, Ok | ReadBy<Conflicts[number]>>>,
): Promise<CheckedOutcome> {
  const [ok, ...conflicts] = schemas;
  return withTenant(tenantId, async (tx) =>
    checkOutcome<Result, Ok, Conflicts>(await run(tx), ok, ...conflicts),
  );
}
