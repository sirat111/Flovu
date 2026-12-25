import type { SpawnOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ageCommand,
  pgDumpCommand,
  pgRestoreCommand,
  runPipeline,
  summarizeToolError,
  type Command,
  type PipelineCommands,
  type PipelineResult,
  type Spawn,
} from '../src/pipeline.ts';

// Die Pipeline mit echten Kindprozessen, aber ohne Postgres und ohne age: Ersatz-Programme sind Node
// selbst mit kurzen Skripten. Das „Verschlüsseln“ kippt jedes Byte (XOR), so lässt sich zeigen, dass
// die Datei genau den Ausgang des Verschlüsselns enthält und nie den Klartext.

const MARKER = 'FLUVO-PLAINTEXT-MARKER-';
const CHUNK = 64 * 1024;
const CHUNKS = 16;
const TOTAL = CHUNK * CHUNKS;
const ERROR_LINE =
  'pg_restore: error: could not execute query: ERROR:  value "Geheim Musterfrau" is not valid\n';

const PLAIN = Buffer.concat(Array.from({ length: CHUNKS }, () => Buffer.alloc(CHUNK, MARKER)));
const xor = (data: Buffer): Buffer => Buffer.from(data.map((byte) => byte ^ 0x5a));
const ENCRYPTED = xor(PLAIN);
const sha256 = (data: Buffer, encoding: 'hex' | 'base64'): string =>
  createHash('sha256').update(data).digest(encoding);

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

// Schreibt die eigene Prozessnummer in die als erstes Argument genannte Datei (falls angegeben).
const WRITE_PID = `if (process.argv[1]) require('node:fs').writeFileSync(process.argv[1], String(process.pid));`;

const DUMP_OK = `
const chunk = Buffer.alloc(${CHUNK}, ${JSON.stringify(MARKER)});
let left = ${CHUNKS};
const next = () => {
  while (left > 0) {
    left -= 1;
    if (!process.stdout.write(chunk)) { process.stdout.once('drain', next); return; }
  }
};
next();`;

const DUMP_FAILS = `
const chunk = Buffer.alloc(${CHUNK}, ${JSON.stringify(MARKER)});
process.stdout.write(chunk);
process.stdout.write(chunk, () => {
  process.stderr.write(${JSON.stringify(ERROR_LINE)});
  process.exitCode = 3;
});`;

const DUMP_HANGS = `${WRITE_PID}
process.stdout.write(Buffer.alloc(${CHUNK}, ${JSON.stringify(MARKER)}));
setInterval(() => {}, 60000);`;

const ENCRYPT_XOR = `${WRITE_PID}
const { Transform } = require('node:stream');
process.stdin.pipe(new Transform({
  transform(chunk, _encoding, done) {
    const out = Buffer.from(chunk);
    for (let i = 0; i < out.length; i++) out[i] ^= 0x5a;
    done(null, out);
  },
})).pipe(process.stdout);`;

const ENCRYPT_FAILS = `
process.stdin.resume();
process.stdin.on('end', () => {
  process.stderr.write(${JSON.stringify(ERROR_LINE)});
  process.exitCode = 3;
});`;

// Endet nur mit 0, wenn genau der Klartext (Prüfsumme als Argument) ankam.
const RESTORE_CHECKS = `
const hash = require('node:crypto').createHash('sha256');
process.stdin.on('data', (data) => hash.update(data));
process.stdin.on('end', () => { process.exitCode = hash.digest('hex') === process.argv[1] ? 0 : 9; });`;

const RESTORE_CONSUMES = `${WRITE_PID}
process.stdin.resume();`;

const RESTORE_FAILS_LATE = `
process.stdin.resume();
process.stdin.on('end', () => {
  process.stderr.write(${JSON.stringify(ERROR_LINE)});
  process.exitCode = 3;
});`;

const RESTORE_FAILS_EARLY = `process.stderr.write(${JSON.stringify(ERROR_LINE)}, () => process.exit(3));`;

const happy = (): PipelineCommands => ({
  dump: node(DUMP_OK),
  encrypt: node(ENCRYPT_XOR),
  restore: node(RESTORE_CHECKS, sha256(PLAIN, 'hex')),
});

function failure(result: PipelineResult): Extract<PipelineResult, { ok: false }> {
  if (result.ok) throw new Error('expected the pipeline to fail');
  return result;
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

let dir: string;
let partialPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fluvo-backup-pipeline-'));
  partialPath = join(dir, 'fluvo-fluvo_pilot-20261116T010000Z.dump.age.partial');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('runPipeline — success', () => {
  it('writes exactly the encrypted stream and reports its size and checksum, while the probe gets the plaintext', async () => {
    const result = await runPipeline({ commands: happy(), partialPath });
    expect(result).toEqual({ ok: true, bytes: TOTAL, sha256Base64: sha256(ENCRYPTED, 'base64') });
    const written = await readFile(partialPath);
    expect(written.equals(ENCRYPTED)).toBe(true);
  });

  it('never puts the plaintext on disk', async () => {
    await runPipeline({ commands: happy(), partialPath });
    const written = await readFile(partialPath);
    expect(written.includes(Buffer.from(MARKER))).toBe(false);
    expect(await readdir(dir)).toEqual([basename(partialPath)]);
  });

  it.skipIf(process.platform === 'win32')(
    'creates the file readable and writable by the owner only',
    async () => {
      await runPipeline({ commands: happy(), partialPath });
      expect((await stat(partialPath)).mode & 0o777).toBe(0o600);
    },
  );
});

describe('runPipeline — failures', () => {
  it.each<{ step: 'dump' | 'encrypt' | 'restore'; commands: () => PipelineCommands }>([
    {
      step: 'dump',
      commands: () => ({
        dump: node(DUMP_FAILS),
        encrypt: node(ENCRYPT_XOR),
        restore: node(RESTORE_CONSUMES),
      }),
    },
    {
      step: 'encrypt',
      commands: () => ({
        dump: node(DUMP_OK),
        encrypt: node(ENCRYPT_FAILS),
        restore: node(RESTORE_CONSUMES),
      }),
    },
    {
      step: 'restore',
      commands: () => ({
        dump: node(DUMP_OK),
        encrypt: node(ENCRYPT_XOR),
        restore: node(RESTORE_FAILS_LATE),
      }),
    },
  ])(
    'reports a failing $step with its exit code, deletes the partial file and keeps values out of the summary',
    async ({ step, commands }) => {
      const result = failure(await runPipeline({ commands: commands(), partialPath }));
      expect(result.step).toBe(step);
      expect(result.code).toBe(3);
      expect(result.summary).toContain('ERROR');
      expect(result.summary).not.toContain('Musterfrau');
      expect(result.summary).not.toContain('Geheim');
      expect(existsSync(partialPath)).toBe(false);
      expect(await readdir(dir)).toEqual([]);
    },
  );

  it('does not hang when the restore ends early with an error while the dump is still writing', async () => {
    const result = failure(
      await runPipeline({
        commands: {
          dump: node(DUMP_OK),
          encrypt: node(ENCRYPT_XOR),
          restore: node(RESTORE_FAILS_EARLY),
        },
        partialPath,
      }),
    );
    expect(result.step).toBe('restore');
    expect(result.code).toBe(3);
    expect(result.summary).not.toContain('Musterfrau');
    expect(existsSync(partialPath)).toBe(false);
  });

  it('fails as write and leaves an existing file at the partial path untouched', async () => {
    await writeFile(partialPath, 'left-over-content');
    const result = failure(await runPipeline({ commands: happy(), partialPath }));
    expect(result.step).toBe('write');
    expect(await readFile(partialPath, 'utf8')).toBe('left-over-content');
  });
});

// Fester Puffer der Eingangsleitung, wie der volle Puffer einer echten Leitung. Ohne ihn hinge der
// Rückstau am Standardpuffer von Node, und der wechselt zwischen Versionen (16 KiB oder 64 KiB).
const INPUT_BUFFER = 16 * 1024;

// Eingangsleitung wie ein Socket von Node: Nach `destroy` kommt `close` erst nach einem Umlauf der
// Ereignisschleife. In diesem Fenster hängt `pipe` noch dran, Schreiben geht still ins Leere, und ein
// `end()` setzt `writableEnded` — die Leitung wird aber nie `finished`.
class SocketLikeInput extends PassThrough {
  constructor() {
    super({ emitClose: false, highWaterMark: INPUT_BUFFER });
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    super._destroy(error, (result) => {
      callback(result);
      setImmediate(() => this.emit('close'));
    });
  }
}

// Ersatz-Kindprozesse im Speicher: Der Test bestimmt, in welcher Reihenfolge die Prozesse ihr Ende
// melden, ohne Wartezeiten. Wie Node schließt das Ende die Eingangsleitung, meldet dann `exit` und
// erst `close`, wenn auch Ausgabe und Fehlerausgabe zu sind.
class FakeChild extends EventEmitter {
  readonly stdin: SocketLikeInput | null;
  readonly stdout: PassThrough | null;
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;

  constructor(stdio: SpawnOptions['stdio']) {
    super();
    const piped = (i: number): boolean => Array.isArray(stdio) && stdio[i] === 'pipe';
    this.stdin = piped(0) ? new SocketLikeInput() : null;
    this.stdout = piped(1) ? new PassThrough() : null;
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    if (this.exitCode !== null || this.signalCode !== null) return false;
    setImmediate(() => this.end(null, typeof signal === 'string' ? signal : 'SIGKILL'));
    return true;
  }

  // Ausgabe nur, solange die Ausgabeleitung offen ist; ein abgebrochener Prozess schreibt nichts mehr.
  output(data: Buffer, last: boolean): void {
    if (this.stdout === null || this.stdout.writableEnded) return;
    if (last) this.stdout.end(data);
    else this.stdout.write(data);
  }

  end(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.exitCode !== null || this.signalCode !== null) return;
    this.exitCode = code;
    this.signalCode = signal;
    this.stdin?.destroy();
    this.emit('exit', code, signal);
    const outputs = [this.stdout, this.stderr].filter((s): s is PassThrough => s !== null);
    for (const output of outputs) {
      if (!output.writableEnded) output.end();
      // Liest niemand mehr (abgekoppelt), läuft der Rest ins Leere, damit die Leitung zugeht.
      if (output.readableFlowing !== true) output.resume();
    }
    void Promise.all(outputs.map(closed)).then(() => this.emit('close', code, signal));
  }
}

const closed = (stream: Readable): Promise<void> =>
  stream.closed ? Promise.resolve() : once(stream, 'close').then(() => undefined);
const ended = (child: FakeChild): Promise<void> =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : once(child, 'exit').then(() => undefined);
async function readAll(stream: Readable | null): Promise<Buffer> {
  const chunks: Buffer[] = [];
  if (stream === null) return Buffer.alloc(0);
  try {
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  } catch (error) {
    // Schließt die Pipeline die Leitung beim Abbruch, endet ein echter Prozess einfach; das Ende meldet
    // dann `kill`, nicht der Ablauf des Ersatzes.
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 'ERR_STREAM_PREMATURE_CLOSE'
    )) {
      throw error;
    }
  }
  return Buffer.concat(chunks);
}

// Liest wie pg_restore nur, was er braucht, und hört ohne Fehler auf (die Leitung bleibt heil).
async function readUpTo(self: FakeChild, limit: number): Promise<void> {
  let received = 0;
  for await (const chunk of self.stdin?.iterator({ destroyOnReturn: false }) ?? []) {
    received += Buffer.byteLength(chunk);
    if (received >= limit) return;
  }
}

type FakeChildren = Record<'dump' | 'encrypt' | 'restore', FakeChild>;
type Behaviour = (self: FakeChild, all: FakeChildren) => Promise<void>;
const FAKE_COMMANDS: PipelineCommands = {
  dump: { command: 'dump', args: [], env: {} },
  encrypt: { command: 'encrypt', args: [], env: {} },
  restore: { command: 'restore', args: [], env: {} },
};

// Startet die Abläufe der Ersatz-Prozesse erst, wenn die Pipeline alle drei verbunden hat.
function fakeSpawn(behaviour: Record<keyof FakeChildren, Behaviour>): {
  spawn: Spawn;
  done: Promise<void>;
} {
  const started: Partial<FakeChildren> = {};
  let settle: { resolve: () => void; reject: (error: unknown) => void } | undefined;
  const done = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
  const spawn: Spawn = (command, _args, options) => {
    const child = new FakeChild(options.stdio);
    if (command === 'dump' || command === 'encrypt' || command === 'restore') {
      started[command] = child;
    }
    const { dump, encrypt, restore } = started;
    if (dump && encrypt && restore) {
      const all = { dump, encrypt, restore };
      setImmediate(() => {
        // Ein Fehler im Ersatz selbst lässt `done` scheitern, statt unterzugehen.
        Promise.all(
          (['dump', 'encrypt', 'restore'] as const).map((step) => behaviour[step](all[step], all)),
        ).then(
          () => settle?.resolve(),
          (error: unknown) => settle?.reject(error),
        );
      });
    }
    return child;
  };
  return { spawn, done };
}

// Pipeline und Abläufe der Ersatz-Prozesse zusammen abwarten: Scheitert eine Vorbedingung in einem
// Ablauf, endet der Test sofort mit dieser Meldung statt an der Zeitgrenze.
async function runFake(spawn: Spawn, done: Promise<void>): Promise<PipelineResult> {
  const [result] = await Promise.all([
    runPipeline({ commands: FAKE_COMMANDS, partialPath, spawn }),
    done,
  ]);
  return result;
}

const FAKE_DUMP = Buffer.from('fake-dump-bytes-'.repeat(8));

const encryptsToEnd: Behaviour = async (self) => {
  self.output(xor(await readAll(self.stdin)), true);
  self.end(0);
};
const consumesToEnd: Behaviour = async (self) => {
  await readAll(self.stdin);
  self.end(0);
};

describe('runPipeline — order of process ends', () => {
  it('succeeds when encrypt and probe report their end before the dump does', async () => {
    const { spawn, done } = fakeSpawn({
      dump: async (self, all) => {
        self.output(FAKE_DUMP, true);
        await Promise.all([ended(all.encrypt), ended(all.restore)]);
        self.end(0);
      },
      encrypt: encryptsToEnd,
      restore: consumesToEnd,
    });
    const result = await runFake(spawn, done);
    expect(result).toEqual({
      ok: true,
      bytes: FAKE_DUMP.length,
      sha256Base64: sha256(xor(FAKE_DUMP), 'base64'),
    });
    expect((await readFile(partialPath)).equals(xor(FAKE_DUMP))).toBe(true);
  });

  it('reports the dump when it fails after encrypt and probe have ended', async () => {
    const { spawn, done } = fakeSpawn({
      dump: async (self, all) => {
        self.output(FAKE_DUMP, true);
        await Promise.all([ended(all.encrypt), ended(all.restore)]);
        self.stderr.write(ERROR_LINE);
        self.end(3);
      },
      encrypt: encryptsToEnd,
      restore: consumesToEnd,
    });
    const result = failure(await runFake(spawn, done));
    expect(result.step).toBe('dump');
    expect(result.code).toBe(3);
    expect(existsSync(partialPath)).toBe(false);
  });

  it('fails as encrypt when it ends with 0 and the rest of the stream arrives before its pipe closed', async () => {
    const { spawn, done } = fakeSpawn({
      dump: async (self, all) => {
        // Rest und Ende kommen im selben Umlauf wie das Ende von age, also vor dem `close` seiner Leitung.
        await ended(all.encrypt);
        self.output(FAKE_DUMP, true);
        await ended(all.restore);
        self.end(0);
      },
      encrypt: async (self) => {
        self.output(Buffer.alloc(0), true);
        self.end(0);
      },
      restore: consumesToEnd,
    });
    const result = failure(await runFake(spawn, done));
    expect(result.step).toBe('encrypt');
    expect(result.code).toBe(0);
    expect(existsSync(partialPath)).toBe(false);
  });

  it('succeeds when the probe ends with 0 after the last byte while the end of the dump is held back by encrypt', async () => {
    // Größer als der Puffer der Eingangsleitung: Der Rückstau von age hält das Ende des Abzugs auf.
    const big = Buffer.alloc(INPUT_BUFFER * 3, 'fake-dump-bytes-');
    const { spawn, done } = fakeSpawn({
      dump: async (self, all) => {
        self.output(big, true);
        await Promise.all([ended(all.encrypt), ended(all.restore)]);
        self.end(0);
      },
      encrypt: async (self, all) => {
        await ended(all.restore);
        await encryptsToEnd(self, all);
      },
      // pg_restore liest das Ende nicht: Das Archiv endet mit dem letzten Datenblock.
      restore: async (self, all) => {
        await readUpTo(self, big.length);
        // Vorbedingung: Das Ende des Abzugs hängt wirklich noch am Rückstau von age.
        expect(all.dump.stdout?.readableEnded).toBe(false);
        self.end(0);
      },
    });
    const result = await runFake(spawn, done);
    expect(result).toEqual({
      ok: true,
      bytes: big.length,
      sha256Base64: sha256(xor(big), 'base64'),
    });
  });

  it.each(['encrypt', 'restore'] as const)(
    'fails as %s when it stopped reading, even if it reports its end after the dump',
    async (broken) => {
      const stopsReading: Behaviour = async (self, all) => {
        self.stdin?.destroy(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
        self.output(Buffer.alloc(0), true);
        await ended(all.dump);
        self.end(0);
      };
      const { spawn, done } = fakeSpawn({
        dump: async (self) => {
          self.output(FAKE_DUMP, false);
          await new Promise((resolve) => setImmediate(resolve));
          self.output(FAKE_DUMP, true);
          self.end(0);
        },
        encrypt: broken === 'encrypt' ? stopsReading : encryptsToEnd,
        restore: broken === 'restore' ? stopsReading : consumesToEnd,
      });
      const result = failure(await runFake(spawn, done));
      expect(result.step).toBe(broken);
      expect(existsSync(partialPath)).toBe(false);
    },
  );

  it('fails as restore when it ends with 0 and more of the dump follows', async () => {
    const { spawn, done } = fakeSpawn({
      dump: async (self, all) => {
        self.output(FAKE_DUMP, false);
        await ended(all.restore);
        self.output(FAKE_DUMP, true);
        await ended(all.encrypt);
        self.end(0);
      },
      encrypt: encryptsToEnd,
      restore: async (self) => {
        await readUpTo(self, FAKE_DUMP.length);
        self.end(0);
      },
    });
    const result = failure(await runFake(spawn, done));
    expect(result.step).toBe('restore');
    expect(result.code).toBe(0);
  });

  it('fails as encrypt when it ends with 0 while bytes of the dump are still queued for it', async () => {
    // Größer als der Puffer der Eingangsleitung: Bytes warten noch in Node, wenn age endet.
    const big = Buffer.alloc(INPUT_BUFFER * 3, 'fake-dump-bytes-');
    const { spawn, done } = fakeSpawn({
      dump: async (self, all) => {
        self.output(big, true);
        await Promise.all([ended(all.encrypt), ended(all.restore)]);
        self.end(0);
      },
      // Erst wenn die Probe alles hat, hat Node jedes Byte auch in die Leitung von age geschrieben.
      encrypt: async (self, all) => {
        await ended(all.restore);
        // Vorbedingung: Bytes warten noch in Node auf age, die Leitung ist nicht `finished`.
        expect(self.stdin?.writableLength).toBeGreaterThan(0);
        self.output(Buffer.alloc(0), true);
        self.end(0);
      },
      restore: async (self) => {
        await readUpTo(self, big.length);
        self.end(0);
      },
    });
    const result = failure(await runFake(spawn, done));
    expect(result.step).toBe('encrypt');
    expect(result.code).toBe(0);
  });

  it('stops at once instead of hanging when both receivers end with 0 while the dump is still writing', async () => {
    const chunk = Buffer.alloc(16 * 1024, 'fake-dump-bytes-');
    const { spawn, done } = fakeSpawn({
      // Schreibt wie pg_dump weiter, solange Platz ist, und wartet sonst auf Platz oder das eigene Ende.
      dump: async (self) => {
        for (let i = 0; i < 64 && self.exitCode === null && self.signalCode === null; i++) {
          if (self.stdout?.write(chunk) === false) {
            await Promise.race([once(self.stdout, 'drain'), ended(self)]);
          }
        }
        self.output(Buffer.alloc(0), true);
        self.end(0);
      },
      encrypt: async (self, all) => {
        await ended(all.restore);
        await readUpTo(self, chunk.length);
        // Vorbedingung: Der Abzug schreibt noch, wenn auch der zweite Empfänger endet.
        expect(all.dump.stdout?.writableEnded).toBe(false);
        self.output(Buffer.alloc(0), true);
        self.end(0);
      },
      restore: async (self) => {
        await readUpTo(self, chunk.length);
        self.end(0);
      },
    });
    const result = failure(await runFake(spawn, done));
    expect(result.step).toBe('encrypt');
    expect(existsSync(partialPath)).toBe(false);
  });
});

describe('runPipeline — abort', () => {
  let pidDir: string;

  beforeEach(async () => {
    pidDir = await mkdtemp(join(tmpdir(), 'fluvo-backup-pids-'));
  });

  afterEach(async () => {
    await rm(pidDir, { recursive: true, force: true });
  });

  it('stops all processes and deletes the partial file when aborted', async () => {
    const pidFile = (name: string): string => join(pidDir, `${name}.pid`);
    const controller = new AbortController();
    const pending = runPipeline({
      commands: {
        dump: node(DUMP_HANGS, pidFile('dump')),
        encrypt: node(ENCRYPT_XOR, pidFile('encrypt')),
        restore: node(RESTORE_CONSUMES, pidFile('restore')),
      },
      partialPath,
      signal: controller.signal,
    });
    // Abbrechen erst, wenn alle drei laufen und schon verschlüsselte Bytes in der Datei stehen.
    await vi.waitFor(
      async () => {
        for (const name of ['dump', 'encrypt', 'restore'])
          expect(existsSync(pidFile(name))).toBe(true);
        expect((await stat(partialPath)).size).toBeGreaterThan(0);
      },
      { timeout: 10_000, interval: 20 },
    );
    controller.abort();
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(existsSync(partialPath)).toBe(false);
    const pids = await Promise.all(
      ['dump', 'encrypt', 'restore'].map(async (name) =>
        Number(await readFile(pidFile(name), 'utf8')),
      ),
    );
    // Eine Wartezeit für alle drei: Zusammen mit der oben bleibt sie unter der Zeitgrenze des Tests.
    await vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), {
      timeout: 5_000,
      interval: 20,
    });
  });
});

describe('command builders', () => {
  const SOURCE = {
    host: 'db.invalid',
    port: 5433,
    database: 'fluvo_pilot',
    user: 'fluvo_backup',
    password: 'Quelle-Geheim-4711',
    tls: { mode: 'off' as const },
  };
  const PROBE = {
    host: 'probe.invalid',
    port: 5434,
    user: 'postgres',
    password: 'Probe-Geheim-4712',
  };
  const RECIPIENT = `age1${'q'.repeat(58)}`;

  const hasPair = (args: readonly string[], flag: string, value: string): boolean =>
    args.some((arg, i) => arg === flag && args[i + 1] === value);
  const keysHolding = (env: Readonly<Record<string, string>>, secret: string): string[] =>
    Object.entries(env)
      .filter(([, value]) => value.includes(secret))
      .map(([key]) => key);

  it('dumps the source in custom format without asking for a password', () => {
    const command = pgDumpCommand(SOURCE);
    expect(command.command).toBe('pg_dump');
    expect(command.args).toContain('-Fc');
    expect(command.args).toContain('--no-password');
    expect(hasPair(command.args, '-h', 'db.invalid')).toBe(true);
    expect(hasPair(command.args, '-p', '5433')).toBe(true);
    expect(hasPair(command.args, '-U', 'fluvo_backup')).toBe(true);
    expect(hasPair(command.args, '-d', 'fluvo_pilot')).toBe(true);
  });

  it('passes the source password only as PGPASSWORD, never as an argument', () => {
    const command = pgDumpCommand(SOURCE);
    expect(command.args.join(' ')).not.toContain(SOURCE.password);
    expect(command.env.PGPASSWORD).toBe(SOURCE.password);
    expect(keysHolding(command.env, SOURCE.password)).toEqual(['PGPASSWORD']);
  });

  it('restores into fluvo_probe in one transaction, stopping at the first error', () => {
    const command = pgRestoreCommand(PROBE);
    expect(command.command).toBe('pg_restore');
    expect(command.args).toContain('--exit-on-error');
    expect(command.args).toContain('--single-transaction');
    expect(command.args).toContain('--no-password');
    expect(hasPair(command.args, '-h', 'probe.invalid')).toBe(true);
    expect(hasPair(command.args, '-p', '5434')).toBe(true);
    expect(hasPair(command.args, '-U', 'postgres')).toBe(true);
    expect(hasPair(command.args, '-d', 'fluvo_probe')).toBe(true);
  });

  it('passes the probe password only as PGPASSWORD, never as an argument', () => {
    const command = pgRestoreCommand(PROBE);
    expect(command.args.join(' ')).not.toContain(PROBE.password);
    expect(command.env.PGPASSWORD).toBe(PROBE.password);
    expect(keysHolding(command.env, PROBE.password)).toEqual(['PGPASSWORD']);
  });

  it('encrypts to the recipient only and never decrypts or uses a secret key', () => {
    const command = ageCommand(RECIPIENT);
    expect(command.command).toBe('age');
    expect(hasPair(command.args, '-r', RECIPIENT)).toBe(true);
    for (const flag of ['-d', '--decrypt', '-i', '--identity', '-p', '--passphrase']) {
      expect(command.args).not.toContain(flag);
    }
  });
});

describe('summarizeToolError', () => {
  it('keeps only the first error line and hides quoted values and detail lines', () => {
    const stderr = [
      'pg_restore: while PROCESSING TOC:',
      'pg_restore: error: could not execute query: ERROR:  duplicate key value violates unique constraint "customers_phone_uq"',
      'DETAIL:  Key (phone)=(+49 30 23125 001) already exists.',
      'CONTEXT:  COPY customers, line 1: "Erika Beispiel\t+49 30 23125 001"',
    ].join('\n');
    const summary = summarizeToolError(stderr);
    expect(summary).toContain('duplicate key value');
    expect(summary).not.toContain('23125');
    expect(summary).not.toContain('Erika');
    expect(summary).not.toContain('customers_phone_uq');
  });

  it('cuts the line at the first quote, so embedded quotes cannot let values through', () => {
    const summary = summarizeToolError(
      'psql: error: ERROR:  invalid input "ab"c Erika" for type uuid\n',
    );
    expect(summary).toContain('invalid input');
    expect(summary).not.toContain('Erika');
    expect(summary).not.toContain('ab');
  });

  it('hides key values outside quotes', () => {
    const summary = summarizeToolError(
      'ERROR:  conflicting key (phone)=(+49 30 23125 002) in line\n',
    );
    expect(summary).toContain('(…)=(…)');
    expect(summary).not.toContain('23125');
  });

  it('keeps at most 300 characters', () => {
    expect(summarizeToolError(`ERROR:  ${'x'.repeat(1000)}\n`).length).toBeLessThanOrEqual(300);
  });

  it('returns nothing when there is no error line', () => {
    expect(summarizeToolError('NOTICE:  irrelevant\n')).toBe('');
  });
});
