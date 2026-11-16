// Abzug, Verschließen und Probe in einem Datenstrom (ADR 0062 D3): pg_dump schreibt einmal, der
// Strom geht gleichzeitig in `age` (verschlüsselt in die Zwischendatei) und in pg_restore gegen die
// Wegwerf-Probe. Geprüft werden so genau die Bytes, die abgelegt werden. Klartext gibt es nur in den
// Leitungen, nie auf der Platte. Kommandozeilen tragen nie ein Passwort; es steht nur in der Umgebung
// des jeweiligen Kindprozesses.
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { open, rm, type FileHandle } from 'node:fs/promises';
import { once } from 'node:events';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { BackupConfig } from './config.ts';

export type Command = {
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
};
export type PipelineCommands = { dump: Command; encrypt: Command; restore: Command };
export type PipelineStep = 'dump' | 'encrypt' | 'restore' | 'write' | 'aborted';
export type PipelineResult =
  | { ok: true; bytes: number; sha256Base64: string }
  | { ok: false; step: PipelineStep; code: number | null; summary: string };

export const PROBE_DATABASE = 'fluvo_probe';
const STDERR_LIMIT = 64 * 1024;
// Suchpfad des Images; die Kinder bekommen keine übrige Umgebung des Containers.
const SYSTEM_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const CONNECT_TIMEOUT_SECONDS = '30';

const baseEnv = (): Record<string, string> => ({ PATH: process.env.PATH ?? SYSTEM_PATH });

// TLS für libpq-Werkzeuge (Q32), immer ausdrücklich: Ohne PGSSLMODE nähme libpq `prefer` und
// verschlüsselte womöglich, ohne zu prüfen. `verify-full` prüft Zertifikat und Rechnernamen.
function sourceTlsEnv(tls: BackupConfig['source']['tls']): Record<string, string> {
  return tls.mode === 'verify-full'
    ? { PGSSLMODE: 'verify-full', PGSSLROOTCERT: tls.caFile }
    : { PGSSLMODE: 'disable' };
}

export function pgDumpCommand(source: BackupConfig['source']): Command {
  return {
    command: 'pg_dump',
    args: [
      '-Fc',
      '--no-password',
      '-h',
      source.host,
      '-p',
      String(source.port),
      '-U',
      source.user,
      '-d',
      source.database,
    ],
    env: {
      ...baseEnv(),
      PGPASSWORD: source.password,
      PGAPPNAME: 'fluvo-backup',
      PGCONNECT_TIMEOUT: CONNECT_TIMEOUT_SECONDS,
      ...sourceTlsEnv(source.tls),
    },
  };
}

export function ageCommand(recipient: string): Command {
  // Nur verschließen: Der Server kennt den Öffnungsschlüssel nie (ADR 0062 A).
  return { command: 'age', args: ['-r', recipient], env: baseEnv() };
}

export function pgRestoreCommand(probe: BackupConfig['probe']): Command {
  return {
    command: 'pg_restore',
    args: [
      '--exit-on-error',
      '--single-transaction',
      '--no-password',
      '-h',
      probe.host,
      '-p',
      String(probe.port),
      '-U',
      probe.user,
      '-d',
      PROBE_DATABASE,
    ],
    env: {
      ...baseEnv(),
      PGPASSWORD: probe.password,
      PGAPPNAME: 'fluvo-backup-probe',
      PGCONNECT_TIMEOUT: CONNECT_TIMEOUT_SECONDS,
      // Die Probe liegt im eigenen Proben-Netz und spricht nie TLS, gleich was für die Quelle gilt.
      PGSSLMODE: 'disable',
    },
  };
}

/**
 * Erste Fehlerzeile eines Werkzeugs ohne Werte: ab dem ersten Anführungszeichen abgeschnitten,
 * Schlüsselwerte `(…)=(…)`, höchstens 300 Zeichen. Die rohe Ausgabe von pg_restore kann Kundendaten
 * enthalten und erscheint nie im Protokoll (Regel 8).
 */
export function summarizeToolError(stderr: string): string {
  const line = stderr
    .split(/\r?\n/)
    .find(
      (l) =>
        /\b(error|fatal|panic)\b/i.test(l) && !/^\s*(DETAIL|CONTEXT|HINT|LINE \d+|QUERY):/.test(l),
    );
  if (line === undefined) return '';
  const quote = line.search(/["']/);
  const kept = quote === -1 ? line : `${line.slice(0, quote)}…`;
  return kept.replace(/\([^)]*\)=\([^)]*\)/g, '(…)=(…)').slice(0, 300);
}

type Spawn = typeof nodeSpawn;
type Step = 'dump' | 'encrypt' | 'restore';
const isToolStep = (step: PipelineStep): step is Step =>
  step === 'dump' || step === 'encrypt' || step === 'restore';

type Failure = { step: PipelineStep; code: number | null };

function startAll(commands: PipelineCommands, spawn: Spawn): Record<Step, ChildProcess> {
  const start = (c: Command, stdio: ['pipe' | 'ignore', 'pipe' | 'ignore', 'pipe']) =>
    spawn(c.command, [...c.args], { env: { ...c.env }, stdio, windowsHide: true });
  return {
    dump: start(commands.dump, ['ignore', 'pipe', 'pipe']),
    encrypt: start(commands.encrypt, ['pipe', 'pipe', 'pipe']),
    restore: start(commands.restore, ['pipe', 'ignore', 'pipe']),
  };
}

const exited = (child: ChildProcess): Promise<void> =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => child.once('close', () => resolve()));

async function openPartial(path: string): Promise<FileHandle | undefined> {
  try {
    // Neu anlegen, nie eine vorhandene Datei übernehmen; nur für den Eigentümer lesbar.
    return await open(path, 'wx', 0o600);
  } catch {
    // Vorhanden oder nicht anlegbar: Die Datei gehört nicht diesem Lauf und bleibt unberührt.
    return undefined;
  }
}

export async function runPipeline(o: {
  commands: PipelineCommands;
  partialPath: string;
  spawn?: Spawn;
  signal?: AbortSignal;
}): Promise<PipelineResult> {
  const handle = await openPartial(o.partialPath);
  if (handle === undefined) return { ok: false, step: 'write', code: null, summary: '' };

  const file = handle.createWriteStream({ flush: true });
  const fileClosed = once(file, 'close');
  const children = startAll(o.commands, o.spawn ?? nodeSpawn);
  const stderr: Record<Step, string> = { dump: '', encrypt: '', restore: '' };
  let failure: Failure | undefined;
  let stopping = false;

  const stopAll = (): void => {
    stopping = true;
    // Leitungen selbst schließen: Ein beendeter Empfänger ließe den Abzug sonst auf Platz warten.
    children.dump.stdout?.unpipe();
    children.encrypt.stdin?.destroy();
    children.restore.stdin?.destroy();
    for (const child of Object.values(children)) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  };
  const fail = (f: Failure): void => {
    if (failure !== undefined) return;
    failure = f;
    stopAll();
  };

  for (const step of ['dump', 'encrypt', 'restore'] as const) {
    const child = children[step];
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      if (stderr[step].length < STDERR_LIMIT) stderr[step] += chunk;
    });
    child.on('error', () => fail({ step, code: null }));
    // Am Prozess-Ende entscheiden, nicht am Schließen aller Leitungen: Die Eingangsleitung eines
    // abgebrochenen Empfängers schließt sonst erst, wenn der Abzug fertig ist.
    child.on('exit', (code) => {
      if (stopping) return;
      // Endet Verschließen oder Probe vor dem Abzug, fehlt ihnen ein Teil des Stroms.
      const early = step !== 'dump' && children.dump.exitCode === null;
      if (code !== 0 || early) fail({ step, code });
    });
  }
  // Bricht ein Empfänger ab, scheitert das Schreiben in seine Leitung (EPIPE). Das ist nur die Folge;
  // maßgeblich sind Exit-Code und Fehlerausgabe des Werkzeugs.
  children.encrypt.stdin?.on('error', () => {});
  children.restore.stdin?.on('error', () => {});
  if (children.encrypt.stdin) children.dump.stdout?.pipe(children.encrypt.stdin);
  if (children.restore.stdin) children.dump.stdout?.pipe(children.restore.stdin);

  const hash = createHash('sha256');
  let bytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      bytes += chunk.length;
      done(null, chunk);
    },
  });
  const written = children.encrypt.stdout
    ? pipeline(children.encrypt.stdout, counter, file).catch(() =>
        fail({ step: 'write', code: null }),
      )
    : Promise.resolve();

  const onAbort = (): void => fail({ step: 'aborted', code: null });
  if (o.signal?.aborted === true) onAbort();
  o.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    await Promise.all([...Object.values(children).map(exited), written]);
  } finally {
    o.signal?.removeEventListener('abort', onAbort);
  }

  if (failure !== undefined) {
    if (!file.closed) file.destroy();
    await fileClosed;
    await rm(o.partialPath, { force: true });
    return {
      ok: false,
      step: failure.step,
      code: failure.code,
      summary: isToolStep(failure.step) ? summarizeToolError(stderr[failure.step]) : '',
    };
  }
  await fileClosed;
  return { ok: true, bytes, sha256Base64: hash.digest('base64') };
}
