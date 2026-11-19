import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { S3Location } from '../src/config.ts';
import { runFetch, type FetchResult } from '../src/fetch.ts';
import { jsonLog } from '../src/log.ts';
import { s3Reader } from '../src/storage/s3.ts';
import type { ReadCredentials } from '../src/storage/storage.ts';
import { fakeClient, networkError, s3Error, type Sent } from './helpers/s3-fakes.ts';

// Holen einer Sicherung vom zweiten Ort im Ernstfall (ADR 0062 D3): Der Lese-Zugang kommt nur über
// stdin, die Datei landet erst unter ihrem Namen, wenn ihre SHA-256 mit der Prüfsumme des Speichers
// übereinstimmt. Der Speicher ist ein Ersatz-S3-Sender hinter dem echten Adapter.

const LOCATION: S3Location = {
  endpoint: 'https://s3.example.invalid',
  region: 'eu-test-1',
  bucket: 'fluvo-test-bucket',
  prefix: 'test-server/',
  forcePathStyle: true,
};

// Kontrollwerte, erkennbar unecht: Keiner davon darf je in einer Meldung oder auf stdout stehen.
const ACCESS_KEY = 'FAKEREADKEY4718';
const READ_KEY = 'Lese-Geheim-4719';
const STORAGE_MARKER = 'SPEICHER-ANTWORT-4720';
const CREDENTIALS = `${ACCESS_KEY}\n${READ_KEY}\n`;

const OLD = 'fluvo-fluvo-20261116T010000Z.dump.age';
const MIDDLE = 'fluvo-fluvo-20261117T010000Z.dump.age';
const NEWEST = 'fluvo-fluvo-20261118T010000Z.dump.age';

const content = (name: string): Buffer => Buffer.alloc(64 * 1024, `encrypted:${name}:`);
const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('base64');

type Stored = { data: Buffer; checksum: string | undefined; length: number | undefined };

function stored(
  name: string,
  overrides: { data?: Buffer; checksum?: string | undefined; length?: number | undefined } = {},
): [string, Stored] {
  const data = overrides.data ?? content(name);
  return [
    name,
    {
      data,
      checksum: 'checksum' in overrides ? overrides.checksum : sha256(data),
      length: 'length' in overrides ? overrides.length : data.length,
    },
  ];
}

// Ein Eimer im Arbeitsspeicher, der wie S3 seitenweise listet, Prüfsummen nennt und Inhalte liefert.
function fakeBucket(
  objects: ReadonlyArray<[string, Stored]>,
  o: {
    pageSize?: number;
    fail?: (sent: Sent) => unknown;
    body?: (data: Buffer) => Readable;
  } = {},
) {
  const byKey = new Map(objects.map(([name, object]) => [`${LOCATION.prefix}${name}`, object]));
  const keys = [...byKey.keys()];
  const pageSize = o.pageSize ?? 1000;
  return fakeClient((sent) => {
    const failure = o.fail?.(sent);
    if (failure !== undefined) throw failure;
    if (sent.name === 'ListObjectsV2Command') {
      const token = sent.input['ContinuationToken'];
      const start = typeof token === 'string' ? Number(token) : 0;
      const end = start + pageSize;
      return {
        Contents: keys.slice(start, end).map((Key) => ({ Key, ETag: `"${STORAGE_MARKER}"` })),
        IsTruncated: end < keys.length,
        ...(end < keys.length ? { NextContinuationToken: String(end) } : {}),
      };
    }
    const key = sent.input['Key'];
    const object = typeof key === 'string' ? byKey.get(key) : undefined;
    if (object === undefined) throw s3Error('NotFound', 404, `${STORAGE_MARKER} no such key`);
    if (sent.name === 'HeadObjectCommand') {
      return {
        ETag: `"etag-${String(key)}"`,
        ...(object.length === undefined ? {} : { ContentLength: object.length }),
        ...(object.checksum === undefined ? {} : { ChecksumSHA256: object.checksum }),
      };
    }
    return { Body: o.body ? o.body(object.data) : Readable.from([object.data]) };
  });
}

let dir: string;
let lines: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fluvo-backup-fetch-'));
  lines = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function input(text: string | Buffer): Readable {
  return Readable.from([typeof text === 'string' ? Buffer.from(text) : text]);
}

// Eingabe, die festhält, ob überhaupt gelesen wurde.
function untouchedInput(): { stream: Readable; touched: () => boolean } {
  let touched = false;
  const stream = new Readable({
    read() {
      touched = true;
      this.push(Buffer.from(CREDENTIALS));
      this.push(null);
    },
  });
  return { stream, touched: () => touched };
}

function collector(): { stream: Writable; text: () => string } {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk);
      done();
    },
  });
  return { stream, text: () => Buffer.concat(chunks).toString('utf8') };
}

type Run = {
  result: FetchResult;
  stdout: string;
  credentials: ReadCredentials[];
  sent: Sent[];
  closed: number;
};

type FetchCase = {
  args: readonly string[];
  bucket?: ReturnType<typeof fakeBucket>;
  stdin?: Readable;
  stdout?: Writable;
  signal?: AbortSignal;
};

async function fetchBackup(o: FetchCase): Promise<Run> {
  const out = collector();
  const credentials: ReadCredentials[] = [];
  const bucket = o.bucket ?? fakeBucket([stored(OLD), stored(NEWEST)]);
  const result = await runFetch({
    args: o.args,
    dir,
    stdin: o.stdin ?? input(CREDENTIALS),
    stdout: o.stdout ?? out.stream,
    log: jsonLog(
      (line) => lines.push(line),
      () => new Date('2026-11-19T10:00:00.000Z'),
    ),
    openReader: (given) => {
      credentials.push(given);
      return s3Reader(LOCATION, bucket.client);
    },
    ...(o.signal === undefined ? {} : { signal: o.signal }),
  });
  return {
    result,
    stdout: out.text(),
    credentials,
    sent: bucket.sent,
    closed: bucket.destroyed(),
  };
}

const events = (): unknown[] => lines.map((line) => JSON.parse(line));
const folder = async (): Promise<string[]> => (await readdir(dir)).sort();

function expectFailure(run: Run, reason: string, name?: string): void {
  expect(run.result).toEqual({ ok: false, reason });
  expect(run.stdout).toBe('');
  expect(events()).toEqual([
    {
      time: '2026-11-19T10:00:00.000Z',
      event: 'fetch_failed',
      reason,
      ...(name === undefined ? {} : { name }),
    },
  ]);
}

describe('runFetch --latest', () => {
  it('fetches the newest backup across several pages, ignoring foreign names', async () => {
    const bucket = fakeBucket(
      [
        stored(MIDDLE),
        stored('fluvo-fluvo-20271116T010000Z.dump.age.partial'),
        stored(NEWEST),
        stored('notes.txt'),
        stored(OLD),
        stored('fluvo-fluvo-20270230T010000Z.dump.age'),
        stored('archive/fluvo-fluvo-20271116T010000Z.dump.age'),
      ],
      { pageSize: 2 },
    );

    const run = await fetchBackup({ args: ['--latest'], bucket });

    expect(run.result).toEqual({ ok: true, name: NEWEST, bytes: content(NEWEST).length });
    expect(await folder()).toEqual([NEWEST]);
    expect(await readFile(join(dir, NEWEST))).toEqual(content(NEWEST));
    // stdout trägt nur den Namen, damit ein Aufruf ihn an decrypt weitergeben kann.
    expect(run.stdout).toBe(`${NEWEST}\n`);
    expect(events()).toEqual([
      {
        time: '2026-11-19T10:00:00.000Z',
        event: 'fetch_succeeded',
        name: NEWEST,
        bytes: content(NEWEST).length,
      },
    ]);
    expect(run.sent.filter((sent) => sent.name === 'ListObjectsV2Command')).toHaveLength(4);
  });

  it('reports none_available when the storage holds no finished backup', async () => {
    const bucket = fakeBucket([stored('notes.txt'), stored(`${NEWEST}.partial`)]);
    const run = await fetchBackup({ args: ['--latest'], bucket });
    expectFailure(run, 'none_available');
    expect(await folder()).toEqual([]);
  });

  it('does not overwrite the newest backup when it is already in the folder', async () => {
    await writeFile(join(dir, NEWEST), 'already here');
    const run = await fetchBackup({ args: ['--latest'] });
    expectFailure(run, 'exists', NEWEST);
    expect(await readFile(join(dir, NEWEST), 'utf8')).toBe('already here');
    expect(run.sent.map((sent) => sent.name)).toEqual(['ListObjectsV2Command']);
  });
});

describe('runFetch <name>', () => {
  it('fetches the named backup even when it is not the newest', async () => {
    const run = await fetchBackup({ args: [OLD] });
    expect(run.result).toEqual({ ok: true, name: OLD, bytes: content(OLD).length });
    expect(await folder()).toEqual([OLD]);
    expect(await readFile(join(dir, OLD))).toEqual(content(OLD));
    expect(run.stdout).toBe(`${OLD}\n`);
    expect(run.sent.map((sent) => sent.name)).toEqual(['HeadObjectCommand', 'GetObjectCommand']);
  });

  it.skipIf(process.platform === 'win32')(
    'leaves the file readable for its owner only',
    async () => {
      await fetchBackup({ args: [OLD] });
      expect((await stat(join(dir, OLD))).mode & 0o777).toBe(0o600);
    },
  );

  it('replaces a leftover unfinished download of the same name', async () => {
    await writeFile(join(dir, `${OLD}.partial`), 'left over from an earlier attempt');
    const run = await fetchBackup({ args: [OLD] });
    expect(run.result.ok).toBe(true);
    expect(await folder()).toEqual([OLD]);
    expect(await readFile(join(dir, OLD))).toEqual(content(OLD));
  });

  it('reports not_found for a name the storage does not have', async () => {
    const run = await fetchBackup({ args: [MIDDLE] });
    expectFailure(run, 'not_found', MIDDLE);
    expect(await folder()).toEqual([]);
  });

  it('does not overwrite an existing file and asks the storage nothing', async () => {
    await writeFile(join(dir, OLD), 'already here');
    const { stream, touched } = untouchedInput();
    const run = await fetchBackup({ args: [OLD], stdin: stream });
    expectFailure(run, 'exists', OLD);
    expect(await readFile(join(dir, OLD), 'utf8')).toBe('already here');
    expect(run.sent).toEqual([]);
    expect(touched()).toBe(false);
  });

  it.each([
    ['no argument', []],
    ['a path', [`../${OLD}`]],
    ['a folder', [`backups/${OLD}`]],
    ['an unfinished file', [`${OLD}.partial`]],
    ['two names', [OLD, NEWEST]],
    ['a name next to --latest', ['--latest', OLD]],
    ['--latest twice', ['--latest', '--latest']],
    ['an unknown option', ['--newest']],
    ['an option with a value', ['--latest=1']],
  ])('refuses %s without reading stdin or asking the storage', async (_case, args) => {
    const { stream, touched } = untouchedInput();
    const run = await fetchBackup({ args, stdin: stream });
    expectFailure(run, 'name_invalid');
    expect(run.credentials).toEqual([]);
    expect(run.sent).toEqual([]);
    expect(touched()).toBe(false);
  });
});

describe('runFetch checksum', () => {
  it('keeps nothing when the content does not match the stored checksum', async () => {
    const bucket = fakeBucket([stored(OLD, { checksum: sha256(Buffer.from('something else')) })]);
    const run = await fetchBackup({ args: [OLD], bucket });
    expectFailure(run, 'checksum_mismatch', OLD);
    expect(await folder()).toEqual([]);
  });

  it('keeps nothing when the content arrives cut short', async () => {
    const bucket = fakeBucket([stored(OLD)], {
      body: (data) => Readable.from([data.subarray(0, data.length - 1)]),
    });
    const run = await fetchBackup({ args: [OLD], bucket });
    expectFailure(run, 'checksum_mismatch', OLD);
    expect(await folder()).toEqual([]);
  });

  it.each([
    ['no checksum', undefined],
    ['a checksum over parts', `${sha256(Buffer.from('x'))}-2`],
    ['an empty checksum', ''],
  ])('stops on %s instead of trusting the download', async (_case, checksum) => {
    const bucket = fakeBucket([stored(OLD, { checksum })]);
    const run = await fetchBackup({ args: [OLD], bucket });
    expectFailure(run, 'checksum_missing', OLD);
    expect(await folder()).toEqual([]);
  });
});

// Zweite, unabhängige Kontrolle: die Länge, die der Speicher nennt, gegen die Datei auf der Platte.
describe('runFetch size', () => {
  it('stops writing as soon as more arrives than the storage names', async () => {
    const chunk = Buffer.alloc(1024, 'x');
    let pulled = 0;
    // Liefert weit mehr als genannt (begrenzt, damit auch ein Lauf ohne Obergrenze endet).
    const oversized = (): Readable =>
      new Readable({
        read() {
          pulled += 1;
          this.push(pulled <= 1024 ? chunk : null);
        },
      });
    const bucket = fakeBucket([stored(OLD, { length: 4096 })], { body: oversized });
    const run = await fetchBackup({ args: [OLD], bucket });
    expectFailure(run, 'size_mismatch', OLD);
    expect(await folder()).toEqual([]);
    // Abgebrochen kurz nach der genannten Länge, nicht erst am Ende des Stroms.
    expect(pulled).toBeLessThan(100);
  });

  it('keeps nothing when the file differs in length from what the storage names', async () => {
    const data = content(OLD);
    const bucket = fakeBucket([stored(OLD, { length: data.length + 1 })]);
    const run = await fetchBackup({ args: [OLD], bucket });
    expectFailure(run, 'size_mismatch', OLD);
    expect(await folder()).toEqual([]);
  });

  it('stops when the storage names no length instead of trusting the download', async () => {
    const bucket = fakeBucket([stored(OLD, { length: undefined })]);
    const run = await fetchBackup({ args: [OLD], bucket });
    expectFailure(run, 'size_missing', OLD);
    expect(await folder()).toEqual([]);
  });
});

describe('runFetch closing the storage client', () => {
  it('closes the client after success and after every failure once it was opened', async () => {
    const success = await fetchBackup({ args: [OLD] });
    expect(success.closed).toBe(1);
    const mismatch = await fetchBackup({
      args: [MIDDLE],
      bucket: fakeBucket([stored(MIDDLE, { checksum: sha256(Buffer.from('else')) })]),
    });
    expect(mismatch.closed).toBe(1);
    const denied = await fetchBackup({
      args: ['--latest'],
      bucket: fakeBucket([], { fail: () => s3Error('AccessDenied', 403) }),
    });
    expect(denied.closed).toBe(1);
  });

  it('opens no client it would have to close when the input is refused', async () => {
    const run = await fetchBackup({ args: ['--latest'], stdin: input('') });
    expect(run.credentials).toEqual([]);
    expect(run.closed).toBe(0);
  });
});

describe('runFetch output', () => {
  it('fails when the name cannot be written to stdout, but keeps the verified file', async () => {
    const broken = new Writable({
      write(_chunk, _encoding, done) {
        done(Object.assign(new Error(`${STORAGE_MARKER} write EPIPE`), { code: 'EPIPE' }));
      },
    });
    const run = await fetchBackup({ args: [OLD], stdout: broken });
    expect(run.result).toEqual({ ok: false, reason: 'output_failed' });
    expect(events()).toEqual([
      {
        time: '2026-11-19T10:00:00.000Z',
        event: 'fetch_failed',
        reason: 'output_failed',
        name: OLD,
      },
    ]);
    expect(await folder()).toEqual([OLD]);
    expect(await readFile(join(dir, OLD))).toEqual(content(OLD));
  });
});

describe('runFetch failures on the way', () => {
  it('removes the unfinished file when the connection breaks off mid-download', async () => {
    const bucket = fakeBucket([stored(OLD)], {
      body: (data) =>
        new Readable({
          read() {
            this.push(data.subarray(0, 1024));
            this.destroy(networkError(`${STORAGE_MARKER} socket hang up`));
          },
        }),
    });
    const run = await fetchBackup({ args: [OLD], bucket });
    expectFailure(run, 'unreachable', OLD);
    expect(await folder()).toEqual([]);
  });

  it('names a download that fell silent and removes the unfinished file', async () => {
    const bucket = fakeBucket([stored(OLD)], {
      body: (data) =>
        new Readable({
          read() {
            this.push(data.subarray(0, 1024));
            this.destroy(
              Object.assign(new Error(`${STORAGE_MARKER} socket timed out`), {
                name: 'TimeoutError',
              }),
            );
          },
        }),
    });
    const run = await fetchBackup({ args: [OLD], bucket });
    expectFailure(run, 'stalled', OLD);
    expect(await folder()).toEqual([]);
  });

  it('removes the unfinished file when the run is aborted mid-download', async () => {
    const controller = new AbortController();
    const bucket = fakeBucket([stored(OLD)], {
      body: (data) => {
        let pushed = false;
        // Liefert ein Stück, bricht dann den Lauf ab und liefert nie den Rest.
        return new Readable({
          read() {
            if (pushed) return;
            pushed = true;
            this.push(data.subarray(0, 1024));
            controller.abort();
          },
        });
      },
    });
    const run = await fetchBackup({ args: [OLD], bucket, signal: controller.signal });
    expectFailure(run, 'aborted', OLD);
    expect(await folder()).toEqual([]);
  });

  it('names a run that hit its time limit', async () => {
    const controller = new AbortController();
    const bucket = fakeBucket([stored(OLD)], {
      body: () =>
        new Readable({
          read() {
            controller.abort(new DOMException('time limit', 'TimeoutError'));
          },
        }),
    });
    const run = await fetchBackup({ args: [OLD], bucket, signal: controller.signal });
    expectFailure(run, 'timed_out', OLD);
    expect(await folder()).toEqual([]);
  });

  it('asks nothing when aborted before it starts', async () => {
    const controller = new AbortController();
    controller.abort();
    const run = await fetchBackup({ args: ['--latest'], signal: controller.signal });
    expectFailure(run, 'aborted');
    expect(run.sent).toEqual([]);
  });

  it('reports write_failed when the folder is gone', async () => {
    await rm(dir, { recursive: true, force: true });
    const run = await fetchBackup({ args: [OLD] });
    expectFailure(run, 'write_failed', OLD);
  });

  it.each([
    ['denied', s3Error('AccessDenied', 403, `${STORAGE_MARKER} access denied`)],
    ['credentials_rejected', s3Error('InvalidAccessKeyId', 403, `${STORAGE_MARKER} bad key`)],
    ['unreachable', networkError(`${STORAGE_MARKER} connect ECONNREFUSED`)],
    ['unknown', s3Error('InternalError', 500, `${STORAGE_MARKER} internal`)],
  ])('reports %s from the listing', async (reason, error) => {
    const run = await fetchBackup({
      args: ['--latest'],
      bucket: fakeBucket([stored(NEWEST)], { fail: () => error }),
    });
    expectFailure(run, reason);
  });

  it.each([
    ['denied', s3Error('AccessDenied', 403, `${STORAGE_MARKER} access denied`)],
    ['unreachable', networkError(`${STORAGE_MARKER} connect ECONNREFUSED`)],
  ])('reports %s when reading the named backup and keeps nothing', async (reason, error) => {
    const run = await fetchBackup({
      args: [OLD],
      bucket: fakeBucket([stored(OLD)], {
        fail: (sent) => (sent.name === 'GetObjectCommand' ? error : undefined),
      }),
    });
    expectFailure(run, reason, OLD);
    expect(await folder()).toEqual([]);
  });
});

describe('runFetch credentials', () => {
  it('reads access key and secret from two lines and hands them over as they are', async () => {
    const run = await fetchBackup({ args: [OLD] });
    expect(run.credentials).toEqual([{ accessKeyId: ACCESS_KEY, secretAccessKey: READ_KEY }]);
  });

  it('tolerates a byte order mark, Windows line endings and blank lines', async () => {
    const bom = String.fromCodePoint(0xfeff);
    const run = await fetchBackup({
      args: [OLD],
      stdin: input(`${bom}${ACCESS_KEY}\r\n${READ_KEY}\r\n\r\n`),
    });
    expect(run.result.ok).toBe(true);
    expect(run.credentials).toEqual([{ accessKeyId: ACCESS_KEY, secretAccessKey: READ_KEY }]);
  });

  it('reports credentials_missing for empty input and asks the storage nothing', async () => {
    for (const text of ['', '\n\r\n  \n']) {
      lines = [];
      const run = await fetchBackup({ args: ['--latest'], stdin: input(text) });
      expectFailure(run, 'credentials_missing');
      expect(run.credentials).toEqual([]);
      expect(run.sent).toEqual([]);
    }
  });

  it.each([
    ['only one line', `${ACCESS_KEY}\n`],
    ['three lines', `${ACCESS_KEY}\n${READ_KEY}\nthird\n`],
    ['a space inside a value', `${ACCESS_KEY}\nLese Geheim\n`],
    ['a control character', `${ACCESS_KEY}\nLese\u0007Geheim\n`],
    ['far too much input', `${ACCESS_KEY}\n${'x'.repeat(64 * 1024)}\n`],
  ])('reports credentials_invalid for %s without naming the input', async (_case, text) => {
    const run = await fetchBackup({ args: ['--latest'], stdin: input(text) });
    expectFailure(run, 'credentials_invalid');
    expect(run.credentials).toEqual([]);
    expect(run.sent).toEqual([]);
  });

  it('reports credentials_unreadable when stdin fails', async () => {
    const stdin = new Readable({
      read() {
        this.destroy(new Error(`${READ_KEY} broken pipe`));
      },
    });
    const run = await fetchBackup({ args: ['--latest'], stdin });
    expectFailure(run, 'credentials_unreadable');
  });

  it('never writes credentials or storage answers to the log or stdout', async () => {
    const scenarios: FetchCase[] = [
      { args: ['--latest'] },
      { args: [OLD] },
      { args: ['--latest'], stdin: input(`${ACCESS_KEY}\n`) },
      { args: ['--latest'], stdin: input(`${ACCESS_KEY}\n${READ_KEY}\n${READ_KEY}\n`) },
      {
        args: ['--latest'],
        bucket: fakeBucket([stored(NEWEST)], {
          fail: () => s3Error('AccessDenied', 403, `${STORAGE_MARKER} ${ACCESS_KEY} ${READ_KEY}`),
        }),
      },
      {
        args: [MIDDLE],
        bucket: fakeBucket([stored(MIDDLE, { checksum: `${STORAGE_MARKER}=` })]),
      },
      {
        args: [MIDDLE],
        bucket: fakeBucket([stored(MIDDLE, { checksum: sha256(Buffer.from(STORAGE_MARKER)) })]),
      },
    ];
    const outputs: string[] = [];
    for (const scenario of scenarios) outputs.push((await fetchBackup(scenario)).stdout);
    const everything = [...lines, ...outputs].join('\n');
    expect(lines.length).toBe(scenarios.length);
    for (const value of [ACCESS_KEY, READ_KEY, STORAGE_MARKER, 'etag-']) {
      expect(everything).not.toContain(value);
    }
  });
});
