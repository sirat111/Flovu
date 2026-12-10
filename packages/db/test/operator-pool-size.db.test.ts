import { describe, expect, it } from 'vitest';
import { limitOperatorPool, operatorPoolMax, sql, withOperator } from '@fluvo/db/operator';

// Groesse des Betreiber-Pools. Die Rolle `fluvo_operator` hat `CONNECTION LIMIT 3` (Rollen-Skript): Der Server haelt
// hoechstens zwei Verbindungen, ein Konto-Befehl als eigener Prozess daneben hoechstens eine (ADR 0071 Punkt 7).
// Vitest gibt jeder Testdatei ein eigenes Modul, der Pool hier ist also noch nicht entstanden.

async function backendPid(): Promise<number> {
  const result = await withOperator((tx) =>
    tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`),
  );
  return Number(result.rows[0]?.pid);
}

describe('operator pool size', () => {
  it('is two by default, can be lowered to one before first use and then holds one connection', async () => {
    expect(operatorPoolMax()).toBe(2);
    expect(() => limitOperatorPool(0)).toThrow();
    expect(() => limitOperatorPool(3)).toThrow();
    limitOperatorPool(1);

    // Gleichzeitige Transaktionen teilen sich die eine Verbindung, statt eine zweite zu oeffnen.
    const pids = await Promise.all([backendPid(), backendPid(), backendPid()]);
    expect(new Set(pids).size).toBe(1);
    expect(operatorPoolMax()).toBe(1);

    // Nach dem ersten Gebrauch waere die Einstellung wirkungslos; der Aufruf scheitert laut.
    expect(() => limitOperatorPool(1)).toThrow();
  });
});
