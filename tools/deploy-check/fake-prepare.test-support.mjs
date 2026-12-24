// Ein Wegwerf-„Server“ für die Tests von deploy/server/host/prepare-server.sh. Das Skript läuft als Kopie, in der
// nur zwei Zeilen ersetzt sind: der feste Ort /srv/flovu durch einen Temp-Ordner und die Prüfung auf root (die
// Tests laufen nie mit sudo). Vorn im Suchpfad stehen falsche Programme `id` (Betriebs-Nutzer mit uid 1001),
// `install` (legt Ordner und Dateien an, ohne Eigentümer zu setzen), `chown` (tut nichts) und `flock` (Sperre
// frei). Alles andere — openssl, tar, mktemp, chmod — ist echt. Kein root, kein Netz, nichts unter /srv.
// Ein falsches `ls` reicht an das echte weiter; ist FAKE_LS_FAILS_ON gesetzt, scheitert es bei einem Argument, das auf
// diesen Text endet. So bricht ein Lauf an einer gewählten Stelle ab, wie bei einem Fehler mitten im Skript.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBash, posix, scriptSearchPath } from './bash.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PREPARE = join(ROOT, 'deploy', 'server', 'host', 'prepare-server.sh');
const BASH = findBash();

// Erkennbar erfundene Werte: Rechnernamen unter .test, ein age-Empfänger aus einem einzigen Zeichen.
export const HOST = 'restaurant.flovu-prepare.test';
export const OPERATOR_HOST = 'betrieb.flovu-prepare.test';
export const RECIPIENT = `age1${'q'.repeat(58)}`;

// Die Zeilen, die die Kopie ersetzt; fehlt eine, scheitert der Test laut, statt still /srv anzufassen.
const REPLACED = [
  ['base=/srv/flovu\n', 'base="$FAKE_PREPARE_BASE"\n'],
  ['((EUID == 0)) ||', '((1)) ||'],
];

// Ein absoluter Pfad im Sinne der Bash: unter Git-Bash `/c/…` statt `C:/…` (tar hielte `C:` für einen Rechner).
const bashPath = (path) => posix(path).replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);

const FAKE_ID = String.raw`#!/usr/bin/env bash
[ "$1" = -u ] && [ -n "$2" ] && { echo 1001; exit 0; }
exit 1
`;
const FAKE_INSTALL = String.raw`#!/usr/bin/env bash
dir=0
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    -d) dir=1; shift ;;
    -o | -g | -m) shift 2 ;;
    --) shift; args+=("$@"); break ;;
    *) args+=("$1"); shift ;;
  esac
done
if [ "$dir" = 1 ]; then exec mkdir -p -- "${'$'}{args[@]}"; fi
exec cp -- "${'$'}{args[0]}" "${'$'}{args[1]}"
`;
const FAKE_NOOP = '#!/usr/bin/env bash\nexit 0\n';
const FAKE_LS = String.raw`#!/usr/bin/env bash
if [ -n "${'$'}{FAKE_LS_FAILS_ON:-}" ]; then
  for arg in "$@"; do
    case "$arg" in *"$FAKE_LS_FAILS_ON") echo "ls: erzwungener Abbruch" >&2; exit 2 ;; esac
  done
fi
for real in /usr/bin/ls /bin/ls; do
  [ -x "$real" ] && exec "$real" "$@"
done
exit 127
`;

// Dateien, ohne die prepare-server.sh die Aufstellung ablehnt; Inhalt egal.
export const BUNDLE_FILES = [
  'deploy/server/deploy.sh',
  'deploy/server/rollback.sh',
  'deploy/server/recreate-proxy.sh',
  'deploy/server/temporary-certificate.sh',
  'deploy/server/lib.sh',
  'deploy/server/compose.yml',
  'deploy/server/legacy-env-names.txt',
  'deploy/server/postgres/pg_hba.conf',
  'deploy/server/proxy/traefik.yml',
  'deploy/server/proxy/dynamic/fluvo.yml',
  'docker/postgres/init/20-fluvo-roles.sh',
  'docker/postgres/init/30-fluvo-backup-role.sh',
  'docker/postgres/init/40-fluvo-operator-role.sh',
];

function pathKey() {
  return Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
}

export function createPrepareHost() {
  const dir = mkdtempSync(join(tmpdir(), 'fluvo-prepare-check-'));
  const bin = join(dir, 'bin');
  const base = join(dir, 'srv');
  const source = join(dir, 'bundle-source');
  for (const path of [bin, base, source]) mkdirSync(path);
  writeFileSync(join(bin, 'id'), FAKE_ID, { mode: 0o755 });
  writeFileSync(join(bin, 'install'), FAKE_INSTALL, { mode: 0o755 });
  writeFileSync(join(bin, 'chown'), FAKE_NOOP, { mode: 0o755 });
  writeFileSync(join(bin, 'flock'), FAKE_NOOP, { mode: 0o755 });
  writeFileSync(join(bin, 'ls'), FAKE_LS, { mode: 0o755 });

  let script = readFileSync(PREPARE, 'utf8');
  for (const [from, to] of REPLACED) {
    if (script.split(from).length !== 2) throw new Error(`prepare-server.sh: Zeile nicht genau einmal: ${from}`);
    script = script.replace(from, to);
  }
  const copy = join(dir, 'prepare-server.sh');
  writeFileSync(copy, script);

  // `without`: eine Datei der Liste, die im Bündel fehlen soll.
  const bundle = (marker = 'eins', { without } = {}) => {
    for (const file of BUNDLE_FILES) {
      mkdirSync(join(source, dirname(file)), { recursive: true });
      if (file === without) rmSync(join(source, file), { force: true });
      else writeFileSync(join(source, file), `# ${marker}\n`);
    }
    const target = join(dir, `bundle-${marker}${without === undefined ? '' : '-ohne'}.tar.gz`);
    const packed = spawnSync(BASH, ['-c', 'tar -czf "$1" deploy docker', 'tar', bashPath(target)], {
      cwd: source,
      env,
      encoding: 'utf8',
    });
    if (packed.status !== 0) throw new Error(`tar: ${packed.stderr}`);
    return bashPath(target);
  };

  const pathName = pathKey();
  const env = {
    ...Object.fromEntries(
      ['HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LANG']
        .filter((name) => process.env[name] !== undefined)
        .map((name) => [name, process.env[name]]),
    ),
    [pathName]: scriptSearchPath({ bash: BASH, first: [bin], base: process.env[pathName] ?? '' }),
    FAKE_PREPARE_BASE: bashPath(base),
  };

  const file = (relative) => join(base, relative);
  const host = {
    base,
    bundle,
    /** Startet die Kopie unter Bash; liefert { code, output } mit stdout und stderr zusammen. */
    run(args, { env: extra = {} } = {}) {
      return new Promise((resolvePromise, reject) => {
        const child = spawn(BASH, [posix(copy), ...args], { cwd: dir, env: { ...env, ...extra } });
        let output = '';
        child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
        child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk));
        const timer = setTimeout(() => child.kill(), 60_000);
        child.on('error', reject);
        child.on('close', (code) => {
          clearTimeout(timer);
          resolvePromise({ code, output });
        });
      });
    },
    exists: (relative) => existsSync(file(relative)),
    read: (relative) => readFileSync(file(relative), 'utf8'),
    write(relative, text) {
      mkdirSync(dirname(file(relative)), { recursive: true });
      writeFileSync(file(relative), text);
    },
    cleanUp() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return host;
}

/** KEY=VALUE-Zeilen als Objekt; ein Name, der mehrfach vorkommt, zählt mit seinem letzten Wert. */
export function envOf(text) {
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((line) => line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}
