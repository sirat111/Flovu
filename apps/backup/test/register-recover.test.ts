import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { S3Location } from '../src/config.ts';
import { jsonLog } from '../src/log.ts';
import type { Command } from '../src/pipeline.ts';
import { runRegisterDecrypt } from '../src/register/decrypt.ts';
import {
  entryLine,
  REGISTER_FOLDER,
  registerObjectName,
  type RegisterEntry,
} from '../src/register/entry.ts';
import { REGISTER_LOCAL_FOLDER, runRegisterFetch } from '../src/register/fetch.ts';
import { s3Reader } from '../src/storage/s3.ts';
import { fakeClient, s3Error } from './helpers/s3-fakes.ts';

// Löschregister im Ernstfall (ADR 0066 Abschnitt 7): Nach dem Rückspielen holt der Sicherungs-Container alle
// Register-Objekte vom zweiten Ort (`register-fetch`, Lese-Zugang nur über stdin) und öffnet sie (`register-decrypt`,
// Öffnungsschlüssel nur über stdin). Heraus kommt die personenfreie Liste, eine Zeile je Eintrag, für den
// Betreiber-Befehl `register:apply`. Holen prüft Prüfsumme und Länge wie bei den Sicherungen; Öffnen prüft jede Zeile
// und dass sie zu ihrem Objektnamen passt — sonst gibt es keine Liste, auch keine halbe.

const LOCATION: S3Location = {
  endpoint: 'https://s3.example.invalid',
  region: 'eu-test-1',
  bucket: 'fluvo-test-bucket',
  prefix: 'test-server/',
  forcePathStyle: true,
};
const CREDENTIALS = 'FAKEREADKEY4718\nLese-Geheim-4719\n';
const KEY = `AGE-SECRET-KEY-1${'FAKETESTKEY'.padEnd(58, 'Q')}`;
const TENANT = '7e57e57e-0000-4000-8000-0000000000a1';

function entry(seq: number): RegisterEntry {
  return {
    seq: String(seq),
    tenant_id: TENANT,
    target_kind: 'customer',
    target_id: `7e57e57e-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    occurred_at: '2026-11-20T10:00:00.000Z',
  };
}

// „Verschlüsselt“ heißt hier: jedes Byte gekippt. Die Attrappe von age kippt zurück, wenn genau der Schlüssel kam.
const flip = (data: Buffer): Buffer => Buffer.from(data.map((byte) => byte ^ 0x5a));
const sealed = (e: RegisterEntry): Buffer => flip(Buffer.from(`${entryLine(e)}\n`));
const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('base64');

function childEnv(): Record<string, string> {
  const root = process.env.SystemRoot;
  return root === undefined ? {} : { SystemRoot: root };
}
const AGE_FAKE = `
const fs = require('node:fs');
const file = process.argv[process.argv.length - 1];
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  if (Buffer.concat(chunks).toString('utf8') !== ${JSON.stringify(`${KEY}\n`)}) { process.exitCode = 1; return; }
  const data = fs.readFileSync(file);
  for (let i = 0; i < data.length; i++) data[i] ^= 0x5a;
  process.stdout.write(data);
});`;
const ageFake: Command = { command: process.execPath, args: ['-e', AGE_FAKE], env: childEnv() };

let dir: string;
let logs: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fluvo-register-recover-'));
  logs = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const log = () =>
  jsonLog(
    (line) => logs.push(line),
    () => new Date('2026-11-20T12:00:00.000Z'),
  );
const input = (text: string): Readable => Readable.from([Buffer.from(text)]);
function collector(): { stream: Writable; text: () => string } {
  const chunks: Buffer[] = [];
  return {
    stream: new Writable({
      write(chunk: Buffer, _encoding, done) {
        chunks.push(chunk);
        done();
      },
    }),
    text: () => Buffer.concat(chunks).toString('utf8'),
  };
}

// Ein Eimer, in dem neben dem Register auch eine Sicherung und Fremdes liegen. `times`: wann der Speicher ein Objekt
// abgelegt hat, wie er es selbst nennt; `headTimes` weicht davon ab, wenn das Objekt nach der Auflistung ersetzt wurde.
function bucket(
  objects: ReadonlyArray<[string, Buffer]>,
  extra: readonly string[] = [],
  times: ReadonlyMap<string, Date> = new Map(),
  headTimes: ReadonlyMap<string, Date> = times,
) {
  const folder = `${LOCATION.prefix}${REGISTER_FOLDER}`;
  const timeOf = (from: ReadonlyMap<string, Date>, key: string) => {
    const at = from.get(key.slice(folder.length));
    return at === undefined ? {} : { LastModified: at };
  };
  const byKey = new Map(
    objects.map(([name, data]) => [`${LOCATION.prefix}${REGISTER_FOLDER}${name}`, data]),
  );
  const listed = [
    ...byKey.keys(),
    ...extra.map((name) => `${LOCATION.prefix}${REGISTER_FOLDER}${name}`),
  ];
  return fakeClient((sent) => {
    if (sent.name === 'ListObjectsV2Command') {
      expect(sent.input['Prefix']).toBe(`${LOCATION.prefix}${REGISTER_FOLDER}`);
      return {
        Contents: listed.map((Key) => ({ Key, ...timeOf(times, Key) })),
        IsTruncated: false,
      };
    }
    const key = sent.input['Key'];
    const data = typeof key === 'string' ? byKey.get(key) : undefined;
    if (typeof key !== 'string' || data === undefined) throw s3Error('NotFound', 404);
    if (sent.name === 'HeadObjectCommand') {
      return {
        ETag: '"e"',
        ContentLength: data.length,
        ChecksumSHA256: sha256(data),
        ...timeOf(headTimes, key),
      };
    }
    return { Body: Readable.from([data]) };
  });
}

function fetchWith(client: ReturnType<typeof fakeClient>, stdin = CREDENTIALS, before?: Date) {
  const out = collector();
  const credentialsSeen: string[] = [];
  const run = runRegisterFetch({
    ...(before === undefined ? {} : { before }),
    dir,
    stdin: input(stdin),
    stdout: out.stream,
    log: log(),
    openReader: (credentials) => {
      credentialsSeen.push(credentials.accessKeyId);
      return s3Reader(
        { ...LOCATION, prefix: `${LOCATION.prefix}${REGISTER_FOLDER}` },
        client.client,
      );
    },
  });
  return { run, out, credentialsSeen };
}

describe('runRegisterFetch', () => {
  it('fetches every register object into its own folder and reports the count', async () => {
    const objects: [string, Buffer][] = [1, 2, 3].map((seq) => [
      registerObjectName(entry(seq)),
      sealed(entry(seq)),
    ]);
    const { run, out, credentialsSeen } = fetchWith(bucket(objects, ['fremd.txt']));
    expect(await run).toEqual({ ok: true, listed: 3, fetched: 3 });
    expect(credentialsSeen).toEqual(['FAKEREADKEY4718']);
    expect((await readdir(join(dir, REGISTER_LOCAL_FOLDER))).sort()).toEqual(
      objects.map(([name]) => name).sort(),
    );
    expect(out.text()).toBe('3\n');
    expect(logs.join('\n')).not.toContain('Lese-Geheim');
  });

  it('keeps what is already there, so a second run only adds what is new', async () => {
    const objects: [string, Buffer][] = [1, 2].map((seq) => [
      registerObjectName(entry(seq)),
      sealed(entry(seq)),
    ]);
    expect(await fetchWith(bucket(objects.slice(0, 1))).run).toEqual({
      ok: true,
      listed: 1,
      fetched: 1,
    });
    expect(await fetchWith(bucket(objects)).run).toEqual({ ok: true, listed: 2, fetched: 1 });
  });

  it('refuses an object far larger than a register entry, before writing it', async () => {
    const name = registerObjectName(entry(1));
    const { run } = fetchWith(bucket([[name, Buffer.alloc(1024 * 1024, 1)]]));
    expect(await run).toEqual({ ok: false, reason: 'size_mismatch' });
    expect(await readdir(join(dir, REGISTER_LOCAL_FOLDER))).toEqual([]);
  });

  it('succeeds with zero when nothing was ever erased', async () => {
    const { run, out } = fetchWith(bucket([]));
    expect(await run).toEqual({ ok: true, listed: 0, fetched: 0 });
    expect(out.text()).toBe('0\n');
  });

  it('fails without credentials and fails when an object does not match its checksum', async () => {
    expect((await fetchWith(bucket([]), '').run).ok).toBe(false);
    const name = registerObjectName(entry(1));
    const tampered = fakeClient((sent) => {
      if (sent.name === 'ListObjectsV2Command') {
        return {
          Contents: [{ Key: `${LOCATION.prefix}${REGISTER_FOLDER}${name}` }],
          IsTruncated: false,
        };
      }
      if (sent.name === 'HeadObjectCommand') {
        return { ETag: '"e"', ContentLength: 3, ChecksumSHA256: sha256(Buffer.from('xyz')) };
      }
      return { Body: Readable.from([Buffer.from('abc')]) };
    });
    const { run } = fetchWith(tampered);
    expect(await run).toEqual({ ok: false, reason: 'checksum_mismatch' });
  });
});

// Nach einem Einbruch zählt nur, was der Speicher vor dem Zeitpunkt abgelegt hat. Alles andere — Zeit im Eintrag,
// Nummer im Namen, Sperr-Datum — setzt der Server, der dann nicht mehr vertrauenswürdig ist.
describe('runRegisterFetch with a cutoff', () => {
  const CUTOFF = new Date('2026-11-20T10:00:00.000Z');
  const at = (time: string): Date => new Date(`2026-11-20T${time}.000Z`);
  const object = (seq: number): [string, Buffer] => [
    registerObjectName(entry(seq)),
    sealed(entry(seq)),
  ];
  const stored = (pairs: ReadonlyArray<[number, string]>): Map<string, Date> =>
    new Map(pairs.map(([seq, time]) => [registerObjectName(entry(seq)), at(time)]));
  const inFolder = async (): Promise<string[]> =>
    (await readdir(join(dir, REGISTER_LOCAL_FOLDER))).sort();
  const logged = (): Record<string, unknown> => JSON.parse(logs.at(-1) ?? '{}');

  it('takes only what the storage kept before the cutoff, and says what it left out', async () => {
    const times = stored([
      [1, '08:00:00'],
      [2, '09:59:59'],
      [3, '10:00:00'],
      [4, '11:00:00'],
    ]);
    const { run, out } = fetchWith(
      bucket([1, 2, 3, 4].map(object), [], times),
      CREDENTIALS,
      CUTOFF,
    );
    expect(await run).toEqual({ ok: true, listed: 4, fetched: 2, excluded: 2 });
    expect(await inFolder()).toEqual([1, 2].map((seq) => registerObjectName(entry(seq))));
    expect(out.text()).toBe('2\n');
    expect(logged()).toMatchObject({
      event: 'register_fetch_succeeded',
      before: '2026-11-20T10:00:00.000Z',
      listed: 4,
      excluded: 2,
      excluded_out_of_order: 0,
      total: 2,
    });
  });

  it('never goes by the time inside the entry or by its number', async () => {
    // Beide Einträge nennen dieselbe Zeit vor der Grenze (entry); der mit der kleineren Nummer kam danach an.
    const times = stored([
      [1, '11:00:00'],
      [2, '09:00:00'],
    ]);
    const { run } = fetchWith(bucket([1, 2].map(object), [], times), CREDENTIALS, CUTOFF);
    expect(await run).toEqual({ ok: true, listed: 2, fetched: 1, excluded: 1 });
    expect(await inFolder()).toEqual([registerObjectName(entry(2))]);
    // Kleinere Nummer, später abgelegt: Vielleicht fehlt jetzt eine echte ältere Löschung; das wird eigens gezählt.
    expect(logged()).toMatchObject({ excluded: 1, excluded_out_of_order: 1 });
  });

  it('leaves nothing behind from an earlier run without a cutoff', async () => {
    const times = stored([
      [1, '08:00:00'],
      [2, '11:00:00'],
    ]);
    const objects = [1, 2].map(object);
    expect(await fetchWith(bucket(objects, [], times)).run).toEqual({
      ok: true,
      listed: 2,
      fetched: 2,
    });
    const { run, out } = fetchWith(bucket(objects, [], times), CREDENTIALS, CUTOFF);
    expect(await run).toEqual({ ok: true, listed: 2, fetched: 0, excluded: 1 });
    expect(await inFolder()).toEqual([registerObjectName(entry(1))]);
    expect(out.text()).toBe('1\n');
    expect(logged()).toMatchObject({ removed: 1 });
  });

  it('drops an entry that lies in the folder but not in the storage', async () => {
    await placeObjects([object(7)]);
    const { run } = fetchWith(
      bucket([object(1)], [], stored([[1, '08:00:00']])),
      CREDENTIALS,
      CUTOFF,
    );
    expect(await run).toEqual({ ok: true, listed: 1, fetched: 1, excluded: 0 });
    expect(await inFolder()).toEqual([registerObjectName(entry(1))]);
  });

  it('stops when the storage names no time for an entry, before fetching anything', async () => {
    const client = bucket([1, 2].map(object), [], stored([[1, '08:00:00']]));
    const { run, out } = fetchWith(client, CREDENTIALS, CUTOFF);
    expect(await run).toEqual({ ok: false, reason: 'stored_at_missing' });
    expect(out.text()).toBe('');
    expect(client.sent.map((command) => command.name)).toEqual(['ListObjectsV2Command']);
  });

  it('does not ask for the time of anything that is no register entry', async () => {
    const { run } = fetchWith(
      bucket([object(1)], ['fremd.txt'], stored([[1, '08:00:00']])),
      CREDENTIALS,
      CUTOFF,
    );
    expect(await run).toEqual({ ok: true, listed: 1, fetched: 1, excluded: 0 });
  });

  it('stops when an entry was replaced between listing and fetching', async () => {
    const listed = stored([[1, '08:00:00']]);
    for (const head of [stored([[1, '11:30:00']]), new Map<string, Date>()]) {
      const { run, out } = fetchWith(bucket([object(1)], [], listed, head), CREDENTIALS, CUTOFF);
      expect((await run).ok).toBe(false);
      expect(out.text()).toBe('');
      expect(await inFolder()).toEqual([]);
    }
  });

  it('without a cutoff takes everything, also when the storage names no time', async () => {
    expect(await fetchWith(bucket([1, 2].map(object))).run).toEqual({
      ok: true,
      listed: 2,
      fetched: 2,
    });
  });
});

async function placeObjects(objects: ReadonlyArray<[string, Buffer]>): Promise<void> {
  await mkdir(join(dir, REGISTER_LOCAL_FOLDER), { recursive: true });
  for (const [name, data] of objects) await writeFile(join(dir, REGISTER_LOCAL_FOLDER, name), data);
}

function decryptWith(stdin = `${KEY}\n`) {
  const out = collector();
  const run = runRegisterDecrypt({
    dir,
    stdin: input(stdin),
    stdout: out.stream,
    log: log(),
    command: ageFake,
  });
  return { run, out };
}

describe('runRegisterDecrypt', () => {
  it('writes one line per entry in number order and nothing else', async () => {
    await placeObjects(
      [3, 1, 2].map((seq) => [registerObjectName(entry(seq)), sealed(entry(seq))]),
    );
    const { run, out } = decryptWith();
    expect(await run).toEqual({ ok: true, entries: 3 });
    expect(out.text()).toBe([1, 2, 3].map((seq) => `${entryLine(entry(seq))}\n`).join(''));
    expect(logs.join('\n')).not.toContain('AGE-SECRET-KEY');
  });

  it('gives no list at all when one object cannot be opened', async () => {
    await placeObjects([
      [registerObjectName(entry(1)), sealed(entry(1))],
      [registerObjectName(entry(2)), Buffer.from('not sealed')],
    ]);
    const { run, out } = decryptWith();
    expect((await run).ok).toBe(false);
    expect(out.text()).toBe('');
  });

  it('gives no list when an object holds another entry than its name says', async () => {
    await placeObjects([[registerObjectName(entry(1)), sealed(entry(2))]]);
    const { run, out } = decryptWith();
    expect(await run).toEqual({ ok: false, reason: 'entry_mismatch' });
    expect(out.text()).toBe('');
  });

  it('fails with the wrong key, without a key and without the folder', async () => {
    await placeObjects([[registerObjectName(entry(1)), sealed(entry(1))]]);
    // Formal gültig, aber nicht der Schlüssel, zu dem die Objekte gehören: age scheitert.
    const otherKey = `AGE-SECRET-KEY-1${'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L'.repeat(2).slice(0, 58)}`;
    expect(await decryptWith(`${otherKey}\n`).run).toEqual({ ok: false, reason: 'age_failed' });
    expect(await decryptWith('').run).toEqual({ ok: false, reason: 'key_missing' });
    await rm(join(dir, REGISTER_LOCAL_FOLDER), { recursive: true });
    expect(await decryptWith().run).toEqual({ ok: false, reason: 'not_found' });
  });

  it('ignores files in the folder that are not register objects', async () => {
    await placeObjects([
      [registerObjectName(entry(1)), sealed(entry(1))],
      [`${registerObjectName(entry(2))}.partial`, Buffer.from('rest')],
    ]);
    const { run } = decryptWith();
    expect(await run).toEqual({ ok: true, entries: 1 });
    expect(await readFile(join(dir, REGISTER_LOCAL_FOLDER, registerObjectName(entry(1))))).toEqual(
      sealed(entry(1)),
    );
  });
});
