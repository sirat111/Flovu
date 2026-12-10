import { describe, expect, it } from 'vitest';
import { sql, type OperatorTx } from '@fluvo/db/operator';

// Die Betreiber-Transaktion nimmt nur SQL-Bausteine an, keinen Text (Regel „keine zusammengesetzten SQL-Strings“,
// .claude/rules/security.md): Ein Text liesse sich zusammensetzen, ein `sql`-Baustein bindet jeden Wert als Parameter.
// Geprueft vom Compiler; die Funktion laeuft nie.

function queries(tx: OperatorTx) {
  return [
    () => tx.execute(sql`select 1`),
    // @ts-expect-error -- Text statt eines `sql`-Bausteins
    () => tx.execute('select 1'),
  ];
}

describe('OperatorTx.execute', () => {
  it('takes only sql building blocks', () => {
    expect(typeof queries).toBe('function');
  });
});
