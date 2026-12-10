// Ein Wegwerf-„Server“ für die Tests von deploy/server/host/set-secret.sh: ein Temp-Ordner `secrets` mit
// app.env und backup.env wie nach prepare-server.sh (erfundene Werte) und falschen Programmen `id`, `flock`
// und `grep` vorn im Suchpfad. Den Zielordner nennt FLOVU_SECRETS_DIR. Steuerdateien im Ordner `ctl`:
//   ctl/uid          Ausgabe von `id -u` (sonst 1001)
//   ctl/flock-held   `flock -n` meldet die Sperre als gehalten (Exit 1)
//   ctl/grep-fails   `grep` endet mit 2 wie bei einem Lesefehler, ohne Ausgabe
// Jeder Aufruf der falschen Programme steht als `name|argumente` in ctl/calls.log.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBash, posix, scriptSearchPath } from './bash.mjs';
import { withoutSbin } from './fake-server.test-support.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const SET_SECRET = join(ROOT, 'deploy', 'server', 'host', 'set-secret.sh');
const BASH = findBash();

// Erkennbar erfundene Inhalte wie nach prepare-server.sh; keiner davon darf sich durch das Skript ändern.
export const APP_ENV = [
  `FLOVU_APP_PASSWORD=${'a'.repeat(64)}`,
  `FLOVU_OPERATOR_PASSWORD=${'c'.repeat(64)}`,
  `FLOVU_OPERATOR_TOTP_KEY=${'d'.repeat(43)}`,
  'FLOVU_ERROR_REPORT_MODE=',
  'FLOVU_ERROR_REPORT_URL=',
  'FLOVU_ERROR_REPORT_CONTENT=',
  'FLOVU_ERROR_REPORT_RESET_URL=',
  '',
].join('\n');
export const BACKUP_ENV = [
  `FLOVU_BACKUP_DB_PASSWORD=${'b'.repeat(64)}`,
  `FLOVU_BACKUP_PROBE_PASSWORD=${'c'.repeat(64)}`,
  `FLOVU_BACKUP_AGE_RECIPIENT=age1${'q'.repeat(58)}`,
  'FLOVU_BACKUP_STORAGE=local-only',
  '',
].join('\n');

// Git-Bash versteht `C:/…` zwar als Pfad, ein absoluter Pfad im Sinne des Skripts beginnt aber mit `/`.
const bashPath = (path) => posix(path).replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);

const FAKE_ID = String.raw`#!/usr/bin/env bash
printf 'id|%s\n' "$*" >>"$FAKE_SECRETS_CTL/calls.log"
if [ "$1" = -u ]; then
  if [ -f "$FAKE_SECRETS_CTL/uid" ]; then cat "$FAKE_SECRETS_CTL/uid"; else echo 1001; fi
  exit 0
fi
exit 1
`;

const FAKE_FLOCK = String.raw`#!/usr/bin/env bash
printf 'flock|%s\n' "$*" >>"$FAKE_SECRETS_CTL/calls.log"
[ -f "$FAKE_SECRETS_CTL/flock-held" ] && exit 1
exit 0
`;

const FAKE_GREP = String.raw`#!/usr/bin/env bash
printf 'grep|LC_ALL=%s|%s\n' "$LC_ALL" "$*" >>"$FAKE_SECRETS_CTL/calls.log"
[ -f "$FAKE_SECRETS_CTL/grep-fails" ] && exit 2
for real in /usr/bin/grep /bin/grep; do
  [ -x "$real" ] && exec "$real" "$@"
done
exit 127
`;

const PASSED = ['HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP'];

export function createSecretsHost() {
  const dir = mkdtempSync(join(tmpdir(), 'fluvo-set-secret-'));
  const bin = join(dir, 'bin');
  const ctl = join(dir, 'ctl');
  const secrets = join(dir, 'secrets');
  for (const path of [bin, ctl, secrets]) mkdirSync(path);
  writeFileSync(join(bin, 'id'), FAKE_ID, { mode: 0o755 });
  writeFileSync(join(bin, 'flock'), FAKE_FLOCK, { mode: 0o755 });
  writeFileSync(join(bin, 'grep'), FAKE_GREP, { mode: 0o755 });
  writeFileSync(join(ctl, 'calls.log'), '');
  writeFileSync(join(secrets, 'app.env'), APP_ENV, { mode: 0o600 });
  writeFileSync(join(secrets, 'backup.env'), BACKUP_ENV, { mode: 0o600 });

  const pathName = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  const env = {
    ...Object.fromEntries(
      PASSED.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]),
    ),
    // Eine UTF-8-Umgebung wie auf dem Server: Ohne LC_ALL=C hielte grep ein ungültiges Byte für Binärdaten.
    LANG: 'C.UTF-8',
    [pathName]: scriptSearchPath({ bash: BASH, first: [bin], base: withoutSbin(process.env[pathName] ?? '') }),
    FAKE_SECRETS_CTL: posix(ctl),
    FLOVU_SECRETS_DIR: bashPath(secrets),
  };

  return {
    secrets,
    control(name, text = '') {
      writeFileSync(join(ctl, name), text);
    },
    read(file) {
      return readFileSync(join(secrets, file), 'utf8');
    },
    readBytes(file) {
      return readFileSync(join(secrets, file));
    },
    write(file, content) {
      writeFileSync(join(secrets, file), content, { mode: 0o600 });
    },
    remove(file) {
      rmSync(join(secrets, file), { force: true });
    },
    /** Alles im Ordner `secrets` außer den beiden Dateien und der Sperrdatei. */
    leftovers() {
      return readdirSync(secrets).filter((name) => !['app.env', 'backup.env', '.set-secret.lock'].includes(name));
    },
    calls() {
      return readFileSync(join(ctl, 'calls.log'), 'utf8');
    },
    /** Startet das Skript mit `args` und `stdin`; liefert { code, output }. */
    run(args, stdin, extraEnv = {}) {
      // Ohne Skript endete Bash mit 127 — eine Ablehnung wäre dann schon „bestanden“.
      if (!existsSync(SET_SECRET)) throw new Error(`Skript fehlt: ${posix(SET_SECRET)}`);
      return new Promise((resolvePromise, reject) => {
        const child = spawn(BASH, [posix(SET_SECRET), ...args], {
          cwd: dir,
          env: { ...env, ...extraEnv },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let output = '';
        child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
        child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk));
        const timer = setTimeout(() => child.kill(), 60_000);
        child.on('error', reject);
        child.on('close', (code) => {
          clearTimeout(timer);
          resolvePromise({ code, output });
        });
        // Bricht das Skript vor dem Lesen ab, ist die Leitung schon zu; das ist kein Testfehler.
        child.stdin.on('error', () => {});
        child.stdin.end(stdin);
      });
    },
    cleanUp() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
