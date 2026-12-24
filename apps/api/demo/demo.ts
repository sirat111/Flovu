import { assertLocalTestDatabase } from '@fluvo/db/testing/assert-local-db';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Einstieg von `pnpm demo`. Die Vorführung setzt die Datenbank zurück; der Schutz davor steht hier, damit er
// greift, bevor die Anwendung überhaupt geladen wird. Der Ablauf selbst steht in demo-run.ts.
try {
  assertLocalTestDatabase(process.env);
  const { runDemo } = await import('./demo-run.js');
  await runDemo();
} catch (error: unknown) {
  process.stdout.write(`\n[FEHLER] ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
