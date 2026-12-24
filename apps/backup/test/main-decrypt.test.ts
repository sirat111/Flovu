import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Der Einstieg im Modus decrypt als eigener Prozess: stdout gehört allein dem Klartext, jede Meldung
// geht nach stderr, und ohne Zugänge zu Datenbank, Probe oder Speicher scheitert er nicht an der
// Konfiguration.

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));

// Nur, was Node zum Starten braucht: ohne `settings` keine Einstellung der Sicherung.
function bareEnv(settings: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = { ...settings };
  for (const name of ['PATH', 'SystemRoot']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

type Outcome = { code: number | null; stdout: string; stderr: string };

function runMain(
  args: readonly string[],
  settings: Readonly<Record<string, string>> = {},
): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN, ...args], {
      env: bareEnv(settings),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end();
  });
}

function events(stderr: string): unknown[] {
  return stderr
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line));
}

describe('main decrypt', () => {
  it('refuses a path as name with a line on stderr and nothing on stdout', async () => {
    const outcome = await runMain(['decrypt', '../fluvo-fluvo-20261116T010000Z.dump.age']);
    expect(outcome.code).toBe(2);
    expect(outcome.stdout).toBe('');
    expect(events(outcome.stderr)).toEqual([
      expect.objectContaining({ event: 'decrypt_failed', reason: 'name_invalid' }),
    ]);
  });

  it('refuses a missing name and a second argument', async () => {
    for (const args of [
      ['decrypt'],
      ['decrypt', 'fluvo-fluvo-20261116T010000Z.dump.age', 'fluvo-fluvo-20261117T010000Z.dump.age'],
    ]) {
      const outcome = await runMain(args);
      expect(outcome.code).toBe(2);
      expect(outcome.stdout).toBe('');
      expect(events(outcome.stderr)).toEqual([
        expect.objectContaining({ event: 'decrypt_failed', reason: 'name_invalid' }),
      ]);
    }
  });

  it('gets past the configuration without database, probe or storage settings', async () => {
    // Der Standardordner /backups gibt es hier nicht: Der Lauf endet erst bei der Suche nach der Datei.
    const outcome = await runMain(['decrypt', 'fluvo-fluvo-20261116T010000Z.dump.age']);
    expect(outcome.code).toBe(1);
    expect(outcome.stdout).toBe('');
    expect(events(outcome.stderr)).toEqual([
      expect.objectContaining({
        event: 'decrypt_failed',
        reason: 'not_found',
        name: 'fluvo-fluvo-20261116T010000Z.dump.age',
      }),
    ]);
  });

  // Der Zeitplan-Dienst der Sicherung schreibt ins Protokoll des Servers; dort wäre der Klartext lesbar. Erkennbar
  // ist er an seinem Datenbank-Rechner, den der Dienst zum Öffnen nicht kennt.
  it.each(['decrypt', 'register-decrypt'])(
    'refuses %s inside the scheduled backup service, whose output is logged',
    async (mode) => {
      const outcome = await runMain([mode], { FLOVU_BACKUP_DB_HOST: 'db.example.invalid' });
      expect(outcome.code).toBe(2);
      expect(outcome.stdout).toBe('');
      expect(events(outcome.stderr)).toEqual([
        expect.objectContaining({ event: 'wrong_service', expected: 'backup-open' }),
      ]);
      expect(outcome.stderr).not.toContain('db.example.invalid');
    },
  );
});
