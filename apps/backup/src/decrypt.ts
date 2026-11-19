// Öffnen einer Sicherung im Ernstfall (ADR 0062 D3, „Rückspielen im Ernstfall“): Der Betreiber leitet
// den Klartext von stdout direkt in pg_restore im Datenbank-Container. Der private Schlüssel kommt nur
// über stdin und geht nur über die Leitung an age — nie als Argument, nie in die Umgebung, nie auf die
// Platte, nie ins Protokoll. Die verschlüsselte Datei ist ein Argument, der Klartext nur in der Leitung.
// stdout gehört allein dem Klartext; Meldungen gehen über `log` (im Einstieg nach stderr).
import { spawn as nodeSpawn } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Log } from './log.ts';
import { isBackupFileName } from './names.ts';
import { ageDecryptCommand, type Command, type PipelineChild, type Spawn } from './pipeline.ts';

export type DecryptReason =
  | 'name_invalid'
  | 'stdout_is_terminal'
  | 'not_found'
  | 'key_missing'
  | 'key_invalid'
  | 'key_unreadable'
  | 'age_failed'
  | 'output_failed'
  | 'aborted';
export type DecryptResult = { ok: true; bytes: number } | { ok: false; reason: DecryptReason };
export type ParsedIdentities =
  { ok: true; identities: string } | { ok: false; reason: 'key_missing' | 'key_invalid' };

// Privater age-Schlüssel: `AGE-SECRET-KEY-1` + 58 Zeichen Bech32 in Großschreibung. Die Prüfsumme
// prüft age selbst; hier geht es nur darum, dass nichts anderes bei age ankommt.
const SECRET_KEY = /^AGE-SECRET-KEY-1[02-9AC-HJ-NP-Z]{58}$/;
// Eine Schlüsseldatei von age-keygen hat rund 200 Bytes; mehr als das hier ist kein Schlüssel.
const MAX_KEY_INPUT = 16 * 1024;
// Byte-Order-Mark am Anfang, wie sie Werkzeuge unter Windows gern voranstellen.
const LEADING_BOM = new RegExp(`^${String.fromCodePoint(0xfeff)}`);
// So lange darf age nach SIGTERM brauchen, dann folgt SIGKILL (wie in der Sicherungs-Pipeline).
const KILL_GRACE_MS = 5_000;

export type SetTimer = (ms: number, run: () => void) => () => void;

const realTimer: SetTimer = (ms, run) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/**
 * Schlüssel aus dem, was auf stdin kam: eine Zeile `AGE-SECRET-KEY-1…` oder eine Schlüsseldatei von
 * age-keygen. Kommentare, Leerzeilen, Windows-Zeilenenden und ein BOM (Zwischenablage unter Windows)
 * fallen weg; jede übrige Zeile muss ein Schlüssel sein.
 */
export function parseIdentities(input: Buffer): ParsedIdentities {
  if (input.length > MAX_KEY_INPUT) return { ok: false, reason: 'key_invalid' };
  const lines = input
    .toString('utf8')
    .replace(LEADING_BOM, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (lines.length === 0) return { ok: false, reason: 'key_missing' };
  if (!lines.every((line) => SECRET_KEY.test(line))) return { ok: false, reason: 'key_invalid' };
  return { ok: true, identities: lines.map((line) => `${line}\n`).join('') };
}

type KeyInput = { ok: true; data: Buffer } | { ok: false; reason: DecryptReason };

// Liest stdin bis zum Ende, aber höchstens etwas mehr als ein Schlüssel groß sein kann; ein Abbruch
// beendet auch ein Warten auf eine Eingabe, die nie kommt.
function readKeyInput(stream: Readable, signal: AbortSignal | undefined): Promise<KeyInput> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (result: KeyInput): void => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onError);
      signal?.removeEventListener('abort', onAbort);
      stream.pause();
      resolve(result);
    };
    function onData(chunk: Buffer | string): void {
      const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += data.length;
      if (size > MAX_KEY_INPUT) finish({ ok: false, reason: 'key_invalid' });
      else chunks.push(data);
    }
    function onEnd(): void {
      finish({ ok: true, data: Buffer.concat(chunks) });
    }
    function onError(): void {
      // Lesefehler eigens benannt: Er deutet auf die Leitung, nicht auf einen fehlenden Schlüssel.
      finish({ ok: false, reason: 'key_unreadable' });
    }
    function onAbort(): void {
      finish({ ok: false, reason: 'aborted' });
    }
    if (signal?.aborted === true) {
      resolve({ ok: false, reason: 'aborted' });
      return;
    }
    stream.on('data', onData);
    stream.once('end', onEnd);
    stream.once('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Nur eine reguläre Datei im Ordner selbst; lstat folgt keinem Link aus dem Ordner hinaus.
async function isFileInFolder(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch {
    // Fehlt oder ist nicht lesbar: Der Systemfehler nennt den Pfad und bleibt außen vor.
    return false;
  }
}

type AgeOutcome =
  | { ok: true; bytes: number }
  | { ok: false; reason: 'age_failed' | 'output_failed' | 'aborted'; code: number | null };

const running = (child: PipelineChild): boolean =>
  child.exitCode === null && child.signalCode === null;

async function runAge(o: {
  command: Command;
  path: string;
  identities: string;
  stdout: Writable;
  spawn: Spawn;
  setTimer: SetTimer;
  signal: AbortSignal | undefined;
}): Promise<AgeOutcome> {
  const child = o.spawn(o.command.command, [...o.command.args, o.path], {
    env: { ...o.command.env },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let failure: 'age_failed' | 'output_failed' | 'aborted' | undefined;
  let cancelHardKill: (() => void) | undefined;
  const stop = (reason: NonNullable<typeof failure>): void => {
    failure ??= reason;
    if (!running(child) || cancelHardKill !== undefined) return;
    // SIGTERM: age hat nichts aufzuräumen, es soll nur nicht weiter Klartext erzeugen. Übergeht es
    // das Signal, endet es nach der Frist hart; sonst hinge der Befehl samt Leitung.
    child.kill('SIGTERM');
    cancelHardKill = o.setTimer(KILL_GRACE_MS, () => {
      if (running(child)) child.kill('SIGKILL');
    });
  };
  child.on('exit', () => cancelHardKill?.());

  // Was age auf stderr sagt, wird verworfen: Es kann Eingaben wiederholen. Gelesen wird es trotzdem,
  // sonst bliebe age bei voller Leitung stehen.
  child.stderr?.resume();
  // Endet age, bevor es den Schlüssel liest, scheitert das Schreiben; maßgeblich ist sein Exit-Code.
  child.stdin?.on('error', () => {});
  child.stdin?.end(o.identities);

  const ended = new Promise<number | null>((resolve) => {
    child.once('close', () => resolve(child.exitCode));
    child.on('error', () => {
      stop('age_failed');
      // Ein Programm, das nicht startet, schließt seine Leitungen womöglich nie von selbst.
      child.stdout?.destroy();
      resolve(null);
    });
  });

  let bytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      done(null, chunk);
    },
  });
  const written = child.stdout
    ? pipeline(child.stdout, counter, o.stdout).catch(() => stop('output_failed'))
    : Promise.resolve();

  const onAbort = (): void => stop('aborted');
  if (o.signal?.aborted === true) onAbort();
  o.signal?.addEventListener('abort', onAbort, { once: true });
  let code: number | null;
  try {
    [code] = await Promise.all([ended, written]);
  } finally {
    o.signal?.removeEventListener('abort', onAbort);
    cancelHardKill?.();
  }
  if (failure !== undefined) return { ok: false, reason: failure, code };
  if (code !== 0) return { ok: false, reason: 'age_failed', code };
  return { ok: true, bytes };
}

export async function runDecrypt(o: {
  name: string | undefined;
  dir: string;
  stdin: Readable;
  stdout: Writable;
  stdoutIsTerminal: boolean;
  log: Log;
  command?: Command;
  spawn?: Spawn;
  setTimer?: SetTimer;
  signal?: AbortSignal;
}): Promise<DecryptResult> {
  const fail = (
    reason: DecryptReason,
    fields: Readonly<Record<string, string | number>> = {},
  ): DecryptResult => {
    o.log('decrypt_failed', { reason, ...fields });
    return { ok: false, reason };
  };
  // Ein ungültiger Name kommt nie ins Protokoll: Er kann alles Mögliche enthalten.
  if (o.name === undefined || !isBackupFileName(o.name)) return fail('name_invalid');
  const name = o.name;
  // Klartext auf einem Bildschirm stünde im Verlauf des Terminals; er gehört nur in die Leitung.
  if (o.stdoutIsTerminal) return fail('stdout_is_terminal', { name });
  const path = join(o.dir, name);
  if (!(await isFileInFolder(path))) return fail('not_found', { name });

  const input = await readKeyInput(o.stdin, o.signal);
  if (!input.ok) return fail(input.reason, { name });
  const parsed = parseIdentities(input.data);
  if (!parsed.ok) return fail(parsed.reason, { name });
  if (o.signal?.aborted === true) return fail('aborted', { name });

  const outcome = await runAge({
    command: o.command ?? ageDecryptCommand(),
    path,
    identities: parsed.identities,
    stdout: o.stdout,
    spawn: o.spawn ?? nodeSpawn,
    setTimer: o.setTimer ?? realTimer,
    signal: o.signal,
  });
  if (!outcome.ok) {
    const code =
      outcome.reason === 'age_failed' && outcome.code !== null ? { code: outcome.code } : {};
    return fail(outcome.reason, { name, ...code });
  }
  o.log('decrypt_succeeded', { name, bytes: outcome.bytes });
  return { ok: true, bytes: outcome.bytes };
}
