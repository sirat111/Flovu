import { createHash } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { S3Location } from '../src/config.ts';
import { runFetch } from '../src/fetch.ts';
import { jsonLog } from '../src/log.ts';
import { s3Reader } from '../src/storage/s3.ts';
import { fakeClient } from './helpers/s3-fakes.ts';

// Obergrenze beim Holen: Liefert der Speicher mehr, als er als Länge nennt, landet nie mehr als diese
// Länge in der Teildatei. Gemessen wird am Schreibweg selbst — die Dateischicht reicht alles durch und
// zählt nur die geschriebenen Bytes je Pfad —, nicht an Puffern oder der Zahl gelesener Stücke.

const written = vi.hoisted(() => new Map<string, number>());

function counting(handle: FileHandle, path: string): FileHandle {
  return new Proxy(handle, {
    get(target, property) {
      if (property === 'write') {
        return async (buffer: Buffer) => {
          const result = await target.write(buffer);
          written.set(path, (written.get(path) ?? 0) + result.bytesWritten);
          return result;
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      const bound: unknown = value.bind(target);
      return bound;
    },
  });
}

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open: typeof actual.open = async (path, flags, mode) =>
    counting(await actual.open(path, flags, mode), String(path));
  return { ...actual, open };
});

const LOCATION: S3Location = {
  endpoint: 'https://s3.example.invalid',
  region: 'eu-test-1',
  bucket: 'fluvo-test-bucket',
  prefix: '',
  forcePathStyle: true,
};
const NAME = 'fluvo-fluvo-20261116T010000Z.dump.age';
const NAMED_LENGTH = 4096;
const CHUNK = Buffer.alloc(1024, 'x');
// Weit mehr, als genannt ist: Ohne Obergrenze würde all das geschrieben, bevor der Strom endet.
const SUPPLY = 16 * 1024 * 1024;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fluvo-backup-fetch-limit-'));
  written.clear();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('runFetch size limit', () => {
  it('never writes more than the named length and stops long before the stream ends', async () => {
    let supplied = 0;
    let reachedEnd = false;
    const oversized = new Readable({
      read() {
        if (supplied >= SUPPLY) {
          reachedEnd = true;
          this.push(null);
          return;
        }
        supplied += CHUNK.length;
        this.push(CHUNK);
      },
    });
    const { client } = fakeClient((sent) =>
      sent.name === 'HeadObjectCommand'
        ? {
            ETag: '"etag-1"',
            ContentLength: NAMED_LENGTH,
            ChecksumSHA256: createHash('sha256').update(CHUNK).digest('base64'),
          }
        : { Body: oversized },
    );
    const lines: string[] = [];

    const result = await runFetch({
      args: [NAME],
      dir,
      stdin: Readable.from([Buffer.from('FAKEREADKEY4718\nLese-Geheim-4719\n')]),
      stdout: new Writable({ write: (_chunk, _encoding, done) => done() }),
      log: jsonLog(
        (line) => lines.push(line),
        () => new Date('2026-11-19T10:00:00.000Z'),
      ),
      openReader: () => s3Reader(LOCATION, client),
    });

    expect(result).toEqual({ ok: false, reason: 'size_mismatch' });
    // Wie viel vor dem Abbruch geschrieben wurde, hängt davon ab, wie der Strom seine Stücke bündelt;
    // fest steht nur: nie mehr als genannt.
    expect(written.get(join(dir, `${NAME}.partial`)) ?? 0).toBeLessThanOrEqual(NAMED_LENGTH);
    expect(reachedEnd).toBe(false);
    expect(await readdir(dir)).toEqual([]);
  });
});
