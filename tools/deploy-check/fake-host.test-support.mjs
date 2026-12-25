// Ein Wegwerf-„Host“ für die Tests der Plattenwarnung (deploy/server/host/disk-watch.sh): ein Temp-Ordner
// mit Einstellungsdatei und falschen Programmen `df` und `curl` vorn im Suchpfad. Kein Netz, keine Platte
// wird gelesen, nichts wartet. Die falschen Programme lassen sich über Steuerdateien im Ordner `ctl` lenken:
//   ctl/df          Ausgabe von `df` (Format `df -P -T`); ohne Steuerung ein unauffälliger Host
//   ctl/df-inodes   Ausgabe von `df -i`; ohne Steuerung niedrige Inode-Belegung
//   ctl/exit-df     Exit-Code von `df` (ctl/exit-df-inodes für `df -i`)
//   ctl/df-hangs    `timeout … df …` läuft sofort ab (Exit 124); ctl/df-inodes-hangs nur für `df -i`
//   ctl/exit-curl   Exit-Code von `curl`
//   ctl/http-code   HTTP-Code, den `curl` für `-w '%{http_code}'` ausgibt (sonst 200)
//   ctl/answer      Text der Antwort (sonst „OK“, wie der Wächter); mit `--fail` und einem Code ab 400 bleibt er weg
//   ctl/curl-noise  schreibt `curl` auf stderr und stdout, wie eine Fehlermeldung mit der Adresse darin
// Jeder Aufruf von `curl` hinterlässt ctl/curl-<n>.args (ein Argument je Zeile) und ctl/curl-<n>.stdin.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBash, posix, scriptSearchPath } from './bash.mjs';
import { withoutSbin } from './fake-server.test-support.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const DISK_WATCH = join(ROOT, 'deploy', 'server', 'host', 'disk-watch.sh');
const BASH = findBash();

// Erkennbar erfundene Melde-Adressen; die Kennungen darin dürfen nirgends außer im Versand auftauchen.
export const OK_MARKER = 'ok-url-7c1d40';
export const FAIL_MARKER = 'fail-url-2b9e57';
export const OK_URL = `https://hc-ping.flovu.test/${OK_MARKER}`;
export const FAIL_URL = `https://hc-ping.flovu.test/${FAIL_MARKER}/fail`;
// Gerätenamen, Einhängepunkte und Rechnername: nichts davon gehört in die Meldung an den Wächter.
export const DEVICE_MARKER = 'device-4f8a02';
export const MOUNT_MARKER = 'mount-91c3e5';
export const HOST_MARKER = 'host-6d20b7';

// Ein ausdrücklich auf `undefined` gesetzter Schlüssel lässt die Zeile weg; ohne Schlüssel gilt die Adresse.
export function settingsText(options = {}) {
  const { ok, fail, max } = { ok: OK_URL, fail: FAIL_URL, max: undefined, ...options };
  return [
    '# Plattenwarnung (erfunden)',
    ...(ok === undefined ? [] : [`FLOVU_DISK_WATCH_URL=${ok}`]),
    ...(fail === undefined ? [] : [`FLOVU_DISK_WATCH_FAIL_URL=${fail}`]),
    ...(max === undefined ? [] : [`FLOVU_DISK_WATCH_MAX_PERCENT=${max}`]),
    '',
  ].join('\n');
}

const DF_HEADER = 'Filesystem     Type     1024-blocks      Used Available Capacity Mounted on';
export const dfLine = ({ type = 'ext4', percent, mount = `/srv/${MOUNT_MARKER}` }) =>
  `/dev/${DEVICE_MARKER}  ${type}  40000000  1000  39999000  ${percent} ${mount}`;
export const dfText = (...lines) => `${[DF_HEADER, ...lines].join('\n')}\n`;
const QUIET_HOST = dfText(
  dfLine({ percent: '42%', mount: '/' }),
  dfLine({ type: 'vfat', percent: '6%', mount: '/boot/efi' }),
  dfLine({ type: 'tmpfs', percent: '1%', mount: '/run' }),
);

const DF_INODE_HEADER = 'Filesystem     Type     Inodes  IUsed   IFree IUse% Mounted on';
export const dfInodeText = (...lines) => `${[DF_INODE_HEADER, ...lines].join('\n')}\n`;
const QUIET_INODES = dfInodeText(
  dfLine({ percent: '5%', mount: '/' }),
  dfLine({ type: 'vfat', percent: '-', mount: '/boot/efi' }),
  dfLine({ type: 'tmpfs', percent: '1%', mount: '/run' }),
);

// Mit -i (Inodes) liest das falsche df ctl/df-inodes und ctl/exit-df-inodes, sonst ctl/df und ctl/exit-df.
const FAKE_DF = String.raw`#!/usr/bin/env bash
ctl="$FAKE_HOST_CTL"
printf 'df|%s\n' "$*" >>"$ctl/calls.log"
kind=''
for arg in "$@"; do
  case "$arg" in --inodes | -i | -[!-]*i*) kind='-inodes' ;; esac
done
[ -f "$ctl/df$kind" ] && cat "$ctl/df$kind"
code=0
[ -f "$ctl/exit-df$kind" ] && code="$(cat "$ctl/exit-df$kind")"
exit "$code"
`;

// Wie coreutils timeout; mit ctl/df-hangs läuft die Frist für df sofort ab (Exit 124), ohne zu warten.
const FAKE_TIMEOUT = String.raw`#!/usr/bin/env bash
ctl="$FAKE_HOST_CTL"
printf 'timeout|%s\n' "$*" >>"$ctl/calls.log"
while [ $# -gt 0 ]; do
  case "$1" in
    -k | -s | --kill-after | --signal) shift 2 ;;
    -*) shift ;;
    *) break ;;
  esac
done
shift
if [ "$(basename "$1")" = df ]; then
  [ -f "$ctl/df-hangs" ] && exit 124
  for arg in "$@"; do
    case "$arg" in --inodes | -i | -[!-]*i*) [ -f "$ctl/df-inodes-hangs" ] && exit 124 ;; esac
  done
fi
exec "$@"
`;

// Gibt wie curl erst den Text der Antwort aus (außer mit -o/--output nach /dev/null oder ohne Verbindung), dann das
// Format von -w/--write-out (Befehlszeile oder Konfiguration) mit eingesetztem HTTP-Code: ctl/http-code, sonst 200
// bzw. 000, wenn ctl/exit-curl einen Fehler setzt.
const FAKE_CURL = String.raw`#!/usr/bin/env bash
ctl="$FAKE_HOST_CTL"
n=1
while [ -e "$ctl/curl-$n.args" ]; do n=$((n + 1)); done
printf '%s\n' "$@" >"$ctl/curl-$n.args"
cat >"$ctl/curl-$n.stdin"
format=''
output='-'
fail=0
next=''
for arg in "$@"; do
  case "$next" in
    format) format="$arg" ;;
    output) output="$arg" ;;
  esac
  next=''
  case "$arg" in
    -w | --write-out) next=format ;;
    -o | --output) next=output ;;
    -f | --fail) fail=1 ;;
  esac
done
if [ -z "$format" ]; then
  format="$(sed -n 's/^[[:space:]]*-*write-out[[:space:]]*[=: ][[:space:]]*//p' "$ctl/curl-$n.stdin")"
fi
if [ -f "$ctl/curl-noise" ]; then
  cat "$ctl/curl-noise"
  cat "$ctl/curl-noise" >&2
fi
code=0
[ -f "$ctl/exit-curl" ] && code="$(cat "$ctl/exit-curl")"
http=200
[ "$code" = 0 ] || http=000
[ -f "$ctl/http-code" ] && http="$(cat "$ctl/http-code")"
if [ "$fail" = 1 ] && [ "$http" -ge 400 ]; then
  code=22
elif [ "$http" != 000 ] && [ "$output" != /dev/null ]; then
  if [ -f "$ctl/answer" ]; then cat "$ctl/answer"; else printf OK; fi
fi
printf '%b' "$(printf '%s' "$format" | sed "s/%{http_code}/$http/g; s/%{response_code}/$http/g")"
exit "$code"
`;

const PASSED = ['HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LANG'];

const unquote = (value) => {
  const trimmed = value.trim();
  const quoted = /^"(.*)"$/.exec(trimmed);
  return quoted === null ? trimmed : quoted[1].replace(/\\(.)/g, '$1');
};

// Was ein echtes curl aus Befehlszeile und Konfiguration von stdin (`-K -`) als Ziel und Inhalt nähme.
function requestOf(args, stdin) {
  const urls = [];
  const bodies = [];
  const DATA = new Set(['-d', '--data', '--data-binary', '--data-raw', '--data-ascii']);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (/^https?:\/\//.test(arg)) urls.push(arg);
    else if (arg === '--url') urls.push(args[(i += 1)] ?? '');
    else if (DATA.has(arg)) bodies.push(args[(i += 1)] ?? '');
  }
  for (const line of stdin.split(/\r?\n/)) {
    const match = /^\s*(?:--)?([a-z-]+)\s*(?:=|:|\s)\s*(.*)$/.exec(line);
    if (match === null) continue;
    const [, key, value] = match;
    if (key === 'url') urls.push(unquote(value));
    else if (['data', 'data-binary', 'data-raw', 'data-ascii'].includes(key)) bodies.push(unquote(value));
  }
  return { urls, body: bodies.join('&') };
}

export function createHost() {
  const dir = mkdtempSync(join(tmpdir(), 'fluvo-disk-watch-'));
  const bin = join(dir, 'bin');
  const ctl = join(dir, 'ctl');
  for (const path of [bin, ctl]) mkdirSync(path);
  writeFileSync(join(bin, 'df'), FAKE_DF, { mode: 0o755 });
  writeFileSync(join(bin, 'curl'), FAKE_CURL, { mode: 0o755 });
  writeFileSync(join(bin, 'timeout'), FAKE_TIMEOUT, { mode: 0o755 });
  writeFileSync(join(ctl, 'df-inodes'), QUIET_INODES);
  writeFileSync(join(ctl, 'calls.log'), '');
  writeFileSync(join(ctl, 'df'), QUIET_HOST);
  const settings = join(dir, 'disk-watch.env');
  writeFileSync(settings, settingsText());

  const pathName = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  const baseEnv = {
    ...Object.fromEntries(
      PASSED.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]),
    ),
    [pathName]: scriptSearchPath({ bash: BASH, first: [bin], base: withoutSbin(process.env[pathName] ?? '') }),
    FAKE_HOST_CTL: posix(ctl),
    HOSTNAME: HOST_MARKER,
  };

  const host = {
    settings: posix(settings),
    control(name, text = '') {
      writeFileSync(join(ctl, name), text);
    },
    setSettings(text) {
      writeFileSync(settings, text);
    },
    removeSettings() {
      rmSync(settings, { force: true });
    },
    setDfInodes(...lines) {
      writeFileSync(join(ctl, 'df-inodes'), dfInodeText(...lines));
    },
    setDf(...lines) {
      writeFileSync(join(ctl, 'df'), dfText(...lines));
    },
    /** Startet die Plattenwarnung mit der Einstellungsdatei des Hosts; liefert { code, output }. */
    run(args = [posix(settings)]) {
      // Ohne Skript endete Bash mit 127 — eine Ablehnung wäre dann schon „bestanden“.
      if (!existsSync(DISK_WATCH)) throw new Error(`Skript fehlt: ${posix(DISK_WATCH)}`);
      return new Promise((resolvePromise, reject) => {
        const child = spawn(BASH, [posix(DISK_WATCH), ...args], {
          cwd: dir,
          env: baseEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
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
      });
    },
    /** Aufrufe von curl als { args, stdin, urls, body }. */
    curlCalls() {
      return readdirSync(ctl)
        .map((name) => /^curl-(\d+)\.args$/.exec(name)?.[1])
        .filter((n) => n !== undefined)
        .sort((a, b) => Number(a) - Number(b))
        .map((n) => {
          const args = readFileSync(join(ctl, `curl-${n}.args`), 'utf8').split('\n').slice(0, -1);
          const stdinPath = join(ctl, `curl-${n}.stdin`);
          const stdin = existsSync(stdinPath) ? readFileSync(stdinPath, 'utf8') : '';
          return { args, stdin, ...requestOf(args, stdin) };
        });
    },
    cleanUp() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return host;
}
