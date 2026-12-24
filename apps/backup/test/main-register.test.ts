import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Der Einstieg in den Modi register-fetch und register-decrypt als eigener Prozess (ADR 0066 Abschnitt 7):
// Meldungen gehen nach stderr, stdout trägt nur die Zahl bzw. die Liste. Beide brauchen keine Zugänge zu Datenbank
// oder Probe; das Holen den Ort des Speichers, das Öffnen nur den Ordner. Kein Test hier erreicht das Netz.

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const LOCATION = {
  FLOVU_BACKUP_S3_ENDPOINT: 'https://s3.example.invalid',
  FLOVU_BACKUP_S3_REGION: 'eu-test-1',
  FLOVU_BACKUP_S3_BUCKET: 'fluvo-test-bucket',
};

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

const events = (stderr: string): string[] =>
  stderr
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => String(JSON.parse(line).event));

// Ein Ordner, den es nicht gibt: Jeder Fall hier endet, bevor er gebraucht wird oder weil er fehlt.
const dir = '/fluvo-test-no-such-backup-dir';

describe('main register-fetch', () => {
  it('stops with exit 2 without the location of the storage', async () => {
    const out = await runMain(['register-fetch'], { FLOVU_BACKUP_DIR: dir });
    expect(out.code).toBe(2);
    expect(out.stdout).toBe('');
    expect(events(out.stderr)).toContain('config_invalid');
  });

  it('refuses arguments with exit 2', async () => {
    const out = await runMain(['register-fetch', '--latest'], {
      ...LOCATION,
      FLOVU_BACKUP_DIR: dir,
    });
    expect(out.code).toBe(2);
    expect(events(out.stderr)).toEqual(['usage']);
  });

  it.each([
    ['--before'],
    ['--before', '2026-11-20'],
    ['--before', '2999-01-01T00:00:00Z'],
    ['--before', '2026-11-20T10:00:00Z', 'x'],
    ['--before=2026-11-20T10:00:00Z'],
  ])('refuses the cutoff %j %j with exit 2 and does not repeat it', async (...args) => {
    const out = await runMain(['register-fetch', ...args], { ...LOCATION, FLOVU_BACKUP_DIR: dir });
    expect(out.code).toBe(2);
    expect(out.stdout).toBe('');
    expect(events(out.stderr)).toEqual(['usage']);
    // Was jemand als Argument eintippt, kann alles sein, auch ein Zugang.
    expect(out.stderr).not.toContain('2999-01-01');
  });

  it('accepts a cutoff in the past and goes on to the credentials', async () => {
    const out = await runMain(
      ['register-fetch', '--before', '2026-11-20T10:00:00Z'],
      { ...LOCATION, FLOVU_BACKUP_DIR: dir },
      'nur-eine-zeile\n',
    );
    expect(out.code).toBe(1);
    expect(events(out.stderr)).toEqual(['register_fetch_failed']);
  });

  it('fails without credentials before any request, and never repeats what came on stdin', async () => {
    const out = await runMain(
      ['register-fetch'],
      { ...LOCATION, FLOVU_BACKUP_DIR: dir },
      'nur-eine-zeile\n',
    );
    expect(out.code).toBe(1);
    expect(out.stdout).toBe('');
    expect(events(out.stderr)).toEqual(['register_fetch_failed']);
    expect(out.stderr).not.toContain('nur-eine-zeile');
  });
});

describe('main register-decrypt', () => {
  it('fails with exit 1 when nothing was fetched, and writes nothing to stdout', async () => {
    const out = await runMain(
      ['register-decrypt'],
      { FLOVU_BACKUP_DIR: dir },
      'AGE-SECRET-KEY-1x\n',
    );
    expect(out.code).toBe(1);
    expect(out.stdout).toBe('');
    expect(events(out.stderr)).toEqual(['register_decrypt_failed']);
    expect(out.stderr).not.toContain('AGE-SECRET-KEY');
  });

  it('refuses arguments with exit 2', async () => {
    const out = await runMain(['register-decrypt', 'x'], { FLOVU_BACKUP_DIR: dir });
    expect(out.code).toBe(2);
  });
});
