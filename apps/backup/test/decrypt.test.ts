import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter, once } from 'node:events';
import { PassThrough, Readable, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseIdentities, runDecrypt, type DecryptResult } from '../src/decrypt.ts';
import { jsonLog } from '../src/log.ts';
import { ageDecryptCommand, type Command } from '../src/pipeline.ts';

// Öffnen einer Sicherung im Ernstfall (ADR 0062 D3): Der private Schlüssel kommt nur über stdin, die
// verschlüsselte Datei als Argument, der Klartext geht nur an stdout. Statt age laufen kurze
// Node-Skripte als Ersatz; ihr „Entschlüsseln“ kippt jedes Byte (XOR) und gelingt nur, wenn genau der
// erwartete Schlüssel ankam.

const BECH32_UPPER = 'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L';
// Formal gültige, erkennbar unechte Schlüssel: `AGE-SECRET-KEY-1` + 58 Zeichen Bech32.
const KEY = `AGE-SECRET-KEY-1${'FAKETESTKEY'.padEnd(58, 'Q')}`;
const OTHER_KEY = `AGE-SECRET-KEY-1${(BECH32_UPPER + BECH32_UPPER).slice(0, 58)}`;
const NAME = 'fluvo-fluvo-20261116T010000Z.dump.age';
const BOM = String.fromCodePoint(0xfeff);
const MARKER = 'FLUVO-PLAINTEXT-MARKER-';
const PLAIN = Buffer.alloc(256 * 1024, MARKER);
const xor = (data: Buffer): Buffer => Buffer.from(data.map((byte) => byte ^ 0x5a));
const CIPHER = xor(PLAIN);

// Das Kind bekommt nur, was der Befehl mitbringt. Unter Windows braucht Node SystemRoot zum Starten.
function childEnv(): Record<string, string> {
  const root = process.env.SystemRoot;
  return root === undefined ? {} : { SystemRoot: root };
}

const node = (script: string, ...args: string[]): Command => ({
  command: process.execPath,
  args: ['-e', script, ...args],
  env: childEnv(),
});

// Liest stdin ganz; nur wenn genau der erwartete Text (erstes Argument) ankam, gibt es die Datei (letztes
// Argument) gekippt aus. Sonst scheitert es wie age mit einer Fehlerzeile, die Eingabe und Datei nennt.
const AGE_FAKE = `
const fs = require('node:fs');
const args = process.argv.slice(1);
const expected = args[0];
const file = args[args.length - 1];
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  const got = Buffer.concat(chunks).toString('utf8');
  if (got !== expected || args.length !== 2) {
    process.stderr.write('Error reading "-": ' + JSON.stringify(got) + ' ' + file + '\\n');
    process.exitCode = 1;
    return;
  }
  const data = fs.readFileSync(file);
  for (let i = 0; i < data.length; i++) data[i] ^= 0x5a;
  process.stdout.write(data);
});`;

// Scheitert wie age mit falschem Schlüssel: keine Ausgabe, eine Fehlerzeile mit Schlüssel und Klartext.
const AGE_FAILS = `
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  process.stderr.write('Error: no identity matched ' + Buffer.concat(chunks).toString('utf8') + ' ${MARKER}\\n');
  process.exitCode = 1;
});`;

// Schreibt seine Prozessnummer in die Datei (erstes Argument), gibt einen Teil aus und hängt dann.
const AGE_HANGS = `
require('node:fs').writeFileSync(process.argv[1], String(process.pid));
process.stdin.resume();
process.stdout.write(Buffer.alloc(1024, ${JSON.stringify(MARKER)}));
setInterval(() => {}, 60000);`;

let dir: string;
let lines: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fluvo-backup-decrypt-'));
  lines = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const log = () =>
  jsonLog(
    (line) => lines.push(line),
    () => new Date('2026-11-18T10:00:00.000Z'),
  );

function input(text: string | Buffer): Readable {
  return Readable.from([typeof text === 'string' ? Buffer.from(text) : text]);
}

// Eingabe, die festhält, ob überhaupt gelesen wurde.
function untouchedInput(): { stream: Readable; touched: () => boolean } {
  let touched = false;
  const stream = new Readable({
    read() {
      touched = true;
      this.push(Buffer.from(`${KEY}\n`));
      this.push(null);
    },
  });
  return { stream, touched: () => touched };
}

function collector(onData?: () => void): { stream: Writable; bytes: () => Buffer } {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk);
      onData?.();
      done();
    },
  });
  return { stream, bytes: () => Buffer.concat(chunks) };
}

async function placeBackup(name = NAME, content: Buffer = CIPHER): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, content);
  return path;
}

type Run = { result: DecryptResult; stdout: Buffer };

async function decrypt(o: {
  name?: string | undefined;
  stdin?: Readable;
  command?: Command;
  stdoutIsTerminal?: boolean;
  stdout?: Writable;
  signal?: AbortSignal;
}): Promise<Run> {
  const out = collector();
  const result = await runDecrypt({
    name: 'name' in o ? o.name : NAME,
    dir,
    stdin: o.stdin ?? input(`${KEY}\n`),
    stdout: o.stdout ?? out.stream,
    stdoutIsTerminal: o.stdoutIsTerminal ?? false,
    log: log(),
    command: o.command ?? node(AGE_FAKE, `${KEY}\n`),
    ...(o.signal === undefined ? {} : { signal: o.signal }),
  });
  return { result, stdout: out.bytes() };
}

function parsedLines(): unknown[] {
  return lines.map((line) => JSON.parse(line));
}

// Kontrollwerte: weder Schlüssel noch Klartext noch Fehlertext von age stehen je im Protokoll.
function expectNothingSecretLogged(): void {
  const text = lines.join('\n');
  expect(text).not.toContain('FAKETESTKEY');
  expect(text).not.toContain('AGE-SECRET-KEY');
  expect(text).not.toContain(MARKER);
  expect(text).not.toContain('Error');
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM heißt: Den Prozess gibt es, er gehört nur jemand anderem.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

describe('ageDecryptCommand', () => {
  it('reads the identity from stdin and leaves the file to be named as argument', () => {
    const command = ageDecryptCommand();
    expect(command.command).toBe('age');
    expect(command.args).toEqual(['-d', '-i', '-']);
    expect(Object.keys(command.env)).toEqual(['PATH']);
  });
});

describe('parseIdentities', () => {
  it('passes a single key line on with a line break', () => {
    expect(parseIdentities(Buffer.from(KEY))).toEqual({ ok: true, identities: `${KEY}\n` });
  });

  it('keeps only the keys of an age key file, without comments, blank lines, CR or BOM', () => {
    const file =
      BOM +
      '# created: 2026-11-18T10:00:00Z\r\n' +
      '# public key: age1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54khce6\r\n' +
      `  ${KEY}  \r\n\r\n${OTHER_KEY}\r\n`;
    expect(parseIdentities(Buffer.from(file))).toEqual({
      ok: true,
      identities: `${KEY}\n${OTHER_KEY}\n`,
    });
  });

  it.each([
    ['empty input', ''],
    ['only blank lines', '\n \r\n\t\n'],
    ['only comments', '# created: 2026-11-18T10:00:00Z\n# public key: age1x\n'],
  ])('reports a missing key for %s', (_case, text) => {
    expect(parseIdentities(Buffer.from(text))).toEqual({ ok: false, reason: 'key_missing' });
  });

  it.each([
    ['a public key', 'age1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54khce6'],
    ['a lower-case key', KEY.toLowerCase()],
    ['a key one character short', KEY.slice(0, -1)],
    ['a key one character long', `${KEY}Q`],
    ['a character outside Bech32', `${KEY.slice(0, -1)}B`],
    ['text after the key', `${KEY} trailing`],
    ['a key next to another line', `${KEY}\nsomething else`],
    ['a password', 'correct horse battery staple'],
  ])('rejects %s', (_case, text) => {
    expect(parseIdentities(Buffer.from(text))).toEqual({ ok: false, reason: 'key_invalid' });
  });

  it('rejects a key file written as UTF-16', () => {
    expect(parseIdentities(Buffer.from(`${BOM}${KEY}\r\n`, 'utf16le'))).toEqual({
      ok: false,
      reason: 'key_invalid',
    });
  });

  it('reads the doubled carriage returns of a key exported to stdout on Windows', () => {
    // keepassxc-cli `attachment-export --stdout` macht unter Windows aus CRLF ein CR CR LF.
    expect(parseIdentities(Buffer.from(`# created: x\r\r\n${KEY}\r\r\n`))).toEqual({
      ok: true,
      identities: `${KEY}\n`,
    });
  });
});

describe('runDecrypt — success', () => {
  it('hands the key to age on stdin, names the file as argument and streams the plaintext to stdout', async () => {
    await placeBackup();
    const { result, stdout } = await decrypt({});
    expect(result).toEqual({ ok: true, bytes: PLAIN.length });
    expect(stdout.equals(PLAIN)).toBe(true);
    expect(parsedLines()).toEqual([
      {
        time: '2026-11-18T10:00:00.000Z',
        event: 'decrypt_succeeded',
        name: NAME,
        bytes: PLAIN.length,
      },
    ]);
    expectNothingSecretLogged();
  });

  it('accepts the key as an age key file with comments and Windows line ends', async () => {
    await placeBackup();
    const { result, stdout } = await decrypt({
      stdin: input(`# created: 2026-11-18T10:00:00Z\r\n# public key: age1x\r\n${KEY}\r\n`),
    });
    expect(result.ok).toBe(true);
    expect(stdout.equals(PLAIN)).toBe(true);
    expectNothingSecretLogged();
  });

  it('leaves nothing but the backup in the folder', async () => {
    await placeBackup();
    await decrypt({});
    expect(await readFile(join(dir, NAME))).toEqual(CIPHER);
  });
});

describe('runDecrypt — the name', () => {
  it.each([
    ['no name', undefined],
    ['a parent folder', `../${NAME}`],
    ['a sub folder', `sub/${NAME}`],
    ['an absolute path', `/backups/${NAME}`],
    ['an unfinished file', `${NAME}.partial`],
    ['an unrelated file', 'secrets.env'],
  ])('refuses %s before reading the key or starting age', async (_case, name) => {
    await placeBackup();
    const stdin = untouchedInput();
    const { result, stdout } = await decrypt({
      name,
      stdin: stdin.stream,
      command: node(AGE_FAILS),
    });
    expect(result).toEqual({ ok: false, reason: 'name_invalid' });
    expect(stdout.length).toBe(0);
    expect(stdin.touched()).toBe(false);
    expect(parsedLines()).toEqual([
      { time: '2026-11-18T10:00:00.000Z', event: 'decrypt_failed', reason: 'name_invalid' },
    ]);
  });

  it('reports a backup that is not in the folder', async () => {
    const stdin = untouchedInput();
    const { result, stdout } = await decrypt({ stdin: stdin.stream });
    expect(result).toEqual({ ok: false, reason: 'not_found' });
    expect(stdout.length).toBe(0);
    expect(stdin.touched()).toBe(false);
    expect(parsedLines()).toEqual([
      {
        time: '2026-11-18T10:00:00.000Z',
        event: 'decrypt_failed',
        reason: 'not_found',
        name: NAME,
      },
    ]);
  });

  it('does not take a folder with a backup name for a backup', async () => {
    await mkdir(join(dir, NAME));
    const { result } = await decrypt({});
    expect(result).toEqual({ ok: false, reason: 'not_found' });
  });

  it.skipIf(process.platform === 'win32')(
    'does not follow a link with a backup name out of the folder',
    async () => {
      const outside = await mkdtemp(join(tmpdir(), 'fluvo-backup-outside-'));
      try {
        await writeFile(join(outside, NAME), CIPHER);
        await symlink(join(outside, NAME), join(dir, NAME));
        const { result, stdout } = await decrypt({});
        expect(result).toEqual({ ok: false, reason: 'not_found' });
        expect(stdout.length).toBe(0);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    },
  );
});

describe('runDecrypt — the key', () => {
  it.each([
    ['empty stdin', ''],
    ['only comments', '# public key: age1x\n'],
  ])('reports a missing key on %s without starting age', async (_case, text) => {
    await placeBackup();
    const { result, stdout } = await decrypt({ stdin: input(text), command: node(AGE_FAILS) });
    expect(result).toEqual({ ok: false, reason: 'key_missing' });
    expect(stdout.length).toBe(0);
    expect(parsedLines()).toEqual([
      {
        time: '2026-11-18T10:00:00.000Z',
        event: 'decrypt_failed',
        reason: 'key_missing',
        name: NAME,
      },
    ]);
  });

  it('rejects something that is not a private key without repeating it', async () => {
    await placeBackup();
    const { result, stdout } = await decrypt({
      stdin: input(`AGE-SECRET-KEY-1FAKETESTKEY-not-valid\n`),
      command: node(AGE_FAILS),
    });
    expect(result).toEqual({ ok: false, reason: 'key_invalid' });
    expect(stdout.length).toBe(0);
    expectNothingSecretLogged();
  });

  it('stops reading an input that is far too long for a key', async () => {
    await placeBackup();
    // Endlose Eingabe: Ohne Grenze liefe der Speicher voll, statt dass die Prüfung endet.
    const endless = new Readable({
      read() {
        this.push(Buffer.alloc(1024, 'Q'));
      },
    });
    const { result, stdout } = await decrypt({ stdin: endless, command: node(AGE_FAILS) });
    expect(result).toEqual({ ok: false, reason: 'key_invalid' });
    expect(stdout.length).toBe(0);
  });
});

describe('runDecrypt — failures', () => {
  it('ends with a fixed line and no output when age fails, without passing on what age said', async () => {
    await placeBackup();
    const { result, stdout } = await decrypt({ command: node(AGE_FAILS) });
    expect(result).toEqual({ ok: false, reason: 'age_failed' });
    expect(stdout.length).toBe(0);
    expect(parsedLines()).toEqual([
      {
        time: '2026-11-18T10:00:00.000Z',
        event: 'decrypt_failed',
        reason: 'age_failed',
        name: NAME,
        code: 1,
      },
    ]);
    expectNothingSecretLogged();
  });

  it('fails when the wrong key reaches age', async () => {
    await placeBackup();
    const { result, stdout } = await decrypt({ stdin: input(`${OTHER_KEY}\n`) });
    expect(result).toEqual({ ok: false, reason: 'age_failed' });
    expect(stdout.length).toBe(0);
    expectNothingSecretLogged();
  });

  it('fails when age cannot be started', async () => {
    await placeBackup();
    const { result, stdout } = await decrypt({
      command: { command: join(dir, 'no-such-age'), args: ['-d', '-i', '-'], env: childEnv() },
    });
    expect(result).toEqual({ ok: false, reason: 'age_failed' });
    expect(stdout.length).toBe(0);
    expectNothingSecretLogged();
  });

  it('refuses to write the plaintext to a terminal, before reading the key', async () => {
    await placeBackup();
    const stdin = untouchedInput();
    const { result, stdout } = await decrypt({ stdin: stdin.stream, stdoutIsTerminal: true });
    expect(result).toEqual({ ok: false, reason: 'stdout_is_terminal' });
    expect(stdout.length).toBe(0);
    expect(stdin.touched()).toBe(false);
  });

  it('stops age when the receiving side goes away', async () => {
    await placeBackup();
    const pidFile = join(dir, 'age.pid');
    const broken = new Writable({
      write(_chunk, _encoding, done) {
        done(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
      },
    });
    const { result } = await decrypt({ command: node(AGE_HANGS, pidFile), stdout: broken });
    expect(result).toEqual({ ok: false, reason: 'output_failed' });
    expect(isAlive(Number(await readFile(pidFile, 'utf8')))).toBe(false);
    expectNothingSecretLogged();
  });

  it('stops age on abort and reports the abort', async () => {
    await placeBackup();
    const pidFile = join(dir, 'age.pid');
    const controller = new AbortController();
    const out = collector(() => controller.abort());
    const { result } = await decrypt({
      command: node(AGE_HANGS, pidFile),
      stdout: out.stream,
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(isAlive(Number(await readFile(pidFile, 'utf8')))).toBe(false);
    expect(parsedLines()).toEqual([
      { time: '2026-11-18T10:00:00.000Z', event: 'decrypt_failed', reason: 'aborted', name: NAME },
    ]);
  });

  it('reports an unreadable stdin as its own reason without starting age', async () => {
    await placeBackup();
    const unreadable = new Readable({
      read() {
        this.destroy(new Error('read EIO'));
      },
    });
    const { result, stdout } = await decrypt({ stdin: unreadable, command: node(AGE_FAILS) });
    expect(result).toEqual({ ok: false, reason: 'key_unreadable' });
    expect(stdout.length).toBe(0);
    expect(parsedLines()).toEqual([
      {
        time: '2026-11-18T10:00:00.000Z',
        event: 'decrypt_failed',
        reason: 'key_unreadable',
        name: NAME,
      },
    ]);
  });

  it('stops waiting for a key that never comes on abort', async () => {
    await placeBackup();
    const controller = new AbortController();
    const silent = new Readable({
      read() {
        // Liefert nie etwas und endet nie, wie ein offenes Terminal ohne Eingabe.
        controller.abort();
      },
    });
    const { result, stdout } = await decrypt({
      stdin: silent,
      command: node(AGE_FAILS),
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(stdout.length).toBe(0);
  });

  it('does not start age when already aborted', async () => {
    await placeBackup();
    const pidFile = join(dir, 'age.pid');
    const controller = new AbortController();
    controller.abort();
    const { result } = await decrypt({
      command: node(AGE_HANGS, pidFile),
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(existsSync(pidFile)).toBe(false);
  });
});

// Ersatz-Kindprozess im Speicher, der nur auf die genannten Signale endet; so lässt sich ein age
// nachstellen, das SIGTERM übergeht — auch unter Windows, wo ein echtes Kind das nicht kann.
class SignalChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  readonly signals: NodeJS.Signals[] = [];

  private readonly endsOn: readonly NodeJS.Signals[];

  constructor(endsOn: readonly NodeJS.Signals[]) {
    super();
    this.endsOn = endsOn;
    this.stdin.resume();
  }

  kill(signal: NodeJS.Signals): boolean {
    this.signals.push(signal);
    this.emit('signalled', signal);
    if (this.endsOn.includes(signal)) setImmediate(() => this.end(signal));
    return true;
  }

  private end(signal: NodeJS.Signals): void {
    if (this.signalCode !== null) return;
    this.signalCode = signal;
    this.emit('exit', null, signal);
    this.stdout.end();
    this.stderr.end();
    this.stderr.resume();
    setImmediate(() => this.emit('close', null, signal));
  }
}

type ManualTimer = { ms: number; run: () => void; cancelled: boolean };

// Zeitgeber, die nur der Test auslöst: keine echte Wartezeit.
function manualTimers(): {
  setTimer: (ms: number, run: () => void) => () => void;
  pending: ManualTimer[];
} {
  const pending: ManualTimer[] = [];
  return {
    pending,
    setTimer: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      pending.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  };
}

describe('runDecrypt — ending age', () => {
  // Startet das Öffnen, bricht nach der ersten Ausgabe ab und kehrt zurück, sobald age SIGTERM bekam.
  async function abortAfterOutput(
    child: SignalChild,
    timers: ReturnType<typeof manualTimers>,
  ): Promise<{ finished: Promise<DecryptResult> }> {
    await placeBackup();
    const controller = new AbortController();
    const out = collector(() => controller.abort());
    const terminated = once(child, 'signalled');
    const finished = runDecrypt({
      name: NAME,
      dir,
      stdin: input(`${KEY}\n`),
      stdout: out.stream,
      stdoutIsTerminal: false,
      log: log(),
      spawn: () => child,
      setTimer: timers.setTimer,
      signal: controller.signal,
    });
    child.stdout.write(Buffer.from('partial-output'));
    await terminated;
    return { finished };
  }

  it('kills age hard when it ignores SIGTERM for five seconds', async () => {
    const child = new SignalChild(['SIGKILL']);
    const timers = manualTimers();
    const { finished } = await abortAfterOutput(child, timers);
    expect(child.signals).toEqual(['SIGTERM']);
    expect(timers.pending.map((timer) => timer.ms)).toEqual([5000]);
    timers.pending[0]?.run();
    expect(await finished).toEqual({ ok: false, reason: 'aborted' });
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
  });

  it('does not kill hard when age ends on SIGTERM', async () => {
    const child = new SignalChild(['SIGTERM']);
    const timers = manualTimers();
    const { finished } = await abortAfterOutput(child, timers);
    expect(await finished).toEqual({ ok: false, reason: 'aborted' });
    expect(child.signals).toEqual(['SIGTERM']);
    expect(timers.pending.length).toBeGreaterThan(0);
    expect(timers.pending.every((timer) => timer.cancelled)).toBe(true);
  });
});
