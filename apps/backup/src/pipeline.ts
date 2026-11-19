// Abzug, Verschließen und Probe in einem Datenstrom (ADR 0062 D3): pg_dump schreibt einmal, der
// Strom geht gleichzeitig in `age` (verschlüsselt in die Zwischendatei) und in pg_restore gegen die
// Wegwerf-Probe. Geprüft werden so genau die Bytes, die abgelegt werden. Klartext gibt es nur in den
// Leitungen, nie auf der Platte. Kommandozeilen tragen nie ein Passwort; es steht nur in der Umgebung
// des jeweiligen Kindprozesses.
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { open, rm, type FileHandle } from 'node:fs/promises';
import { once } from 'node:events';
import { Transform, type Readable, type Writable } from 'node:stream';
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

// Öffnen im Ernstfall (ADR 0062 D3): `-i -` liest den privaten Schlüssel von stdin — so steht er nie
// in einem Argument, in der Umgebung oder auf der Platte. Die Datei hängt der Aufrufer an.
export function ageDecryptCommand(): Command {
  return { command: 'age', args: ['-d', '-i', '-'], env: baseEnv() };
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

type Stdio = ['pipe' | 'ignore', 'pipe' | 'ignore', 'pipe'];
// Nur, was die Pipeline von einem Kindprozess braucht; Tests geben Ersatz-Prozesse herein.
export type PipelineChild = {
  readonly stdin: Writable | null;
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  kill(signal: NodeJS.Signals): boolean;
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  once(event: 'close', listener: () => void): unknown;
};
export type Spawn = (
  command: string,
  args: string[],
  options: { env: Record<string, string>; stdio: Stdio; windowsHide: boolean },
) => PipelineChild;
type Step = 'dump' | 'encrypt' | 'restore';
type Receiver = Exclude<Step, 'dump'>;
const RECEIVERS: readonly Receiver[] = ['encrypt', 'restore'];
const isToolStep = (step: PipelineStep): step is Step =>
  step === 'dump' || step === 'encrypt' || step === 'restore';

type Failure = { step: PipelineStep; code: number | null };

function startAll(commands: PipelineCommands, spawn: Spawn): Record<Step, PipelineChild> {
  const start = (c: Command, stdio: Stdio) =>
    spawn(c.command, [...c.args], { env: { ...c.env }, stdio, windowsHide: true });
  return {
    dump: start(commands.dump, ['ignore', 'pipe', 'pipe']),
    encrypt: start(commands.encrypt, ['pipe', 'pipe', 'pipe']),
    restore: start(commands.restore, ['pipe', 'ignore', 'pipe']),
  };
}

const exited = (child: PipelineChild): Promise<void> =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => child.once('close', () => resolve()));

/**
 * Hält fest, was jeder Empfänger vom Strom bekam, und liefert nach dem Ende aller Prozesse (alle mit
 * 0) den ersten, dem etwas fehlt. Entschieden wird an Tatsachen, die in jeder Reihenfolge der
 * Prozess-Enden gleich ausfallen:
 * - Kein Byte des Abzugs nach dem Ende des Empfängers: Was Node erst danach vom Abzug las, konnte er
 *   nie bekommen. pg_restore darf vor dem Ende des Stroms aufhören — das Custom-Format endet mit dem
 *   letzten Datenblock, und ohne vollständiges Archiv endet pg_restore nicht mit 0 —, aber nur, wenn
 *   danach nichts mehr kommt.
 * - Kein gescheitertes Schreiben in seine Leitung (`errored`, etwa EPIPE: er las nicht mehr).
 * - age zusätzlich: Es liest bis zum Ende seiner Eingabe und sieht dieses Ende erst, wenn alle Bytes
 *   übergeben sind und die Leitung zu ist (`writableFinished`). Zerstört Node die Leitung beim Ende
 *   des Prozesses vorher, wird sie nie `finished`: dann hörte age zu früh auf. `finished` heißt nur
 *   „ans Betriebssystem übergeben“; Bytes, die dort noch ungelesen liegen, sieht die Prüfung nicht —
 *   dafür steht, dass age erst nach dem Ende seiner Eingabe mit 0 endet. Das steht schon beim
 *   Ende von age fest, darum meldet es `stopEarly` sofort — sonst liefe der Abzug weiter, und enden
 *   beide Empfänger früh, wartete er ohne Leser für immer auf Platz.
 * `stdin === null` gibt es bei `startAll` nicht; ohne Leitung bekam der Empfänger nichts.
 */
function watchReceivers(
  children: Record<Step, PipelineChild>,
  stopEarly: (f: Failure) => void,
): () => Failure | undefined {
  const source = children.dump.stdout;
  let produced = 0;
  source?.on('data', (chunk: Buffer) => {
    produced += chunk.length;
  });
  const producedAtExit: Partial<Record<Receiver, number>> = {};
  for (const step of RECEIVERS) {
    const input = children[step].stdin;
    children[step].on('exit', (code) => {
      producedAtExit[step] = produced;
      // Node hat die Leitung beim Ende schon zerstört. Abkoppeln, bevor der Abzug hineinschreibt: Ein
      // Schreiben in eine zerstörte Leitung hielte den Abzug sonst für immer an (pipe wartet auf drain).
      if (input !== null) source?.unpipe(input);
      if (step === 'encrypt' && input?.writableFinished !== true) stopEarly({ step, code });
    });
  }
  const complete = (step: Receiver): boolean => {
    const input = children[step].stdin;
    return (
      input !== null &&
      input.errored === null &&
      producedAtExit[step] === produced &&
      (step !== 'encrypt' || input.writableFinished)
    );
  };
  return () => {
    const step = RECEIVERS.find((receiver) => !complete(receiver));
    return step === undefined ? undefined : { step, code: children[step].exitCode };
  };
}

const failed = (f: Failure, stderr: Record<Step, string>): PipelineResult => ({
  ok: false,
  step: f.step,
  code: f.code,
  summary: isToolStep(f.step) ? summarizeToolError(stderr[f.step]) : '',
});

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
    // Ein Werkzeug mit Fehler stoppt sofort alle, nicht erst am Schließen aller Leitungen: Die
    // Eingangsleitung eines abgebrochenen Empfängers schließt sonst erst, wenn der Abzug fertig ist.
    // Ob ein Empfänger mit 0 zu früh aufhörte, entscheidet erst `watchReceivers` am Ende: In
    // welcher Reihenfolge Node die Enden meldet, sagt darüber nichts (age endet oft vor pg_dump).
    child.on('exit', (code) => {
      if (stopping) return;
      if (code !== 0) fail({ step, code });
    });
  }
  // Bricht ein Empfänger ab, scheitert das Schreiben in seine Leitung (EPIPE). Das ist nur die Folge:
  // Bei einem Fehler zählen Exit-Code und Fehlerausgabe des Werkzeugs, sonst hält `watchReceivers`
  // das gescheiterte Schreiben als unvollständigen Empfang fest.
  children.encrypt.stdin?.on('error', () => {});
  children.restore.stdin?.on('error', () => {});
  if (children.encrypt.stdin) children.dump.stdout?.pipe(children.encrypt.stdin);
  if (children.restore.stdin) children.dump.stdout?.pipe(children.restore.stdin);
  const incompleteReceiver = watchReceivers(children, fail);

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

  const outcome = failure ?? incompleteReceiver();
  if (outcome !== undefined) {
    if (!file.closed) file.destroy();
    await fileClosed;
    await rm(o.partialPath, { force: true });
    return failed(outcome, stderr);
  }
  await fileClosed;
  return { ok: true, bytes, sha256Base64: hash.digest('base64') };
}
