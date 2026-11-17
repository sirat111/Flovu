import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// `pnpm seed` und `pnpm demo` setzen die Datenbank zurück. Auf eine Pilot-DB gerichtet, brechen beide
// ab, bevor sie sich überhaupt verbinden: Der Port ist hier geschlossen, ein Abbruch mit Hinweis auf
// die Pilot-DB kommt also aus dem Lösch-Schutz, nicht aus einer Verbindung. `fluvo_pilot_test` endet
// auf _test und wäre ohne die Pilot-Regel freigegeben.

const root = fileURLToPath(new URL('../../..', import.meta.url));

async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

// Nur das Nötigste für den Kindprozess — keine Zugangsdaten aus der Umgebung des Testlaufs.
function minimalEnv(port: number, database: string, project: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PGHOST: '127.0.0.1',
    PGPORT: String(port),
    PGDATABASE: database,
    COMPOSE_PROJECT_NAME: project,
    FLOVU_MIGRATOR_USER: 'fluvo_migrator',
    FLOVU_MIGRATOR_PASSWORD: 'not-a-real-password',
  };
  for (const name of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

describe.each([
  ['seed', 'apps/api/seed/seed.ts', 'fluvo_pilot', ''],
  ['seed', 'apps/api/seed/seed.ts', 'fluvo_pilot_test', ''],
  // Entwicklungs-.env in die Pilot-Kopie kopiert, nur der Projektname geändert.
  ['seed', 'apps/api/seed/seed.ts', 'fluvo', 'fluvo-pilot'],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo_pilot', ''],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo_pilot_test', ''],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo', 'fluvo-pilot'],
])('%s (%s) against the database %s in project "%s"', (_name, script, database, project) => {
  it('aborts with "Abbruch", names the pilot rule and exits non-zero', async () => {
    const port = await closedPort();
    const result = spawnSync(
      process.execPath,
      ['--import', './apps/api/demo/enable-ts.mjs', script],
      { cwd: root, env: minimalEnv(port, database, project), encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status).not.toBe(0);
    expect(result.status).not.toBeNull();
    // seed wirft (stderr), demo meldet den Fehler über die eigene Ausgabe (stdout).
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('Abbruch');
    expect(output).toContain('Pilot-Datenbank');
  }, 70_000);
});
