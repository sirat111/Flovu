import { spawn } from 'node:child_process';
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

interface ScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

// Wie `spawnSync`, aber ohne den Arbeiter zu blockieren: So laufen die sechs Kindprozesse nebeneinander statt
// nacheinander. `status` ist wie dort `null`, wenn die Zeitgrenze den Prozess beendet hat.
function runScript(
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number },
): Promise<ScriptResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, options);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

describe.concurrent.each([
  ['seed', 'apps/api/seed/seed.ts', 'fluvo_pilot', ''],
  ['seed', 'apps/api/seed/seed.ts', 'fluvo_pilot_test', ''],
  // Entwicklungs-.env in die Pilot-Kopie kopiert, nur der Projektname geändert.
  ['seed', 'apps/api/seed/seed.ts', 'fluvo', 'fluvo-pilot'],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo_pilot', ''],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo_pilot_test', ''],
  ['demo', 'apps/api/demo/demo.ts', 'fluvo', 'fluvo-pilot'],
])('%s (%s) against the database %s in project "%s"', (_name, script, database, project) => {
  it('aborts with "Abbruch", names the pilot rule and exits non-zero before loading the core', async () => {
    const port = await closedPort();
    const result = await runScript(
      ['--import', './apps/api/demo/enable-ts.mjs', '--import', reportCoreLoad, script],
      { cwd: root, env: minimalEnv(port, database, project), timeout: 60_000 },
    );
    expect(result.status).not.toBe(0);
    expect(result.status).not.toBeNull();
    // seed wirft (stderr), demo meldet den Fehler über die eigene Ausgabe (stdout).
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('Abbruch');
    expect(output).toContain('Pilot-Datenbank');
    expect(output).not.toContain(CORE_LOADED);
  }, 70_000);
});
