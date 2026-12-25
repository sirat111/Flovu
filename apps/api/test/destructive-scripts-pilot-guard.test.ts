import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { SCRIPT_TEST_TIMEOUT_MS, runScript } from './helpers/run-script.js';

// `pnpm seed` und `pnpm demo` setzen die Datenbank zurück. Auf eine Pilot-DB gerichtet, brechen beide
// ab, bevor sie sich überhaupt verbinden: Der Port ist hier geschlossen, ein Abbruch mit Hinweis auf
// die Pilot-DB kommt also aus dem Lösch-Schutz, nicht aus einer Verbindung. `fluvo_pilot_test` endet
// auf _test und wäre ohne die Pilot-Regel freigegeben.

async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

function pilotEnv(port: number, database: string, project: string): NodeJS.ProcessEnv {
  return {
    PGHOST: '127.0.0.1',
    PGPORT: String(port),
    PGDATABASE: database,
    COMPOSE_PROJECT_NAME: project,
    FLOVU_MIGRATOR_USER: 'fluvo_migrator',
    FLOVU_MIGRATOR_PASSWORD: 'not-a-real-password',
  };
}

// Meldet im Kindprozess, sobald der Kern geladen wird. Der Schutz muss vorher greifen: Sonst lädt jeder Abbruch
// erst die ganze Anwendung und läuft auf einem ausgelasteten Rechner in die Zeitgrenze.
const CORE_LOADED = 'core-was-loaded';
const reportCoreLoad = `data:text/javascript,${encodeURIComponent(`
  import { registerHooks } from 'node:module';
  registerHooks({
    load(url, context, nextLoad) {
      if (url.includes('/packages/core/')) process.stderr.write('${CORE_LOADED}');
      return nextLoad(url, context);
    },
  });
`)}`;

// Nebeneinander: Sechs Prozesse nacheinander dauerten ein Vielfaches.
describe.concurrent.each([
  ['seed', 'apps/api/seed/seed.ts', 'fluvo_pilot', ''],
  ['seed', 'apps/api/seed/seed.ts', 'fluvo_pilot_test', ''],
  // Entwicklungs-.env in die Pilot-Kopie kopiert, nur der Projektname geändert.
  ['seed', 'apps/api/seed/seed.ts', 'fluvo', 'fluvo-pilot'],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo_pilot', ''],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo_pilot_test', ''],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo', 'fluvo-pilot'],
])('%s (%s) against the database %s in project "%s"', (_name, script, database, project) => {
  it(
    'aborts with "Abbruch", names the pilot rule and exits non-zero before loading the core',
    async ({ signal }) => {
      const port = await closedPort();
      const result = await runScript(['--import', reportCoreLoad, script], {
        env: pilotEnv(port, database, project),
        signal,
      });
      expect(result.status).not.toBe(0);
      expect(result.status).not.toBeNull();
      // seed wirft (stderr), demo meldet den Fehler über die eigene Ausgabe (stdout).
      const output = `${result.stdout}${result.stderr}`;
      expect(output).toContain('Abbruch');
      expect(output).toContain('Pilot-Datenbank');
      expect(output).not.toContain(CORE_LOADED);
    },
    SCRIPT_TEST_TIMEOUT_MS,
  );
});
