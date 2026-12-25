// Ein Wegwerf-„Server“ für die Tests von deploy/server/deploy.sh, rollback.sh und recreate-proxy.sh: ein Temp-Ordner mit
// Zustandsordner, Server-Umgebungsdatei, Geheimnisdateien, Release-Dateien und falschen Programmen
// `docker`, `flock` und `cat` vorn im Suchpfad. Die falschen Programme schreiben jeden Aufruf in eine
// Protokolldatei und lassen sich über Steuerdateien im Ordner `ctl` lenken. Kein Docker, kein Netz.
// Der Suchpfad enthält wie bei einem Betriebs-Nutzer per ssh keinen Ordner `sbin`. Das falsche `cat` gibt
// für /proc/swaps den Inhalt von ctl/swaps aus (fehlt die Datei: Exit 1), alles andere reicht es an das
// echte `cat` weiter; ohne Steuerung steht in ctl/swaps nur die Kopfzeile (kein swap).
//
// Das falsche `docker` erkennt den Schritt am Aufruf:
//   pull      ein Wort `pull` (docker pull, docker image pull, docker compose pull)
//   backup    `run` … `backup` … `once`
//   migrate   `run` … `ops` … `migrate.ts`
//   health    `exec` … `proxy` … `/api/health` (Lebenszeichen durch den Türsteher)
//   hba       `exec` … `db` … `pg_hba` (pg_hba.conf im laufenden Datenbank-Container lesen)
//   config    ein Wort `config` (Compose-Konfiguration prüfen)
//   logs      ein Wort `logs` (Protokoll eines Dienstes lesen)
//   up        ein Wort `up`
//   stop      `stop`, `down`, `rm` oder `kill`
//   images    `image ls` (Images auf dem Rechner): gibt ctl/images aus, eine Zeile `<repo>@sha256:…` je Image
//   rmi       `image rm`: streicht das letzte Argument aus ctl/images; scheitert wie Docker, wenn es dort fehlt
//             (No such image) oder in ctl/rmi-fails steht (conflict … being used by stopped container)
//   containers `container ls`: eine Kennung je Zeile in ctl/in-use
//   inspect   `container inspect`: gibt ctl/in-use aus, je Container `<image-kennung> <image-name>`
//   other     alles andere: Exit 0, keine Ausgabe
// Wie Compose liest es die Images aus allen `--env-file` (die spätere gewinnt) und lässt gesetzte
// Umgebungsvariablen vorgehen. Ein gelungenes `up` merkt sich das laufende Programm-Image in
// ctl/running-app, `stop` leert es; `health` gelingt nur, wenn ein Programm läuft und sein Image nicht in
// ctl/unhealthy steht. `up` scheitert für Images in ctl/up-fails (die Container sind dann trotzdem neu).
// Steht in ctl/untrusted-certificate eine Zahl, zeigt der Türsteher so viele geprüfte Abfragen lang ein Zertifikat, dem
// niemand vertraut (`always`: dauerhaft): `health` gelingt dann nur mit `--no-check-certificate`, wie beim echten wget.
// Die Sicherung meldet wie der echte Sicherungs-Container ihr Ergebnis als JSON-Zeile; ohne Steuerdatei
// `run_succeeded` (BACKUP_SUCCEEDED). Das Protokoll des Programms trägt ohne Steuerdatei die Zeile der gelungenen
// Startprobe des Betreiber-Zugangs (OPERATOR_DB_REACHABLE).
// ctl/kill-on-<schritt> schickt dem rufenden Skript bei diesem Schritt ein Signal (Name in der Datei).
// ctl/exit-<schritt> setzt den Exit-Code eines Schritts, ctl/out-<schritt> seine Ausgabe, ctl/leak wird
// bei jedem Aufruf auf stdout und stderr geschrieben (Ausgabe von Docker und Containern mit Geheimnis); beim
// Schritt `hba` nur auf stderr, denn dort ist stdout genau der Inhalt der Datei.
// `config` scheitert wie Compose an jeder Pflicht-Variablen `${NAME:?…}` aus deploy/server/compose.yml, die in
// keiner `--env-file` einen Wert hat. Mit `--format json` gibt es die aufgelöste Konfiguration aus, so eingerückt wie
// Compose, mit dem Wert von FLOVU_OPERATOR_ALLOW in der Umgebung des Dienstes proxy: ohne Steuerung der aus den
// `--env-file` (die letzte Zeile gewinnt; fehlt sie, die Vorgabe der Aufstellung). Einen echten Parser hat der Nachbau
// nicht; was Compose anders liest, steuert ctl/compose-allow (Inhalt roh zwischen die Anführungszeichen des
// JSON-Werts), ctl/compose-allow-absent lässt die Zeile weg. ctl/out-hba enthält anfangs die ausgelieferte pg_hba.conf.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBash, posix, scriptSearchPath } from './bash.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const DEPLOY = join(ROOT, 'deploy', 'server', 'deploy.sh');
export const ROLLBACK = join(ROOT, 'deploy', 'server', 'rollback.sh');
export const RECREATE_PROXY = join(ROOT, 'deploy', 'server', 'recreate-proxy.sh');
export const STATUS = join(ROOT, 'deploy', 'server', 'status.sh');
const HBA = join(ROOT, 'deploy', 'server', 'postgres', 'pg_hba.conf');
// Pflicht-Variablen der Aufstellung, wie Compose sie mit `${NAME:?…}` verlangt.
const COMPOSE_REQUIRED = [
  ...new Set(
    [
      ...readFileSync(join(ROOT, 'deploy', 'server', 'compose.yml'), 'utf8').matchAll(
        /\$\{([A-Z_][A-Z0-9_]*):\?/g,
      ),
    ].map((match) => match[1]),
  ),
];

export { posix };
export const BASH = findBash();

// Erkennbar erfundene Images: Ablage `registry.flovu.test`, Digests aus einem einzigen Zeichen.
export const digest = (char) => `sha256:${char.repeat(64)}`;
export function release(tag) {
  const chars = {
    A: ['a', 'b', 'c'],
    B: ['d', 'e', 'f'],
    C: ['1', '2', '3'],
    D: ['4', '5', '6'],
    E: ['7', '8', '9'],
  }[tag];
  return {
    FLOVU_APP_IMAGE: `registry.flovu.test/fluvo/app@${digest(chars[0])}`,
    FLOVU_OPS_IMAGE: `registry.flovu.test/fluvo/ops@${digest(chars[1])}`,
    FLOVU_BACKUP_IMAGE: `registry.flovu.test/fluvo/backup@${digest(chars[2])}`,
  };
}
export const envText = (pairs) =>
  Object.entries(pairs)
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');

// Abschluss-Zeilen des Sicherungs-Containers (apps/backup/src/log.ts).
export const BACKUP_SUCCEEDED =
  '{"time":"2026-11-17T01:00:00.000Z","event":"run_succeeded","name":"x"}\n';
export const BACKUP_SKIPPED_EMPTY =
  '{"time":"2026-11-17T01:00:00.000Z","event":"run_skipped_empty"}\n';

// Zeilen der Startprobe des Betreiber-Zugangs im Protokoll des Programms (apps/api/src/operator/db-probe.ts), in der
// Form des Server-Loggers.
export const OPERATOR_DB_REACHABLE =
  '{"level":30,"time":1796025600000,"event":"server.operator_db_reachable","msg":"operator database access works"}\n';
export const operatorDbUnreachable = (sqlstate) =>
  `{"level":50,"time":1796025600000,"event":"server.operator_db_unreachable","sqlstate":${
    sqlstate === null ? 'null' : `"${sqlstate}"`
  },"msg":"operator database access refused or unreachable"}\n`;

// Werte, die nie in der Ausgabe, im Protokoll oder in den Zustandsdateien auftauchen dürfen.
export const ENV_VALUE_MARKER = 'server-env-value-5d2c91';
export const SECRET_MARKER = 'secret-value-8e41f0';
export const LEAK_MARKER = 'container-output-3b7a66';

// Zugang und Schlüssel des Betreiber-Bereichs in app.env, in der Form, die prepare-server.sh erzeugt; beide
// tragen das Geheimnis-Kennzeichen, damit eine Ausgabe auffiele. Dasselbe Passwort steht in db.env.
export const APP_ENV_VALUES = {
  PROBE_SECRET: SECRET_MARKER,
  FLOVU_OPERATOR_PASSWORD: `${SECRET_MARKER}${'p'.repeat(45)}`,
  FLOVU_OPERATOR_TOTP_KEY: `${SECRET_MARKER}${'k'.repeat(43 - SECRET_MARKER.length)}`,
};

const FAKE_DOCKER = String.raw`#!/usr/bin/env bash
ctl="$FAKE_SERVER_CTL"
args=("$@")
files=()
for ((i = 0; i < ${'$'}{#args[@]}; i++)); do
  case "${'$'}{args[i]}" in
    --env-file) files+=("${'$'}{args[i + 1]}") ;;
    --env-file=*) files+=("${'$'}{args[i]#--env-file=}") ;;
  esac
done
declare -A eff=()
for f in "${'$'}{files[@]}"; do
  [ -f "$f" ] || continue
  while IFS= read -r line || [ -n "$line" ]; do
    line="${'$'}{line%$'\r'}"
    case "$line" in '' | '#'*) continue ;; esac
    eff["${'$'}{line%%=*}"]="${'$'}{line#*=}"
  done <"$f"
done
for k in FLOVU_APP_IMAGE FLOVU_OPS_IMAGE FLOVU_BACKUP_IMAGE FLOVU_SECRETS_DIR; do
  if [ -n "${'$'}{!k+x}" ]; then eff[$k]="${'$'}{!k}"; fi
done
app="${'$'}{eff[FLOVU_APP_IMAGE]:-}"
joined=" $* "
step=other
case "$joined" in
  *" pull "*) step=pull ;;
  *" exec "*)
    case "$joined" in
      *" proxy "*"/api/health"*) step=health ;;
      *" db "*"pg_hba"*) step=hba ;;
    esac
    ;;
  *" config "*) step=config ;;
  *" logs "*) step=logs ;;
  *" run "*)
    case "$joined" in
      *" ops "*"migrate.ts"*) step=migrate ;;
      *" backup "*) case "$joined" in *" once "*) step=backup ;; esac ;;
    esac
    ;;
  *" up "*) step=up ;;
  *" stop "* | *" down "* | *" rm "* | *" kill "*) step=stop ;;
esac
case "$joined" in
  *" image ls "*) step=images ;;
  *" image rm "*) step=rmi ;;
  *" container ls "*) step=containers ;;
  *" container inspect "*) step=inspect ;;
esac
printf '%s|app=%s|ops=%s|backup=%s|secrets=%s|%s\n' "$step" "$app" "${'$'}{eff[FLOVU_OPS_IMAGE]:-}" \
  "${'$'}{eff[FLOVU_BACKUP_IMAGE]:-}" "${'$'}{eff[FLOVU_SECRETS_DIR]:-}" "$*" >>"$ctl/calls.log"
if [ -f "$ctl/leak" ]; then
  [ "$step" = hba ] || cat "$ctl/leak"
  cat "$ctl/leak" >&2
fi
[ -f "$ctl/out-$step" ] && cat "$ctl/out-$step"
[ -f "$ctl/kill-on-$step" ] && kill -s "$(cat "$ctl/kill-on-$step")" "$PPID"
code=0
[ -f "$ctl/exit-$step" ] && code="$(cat "$ctl/exit-$step")"
case "$step" in
  config)
    for k in $FAKE_COMPOSE_REQUIRED; do
      if [ -z "${'$'}{eff[$k]:-}" ]; then
        printf 'error while interpolating services: required variable %s is missing a value: %s fehlt\n' "$k" "$k" >&2
        code=1
      fi
    done
    case "$joined" in
      *" --format json "*)
        if [ -f "$ctl/compose-allow" ]; then
          allow="$(cat "$ctl/compose-allow")"
        elif [ -n "${'$'}{eff[FLOVU_OPERATOR_ALLOW]+x}" ]; then
          allow="${'$'}{eff[FLOVU_OPERATOR_ALLOW]}"
          allow="${'$'}{allow//\\/\\\\}"
          allow="${'$'}{allow//\"/\\\"}"
        else
          allow='0.0.0.0/0,::/0'
        fi
        printf '{\n  "name": "fluvo",\n  "services": {\n    "proxy": {\n      "environment": {\n'
        printf '        "FLOVU_HSTS_SECONDS": "86400",\n'
        if [ ! -f "$ctl/compose-allow-absent" ]; then
          printf '        "FLOVU_OPERATOR_ALLOW": "%s",\n' "$allow"
        fi
        printf '        "FLOVU_PUBLIC_HOST": "%s"\n' "${'$'}{eff[FLOVU_PUBLIC_HOST]:-}"
        printf '      },\n      "image": "traefik"\n    }\n  }\n}\n'
        ;;
    esac
    ;;
  up)
    printf '%s' "$app" >"$ctl/running-app"
    if [ -f "$ctl/up-fails" ] && grep -Fxq -- "$app" "$ctl/up-fails"; then code=1; fi
    ;;
  stop) : >"$ctl/running-app" ;;
  images) [ -f "$ctl/images" ] && cat "$ctl/images" ;;
  rmi)
    ref="${'$'}{@: -1}"
    if [ -f "$ctl/rmi-fails" ] && grep -Fxq -- "$ref" "$ctl/rmi-fails"; then
      printf 'Error response from daemon: conflict: unable to delete %s (must be forced) - image is being used by stopped container 0f1e2d\n' "$ref" >&2
      code=1
    elif [ -f "$ctl/images" ] && grep -Fxq -- "$ref" "$ctl/images"; then
      grep -Fxv -- "$ref" "$ctl/images" >"$ctl/images.next"
      mv -f "$ctl/images.next" "$ctl/images"
      printf 'Deleted: %s\n' "$ref"
    else
      printf 'Error response from daemon: No such image: %s\n' "$ref" >&2
      code=1
    fi
    ;;
  containers)
    if [ -f "$ctl/in-use" ]; then
      n=0
      while IFS= read -r line; do
        n=$((n + 1))
        printf 'container%s\n' "$n"
      done <"$ctl/in-use"
    fi
    ;;
  inspect) [ -f "$ctl/in-use" ] && cat "$ctl/in-use" ;;
  health)
    running="$(cat "$ctl/running-app" 2>/dev/null)"
    if [ -z "$running" ]; then code=1; fi
    if [ -f "$ctl/unhealthy" ] && grep -Fxq -- "$running" "$ctl/unhealthy"; then code=1; fi
    untrusted="$(cat "$ctl/untrusted-certificate" 2>/dev/null)"
    if [ -n "$untrusted" ] && [ "$untrusted" != 0 ]; then
      case "$joined" in
        *" --no-check-certificate "*) ;;
        *)
          code=1
          [ "$untrusted" = always ] || printf '%s' "$((untrusted - 1))" >"$ctl/untrusted-certificate"
          ;;
      esac
    fi
    [ "$code" = 0 ] && printf '{"status":"ok"}\n'
    ;;
esac
exit "$code"
`;

// Kopfzeile von /proc/swaps; jede weitere Zeile ist eine aktive Auslagerung.
export const SWAPS_HEADER = 'Filename\t\t\t\tType\t\tSize\t\tUsed\t\tPriority\n';

// Ohne `sbin` im Suchpfad, wie bei einem Betriebs-Nutzer, der per ssh einen Befehl startet.
export function withoutSbin(path, separator = process.platform === 'win32' ? ';' : ':') {
  return path
    .split(separator)
    .filter((part) => !/(^|[\\/])sbin[\\/]?$/.test(part))
    .join(separator);
}

const FAKE_CAT = String.raw`#!/usr/bin/env bash
if [ "$#" = 1 ] && [ "$1" = /proc/swaps ]; then
  [ -f "$FAKE_SERVER_CTL/swaps" ] || exit 1
  set -- "$FAKE_SERVER_CTL/swaps"
fi
for real in /usr/bin/cat /bin/cat; do
  [ -x "$real" ] && exec "$real" "$@"
done
exit 127
`;

// Versteht `flock [-n] [-w s] <fd|datei> [befehl …]` und `flock … <datei> -c <befehl>`.
const FAKE_FLOCK = String.raw`#!/usr/bin/env bash
ctl="$FAKE_SERVER_CTL"
printf 'flock|%s\n' "$*" >>"$ctl/calls.log"
target=''
while [ $# -gt 0 ]; do
  case "$1" in
    -w | -E | --timeout | --conflict-exit-code) shift 2 ;;
    -c | --command) break ;;
    -*) shift ;;
    *) target="$1"; shift; break ;;
  esac
done
if [ -f "$ctl/lock-busy" ]; then exit 1; fi
case "$target" in '' | *[!0-9]*) [ -n "$target" ] && : >>"$target" ;; esac
if [ "${'$'}{1:-}" = -c ] || [ "${'$'}{1:-}" = --command ]; then exec bash -c "$2"; fi
if [ $# -gt 0 ]; then exec "$@"; fi
exit 0
`;

// Nur diese Namen gehen an die Skripte: kein alter Name und keine Einstellung aus der Umgebung des
// Testlaufs, sonst hinge das Ergebnis vom Rechner ab.
const PASSED = ['HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LANG'];

function pathKey() {
  return Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
}

export function createServer() {
  const dir = mkdtempSync(join(tmpdir(), 'fluvo-deploy-check-'));
  const bin = join(dir, 'bin');
  const ctl = join(dir, 'ctl');
  const state = join(dir, 'state');
  const secrets = join(dir, `secrets-${ENV_VALUE_MARKER}`);
  for (const path of [bin, ctl, state, secrets]) mkdirSync(path);
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  writeFileSync(join(bin, 'flock'), FAKE_FLOCK, { mode: 0o755 });
  writeFileSync(join(bin, 'cat'), FAKE_CAT, { mode: 0o755 });
  writeFileSync(join(ctl, 'calls.log'), '');
  writeFileSync(join(ctl, 'swaps'), SWAPS_HEADER);
  writeFileSync(join(ctl, 'out-backup'), BACKUP_SUCCEEDED);
  writeFileSync(join(ctl, 'out-logs'), OPERATOR_DB_REACHABLE);
  writeFileSync(join(ctl, 'out-hba'), readFileSync(HBA));
  for (const name of ['app', 'db', 'ops', 'backup', 'backup-probe']) {
    writeFileSync(join(secrets, `${name}.env`), `PROBE_SECRET=${SECRET_MARKER}\n`);
  }
  writeFileSync(join(secrets, 'app.env'), envText(APP_ENV_VALUES));
  writeFileSync(
    join(secrets, 'db.env'),
    envText({
      PROBE_SECRET: SECRET_MARKER,
      FLOVU_OPERATOR_PASSWORD: APP_ENV_VALUES.FLOVU_OPERATOR_PASSWORD,
    }),
  );
  const serverEnv = join(dir, 'server.env');
  const serverEnvValues = {
    FLOVU_SECRETS_DIR: posix(secrets),
    FLOVU_ACME_DIR: posix(join(dir, `acme-${ENV_VALUE_MARKER}`)),
    FLOVU_PUBLIC_HOST: `${ENV_VALUE_MARKER}.flovu.test`,
    FLOVU_OPERATOR_HOST: `betrieb-${ENV_VALUE_MARKER}.flovu.test`,
  };
  writeFileSync(serverEnv, envText(serverEnvValues));
  for (const tag of ['A', 'B', 'C', 'D', 'E']) writeFileSync(join(dir, `release-${tag}.env`), envText(release(tag)));

  const pathName = pathKey();
  const baseEnv = {
    ...Object.fromEntries(
      PASSED.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]),
    ),
    [pathName]: scriptSearchPath({ bash: BASH, first: [bin], base: withoutSbin(process.env[pathName] ?? '') }),
    FAKE_SERVER_CTL: posix(ctl),
    FAKE_COMPOSE_REQUIRED: COMPOSE_REQUIRED.join(' '),
    FLOVU_DEPLOY_STATE_DIR: posix(state),
    FLOVU_DEPLOY_ENV_FILE: posix(serverEnv),
    // Kurze Fristen, damit ein ausbleibendes Lebenszeichen den Test nicht aufhält.
    FLOVU_DEPLOY_WAIT_SECONDS: '1',
  };

  const server = {
    dir,
    ctl,
    state,
    serverEnv,
    serverEnvValues,
    releaseFile: (tag) => posix(join(dir, `release-${tag}.env`)),
    writeRelease(name, text) {
      const path = join(dir, name);
      writeFileSync(path, text);
      return posix(path);
    },
    searchPath: () => baseEnv[pathName],
    control(name, text = '') {
      writeFileSync(join(ctl, name), text);
    },
    setServerEnv(text) {
      writeFileSync(serverEnv, text);
    },
    /** Ersetzt eine Geheimnisdatei (`app`, `db`, …) im Ordner FLOVU_SECRETS_DIR. */
    setSecretFile(name, text) {
      writeFileSync(join(secrets, `${name}.env`), text);
    },
    removeSecretFile(name) {
      rmSync(join(secrets, `${name}.env`), { force: true });
    },
    exists(name) {
      return existsSync(join(dir, name));
    },
    clearControl(name) {
      rmSync(join(ctl, name), { force: true });
    },
    /** Startet ein Skript unter Bash; liefert { code, output } mit stdout und stderr zusammen. */
    run(script, args = [], { env = {}, unset = [] } = {}) {
      // Ohne Skript endete Bash mit 127 — eine Ablehnung wäre dann schon „bestanden“.
      if (!existsSync(script)) throw new Error(`Skript fehlt: ${posix(script)}`);
      const childEnv = { ...baseEnv, ...env };
      for (const name of unset) delete childEnv[name];
      // Asynchron, damit die Tests einer Datei nebeneinander laufen können: Unter Git-Bash kostet jeder
      // Prozess spürbar Zeit.
      return new Promise((resolvePromise, reject) => {
        const child = spawn(BASH, [posix(script), ...args], { cwd: dir, env: childEnv });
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
    deploy(args, options) {
      return server.run(DEPLOY, args, options);
    },
    rollback(args = [], options = undefined) {
      return server.run(ROLLBACK, args, options);
    },
    recreateProxy(args = [], options = undefined) {
      return server.run(RECREATE_PROXY, args, options);
    },
    status(args = [], options = undefined) {
      return server.run(STATUS, args, options);
    },
    /** Images auf dem Rechner, je Zeile `<repo>@sha256:…` (ctl/images). */
    setImages(refs) {
      writeFileSync(join(ctl, 'images'), refs.map((ref) => `${ref}\n`).join(''));
    },
    images() {
      const path = join(ctl, 'images');
      return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((line) => line !== '') : [];
    },
    /** Legt eine laufende Fassung als release.env in den Zustandsordner, ohne Deploy-Lauf. */
    setRunningRelease(tag) {
      writeFileSync(join(state, 'release.env'), envText(release(tag)));
    },
    /** Alle Aufrufe der falschen Programme, je Zeile `<schritt>|app=…|ops=…|backup=…|secrets=…|<argumente>`. */
    calls() {
      return readFileSync(join(ctl, 'calls.log'), 'utf8')
        .split('\n')
        .filter((line) => line !== '');
    },
    resetCalls() {
      writeFileSync(join(ctl, 'calls.log'), '');
    },
    /** Docker-Aufrufe als { step, app, ops, backup, secrets, args }. */
    dockerCalls() {
      return server
        .calls()
        .filter((line) => !line.startsWith('flock|'))
        .map((line) => {
          const [step, app, ops, backup, secretsDir, ...rest] = line.split('|');
          const value = (field) => field.slice(field.indexOf('=') + 1);
          return {
            step,
            app: value(app),
            ops: value(ops),
            backup: value(backup),
            secrets: value(secretsDir),
            args: rest.join('|'),
          };
        });
    },
    runningApp() {
      const path = join(ctl, 'running-app');
      return existsSync(path) ? readFileSync(path, 'utf8') : '';
    },
    stateFile(name) {
      const path = join(state, name);
      return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    },
    logLines() {
      return (server.stateFile('deploy.log') ?? '').split('\n').filter((line) => line !== '');
    },
    // Nach einem Signal hält Windows den Arbeitsordner des beendeten Prozesses noch einen Moment; `rmSync` wiederholt bei
    // dieser Meldung nicht.
    async cleanUp() {
      await rm(dir, { recursive: true, force: true, maxRetries: 10 });
    },
  };
  return server;
}

/** KEY=VALUE-Zeilen einer Zustandsdatei als Objekt (Leer- und Kommentarzeilen zählen nicht). */
export function parseEnv(text) {
  if (text === undefined) return undefined;
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}
