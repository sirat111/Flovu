import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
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
    for (const name of ['dump', 'encrypt', 'restore']) {
      const pid = Number(await readFile(pidFile(name), 'utf8'));
      await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: 5_000, interval: 20 });
    }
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
