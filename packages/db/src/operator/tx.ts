import type { SQLWrapper } from 'drizzle-orm';
import type { Tx } from '../pool-core.js';

// Transaktions-Typ des Betreiber-Bereichs (ADR 0071): dieselbe Transaktion wie `Tx`, nur `execute` nimmt als Zeilentyp
// jede Objektform, auch ein `interface`. Drizzle verlangt dort `Record<string, unknown>`, was ein Interface ohne
// Index-Signatur nicht erfuellt; der Zeilentyp ist ohnehin nur eine Zusage an den Compiler, geprueft wird zur Laufzeit
// nichts. Text nimmt `execute` nicht an, nur `sql`-Bausteine: Text liesse sich zusammensetzen, ein Baustein bindet jeden
// Wert als Parameter. Alles andere (Query-Builder, Sperren) bleibt unveraendert.
export interface OperatorQueryResult<TRow> {
  readonly rows: TRow[];
  readonly rowCount: number | null;
}

export type OperatorTx = Omit<Tx, 'execute'> & {
  execute<TRow extends object = Record<string, unknown>>(
    query: SQLWrapper,
  ): Promise<OperatorQueryResult<TRow>>;
};

export function asOperatorTx(tx: Tx): OperatorTx {
  // Dasselbe Objekt; nur die Zusage an den Zeilentyp von `execute` ist weiter gefasst (siehe oben). Eine Huelle muesste
  // das Verhalten von drizzle (Sperren, Unter-Transaktionen) nachbauen.
  return tx as unknown as OperatorTx;
}
