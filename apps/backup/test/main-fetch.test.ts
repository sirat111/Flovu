import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Der Einstieg im Modus fetch als eigener Prozess: Meldungen gehen nach stderr, stdout trägt höchstens
// den Namen der geholten Sicherung. Er braucht den Ort des Speichers, aber keine Zugänge zu Datenbank
// oder Probe — und den Zugang zum Speicher nur über stdin. Kein Test hier erreicht das Netz: Jeder
// endet vor der ersten Anfrage an den Speicher.

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const NAME = 'fluvo-fluvo-20261116T010000Z.dump.age';

const LOCATION = {
  FLOVU_BACKUP_S3_ENDPOINT: 'https://s3.example.invalid',
  FLOVU_BACKUP_S3_REGION: 'eu-test-1',
  FLOVU_BACKUP_S3_BUCKET: 'fluvo-test-bucket',
};

// Nur, was Node zum Starten braucht, und die genannten Einstellungen.
function envWith(settings: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ['PATH', 'SystemRoot']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return { ...env, ...settings };
}

type Outcome = { code: number | null; stdout: string; stderr: string };

function runMain(
  args: readonly string[],
  settings: Readonly<Record<string, string>>,
  stdin = '',
): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN, ...args], {
      env: envWith(settings),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

// Wie ein Betreiber, dessen Leitung für Meldungen schon zu ist: stderr des Kindes wird sofort geschlossen.
function runMainWithoutStderr(
  args: readonly string[],
  settings: Readonly<Record<string, string>>,
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN, ...args], {
      env: envWith(settings),
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
    });
    child.stderr.destroy();
    child.on('error', reject);
    child.on('close', (code) => resolve(code));
    child.stdin.end();
  });
}

function events(stderr: string): unknown[] {
  return stderr
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line));
}

describe('main fetch', () => {
  it('refuses a path as name with exit 2, a line on stderr and nothing on stdout', async () => {
    const outcome = await runMain(['fetch', `../${NAME}`], { ...LOCATION });
    expect(outcome.code).toBe(2);
    expect(outcome.stdout).toBe('');
    expect(events(outcome.stderr)).toEqual([
      expect.objectContaining({ event: 'fetch_failed', reason: 'name_invalid' }),
    ]);
  });

  it('names the missing location of the storage, and nothing about database or probe', async () => {
    const outcome = await runMain(['fetch', '--latest'], {});
    expect(outcome.code).toBe(2);
    expect(outcome.stdout).toBe('');
    const problems = events(outcome.stderr).map((event) => JSON.stringify(event));
    expect(problems).toEqual([
      expect.stringContaining('FLOVU_BACKUP_S3_ENDPOINT'),
      expect.stringContaining('FLOVU_BACKUP_S3_REGION'),
      expect.stringContaining('FLOVU_BACKUP_S3_BUCKET'),
    ]);
    expect(problems.join('\n')).not.toMatch(/DB_|PROBE_|AGE_RECIPIENT|ACCESS_KEY|SECRET/);
  });

  it('does not fall back to the access of the server when stdin is empty', async () => {
    const outcome = await runMain(['fetch', NAME], {
      ...LOCATION,
      FLOVU_BACKUP_S3_ACCESS_KEY_ID: 'SERVERKEYID4716',
      FLOVU_BACKUP_S3_SECRET_ACCESS_KEY: 'Server-Geheim-4717',
    });
    expect(outcome.code).toBe(1);
    expect(outcome.stdout).toBe('');
    expect(events(outcome.stderr)).toEqual([
      expect.objectContaining({ event: 'fetch_failed', reason: 'credentials_missing' }),
    ]);
    expect(outcome.stderr).not.toMatch(/SERVERKEYID4716|Server-Geheim-4717/);
  });

  it('refuses malformed credentials before asking the storage', async () => {
    const outcome = await runMain(['fetch', '--latest'], { ...LOCATION }, 'FAKEREADKEY4718\n');
    expect(outcome.code).toBe(1);
    expect(outcome.stdout).toBe('');
    expect(events(outcome.stderr)).toEqual([
      expect.objectContaining({ event: 'fetch_failed', reason: 'credentials_invalid' }),
    ]);
    expect(outcome.stderr).not.toContain('FAKEREADKEY4718');
  });
});

// Ein gebrochenes Rohr für Meldungen darf den Lauf nicht abstürzen lassen: Der Exit-Code bleibt der des
// Laufs, hier die Ablehnung des Namens (2) statt eines Absturzes.
describe('main fetch and decrypt with a broken stderr', () => {
  it.each(['fetch', 'decrypt'])('%s keeps its own exit code', async (mode) => {
    await expect(runMainWithoutStderr([mode, `../${NAME}`], { ...LOCATION })).resolves.toBe(2);
  });
});
