import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { S3Location } from '../src/config.ts';
import { s3Reader } from '../src/storage/s3.ts';
import { failingClient, fakeClient, networkError, s3Error } from './helpers/s3-fakes.ts';

// Lesen vom zweiten Ort, nur im Ernstfall und nur mit dem Lese-Zugang des Betreibers. Der Adapter
// listet und öffnet; was davon gültig ist und ob die Prüfsumme stimmt, entscheidet das Holen.

const LOCATION: S3Location = {
  endpoint: 'https://s3.example.invalid',
  region: 'eu-test-1',
  bucket: 'fluvo-test-bucket',
  prefix: 'test-server/',
  forcePathStyle: true,
};

const NAME = 'fluvo-fluvo-20261116T010000Z.dump.age';

/** Zeitlimit des HTTP-Handlers der S3-Bibliothek: Name `TimeoutError`, keine Antwort. */
function sdkTimeout(kind: 'connection' | 'idle'): Error {
  return Object.assign(new Error(`${kind} timed out`), { name: 'TimeoutError', $metadata: {} });
}
const SHA = 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=';

describe('s3Reader.list', () => {
  it('lists below the prefix, follows every page and strips the prefix', async () => {
    const { sent, client } = fakeClient((command) => {
      if (command.input['ContinuationToken'] === undefined) {
        return {
          IsTruncated: true,
          NextContinuationToken: 'page-2',
          Contents: [{ Key: `test-server/${NAME}` }, { Key: 'test-server/notes.txt' }],
        };
      }
      return {
        IsTruncated: false,
        Contents: [{ Key: 'test-server/fluvo-fluvo-20261117T010000Z.dump.age' }],
      };
    });

    await expect(s3Reader(LOCATION, client).list()).resolves.toEqual({
      ok: true,
      names: [NAME, 'notes.txt', 'fluvo-fluvo-20261117T010000Z.dump.age'],
    });
    expect(sent.map((command) => command.name)).toEqual([
      'ListObjectsV2Command',
      'ListObjectsV2Command',
    ]);
    expect(sent[0]?.input).toEqual({ Bucket: 'fluvo-test-bucket', Prefix: 'test-server/' });
    expect(sent[1]?.input).toEqual({
      Bucket: 'fluvo-test-bucket',
      Prefix: 'test-server/',
      ContinuationToken: 'page-2',
    });
  });

  it('lists the whole bucket without a prefix', async () => {
    const { sent, client } = fakeClient(() => ({ Contents: [{ Key: NAME }] }));
    await expect(s3Reader({ ...LOCATION, prefix: '' }, client).list()).resolves.toEqual({
      ok: true,
      names: [NAME],
    });
    expect(sent[0]?.input).toEqual({ Bucket: 'fluvo-test-bucket' });
  });

  it('has an empty list for an empty bucket', async () => {
    const { client } = fakeClient(() => ({ KeyCount: 0 }));
    await expect(s3Reader(LOCATION, client).list()).resolves.toEqual({ ok: true, names: [] });
  });

  it('refuses an incomplete listing instead of choosing from part of it', async () => {
    const { client } = fakeClient(() => ({ IsTruncated: true, Contents: [{ Key: NAME }] }));
    await expect(s3Reader(LOCATION, client).list()).resolves.toEqual({
      ok: false,
      reason: 'unknown',
    });
  });

  it('refuses a listing that keeps returning the same page', async () => {
    const { sent, client } = fakeClient(() => ({
      IsTruncated: true,
      NextContinuationToken: 'same-page',
      Contents: [{ Key: `test-server/${NAME}` }],
    }));
    await expect(s3Reader(LOCATION, client).list()).resolves.toEqual({
      ok: false,
      reason: 'unknown',
    });
    expect(sent.length).toBeLessThanOrEqual(2);
  });

  it('hands the abort signal to every request', async () => {
    const { sent, client } = fakeClient(() => ({ Contents: [] }));
    const signal = new AbortController().signal;
    await s3Reader(LOCATION, client).list(signal);
    expect(sent[0]?.abortSignal).toBe(signal);
  });

  it.each([
    ['denied', s3Error('AccessDenied', 403)],
    ['credentials_rejected', s3Error('InvalidAccessKeyId', 403)],
    ['credentials_rejected', s3Error('SignatureDoesNotMatch', 403)],
    ['unknown', s3Error('NoSuchBucket', 404)],
    ['unknown', s3Error('InternalError', 500)],
    ['unreachable', networkError()],
    ['stalled', sdkTimeout('connection')],
    ['stalled', sdkTimeout('idle')],
  ])('reports %s when listing fails and does not throw', async (reason, error) => {
    await expect(s3Reader(LOCATION, failingClient(error).client).list()).resolves.toEqual({
      ok: false,
      reason,
    });
  });
});

// Die Zeit setzt der Speicher beim Ablegen selbst; der Zugang des Servers kann sie nicht wählen (ADR 0066 Abschnitt 7).
describe('s3Reader.listStored', () => {
  const AT = new Date('2026-11-20T10:00:00.000Z');

  it('names the time the storage kept each object, and leaves it empty when it names none', async () => {
    const { client } = fakeClient(() => ({
      Contents: [{ Key: 'test-server/a', LastModified: AT }, { Key: 'test-server/b' }],
    }));
    await expect(s3Reader(LOCATION, client).listStored()).resolves.toEqual({
      ok: true,
      objects: [
        { name: 'a', storedAt: AT },
        { name: 'b', storedAt: undefined },
      ],
    });
  });

  it('refuses a listing whose time is no valid time', async () => {
    for (const LastModified of ['2026-11-20T10:00:00Z', new Date('x')]) {
      const { client } = fakeClient(() => ({ Contents: [{ Key: 'test-server/a', LastModified }] }));
      await expect(s3Reader(LOCATION, client).listStored()).resolves.toEqual({
        ok: false,
        reason: 'unknown',
      });
    }
  });

  it('reports a failure like list', async () => {
    const { client } = failingClient(s3Error('AccessDenied', 403));
    await expect(s3Reader(LOCATION, client).listStored()).resolves.toEqual({
      ok: false,
      reason: 'denied',
    });
  });
});

describe('s3Reader.close', () => {
  it('closes the client once, so no open connection holds the process', () => {
    const { client, destroyed } = fakeClient(() => ({}));
    const reader = s3Reader(LOCATION, client);
    expect(destroyed()).toBe(0);
    reader.close();
    expect(destroyed()).toBe(1);
  });
});

describe('s3Reader.open', () => {
  function bucketWith(head: Record<string, unknown>, body: unknown = Readable.from(['bytes'])) {
    return fakeClient((command) => (command.name === 'HeadObjectCommand' ? head : { Body: body }));
  }

  it('asks for the stored checksum, then reads exactly that object', async () => {
    const body = Readable.from([Buffer.from('encrypted bytes')]);
    const { sent, client } = bucketWith(
      { ETag: '"etag-1"', ChecksumSHA256: SHA, ContentLength: 15 },
      body,
    );
    const signal = new AbortController().signal;

    const opened = await s3Reader(LOCATION, client).open(NAME, signal);

    expect(opened).toEqual({ ok: true, body, sha256Base64: SHA, bytes: 15 });
    expect(sent.map((command) => command.name)).toEqual(['HeadObjectCommand', 'GetObjectCommand']);
    expect(sent[0]?.input).toEqual({
      Bucket: 'fluvo-test-bucket',
      Key: `test-server/${NAME}`,
      ChecksumMode: 'ENABLED',
    });
    // Nur dieselbe Fassung, die die Prüfsumme genannt hat; die Prüfung macht das Holen selbst.
    expect(sent[1]?.input).toEqual({
      Bucket: 'fluvo-test-bucket',
      Key: `test-server/${NAME}`,
      IfMatch: '"etag-1"',
    });
    expect(sent.map((command) => command.abortSignal)).toEqual([signal, signal]);
  });

  it('passes on a missing checksum without guessing one', async () => {
    const { client } = bucketWith({ ETag: '"etag-1"', ContentLength: 15 });
    const opened = await s3Reader(LOCATION, client).open(NAME);
    expect(opened).toMatchObject({ ok: true, sha256Base64: undefined, bytes: 15 });
  });

  it('passes on a missing length without guessing one', async () => {
    const { client } = bucketWith({ ETag: '"etag-1"', ChecksumSHA256: SHA });
    const opened = await s3Reader(LOCATION, client).open(NAME);
    expect(opened.ok).toBe(true);
    expect(opened.ok ? opened.bytes : 0).toBeUndefined();
  });

  it.each([-1, 1.5, '15', Number.NaN])(
    'reports unknown for the impossible length %j and reads nothing',
    async (length) => {
      const { sent, client } = bucketWith({
        ETag: '"etag-1"',
        ChecksumSHA256: SHA,
        ContentLength: length,
      });
      await expect(s3Reader(LOCATION, client).open(NAME)).resolves.toEqual({
        ok: false,
        reason: 'unknown',
      });
      expect(sent.map((command) => command.name)).toEqual(['HeadObjectCommand']);
    },
  );

  it('reports unknown for an answer without a readable body', async () => {
    const { client } = bucketWith({ ETag: '"etag-1"', ChecksumSHA256: SHA }, 'not a stream');
    await expect(s3Reader(LOCATION, client).open(NAME)).resolves.toEqual({
      ok: false,
      reason: 'unknown',
    });
  });

  it.each([
    ['not_found', s3Error('NotFound', 404)],
    ['not_found', s3Error('NoSuchKey', 404)],
    ['unknown', s3Error('NoSuchBucket', 404)],
    ['denied', s3Error('AccessDenied', 403)],
    ['credentials_rejected', s3Error('InvalidAccessKeyId', 403)],
    ['unknown', s3Error('PreconditionFailed', 412)],
    ['unknown', s3Error('InternalError', 500)],
    ['unreachable', networkError()],
    ['stalled', sdkTimeout('idle')],
  ])('reports %s when opening fails and does not throw', async (reason, error) => {
    await expect(s3Reader(LOCATION, failingClient(error).client).open(NAME)).resolves.toEqual({
      ok: false,
      reason,
    });
  });

  it('reports a failure of the read after the checksum like any other', async () => {
    const { client } = fakeClient((command) => {
      if (command.name === 'HeadObjectCommand') return { ETag: '"etag-1"', ChecksumSHA256: SHA };
      throw s3Error('AccessDenied', 403);
    });
    await expect(s3Reader(LOCATION, client).open(NAME)).resolves.toEqual({
      ok: false,
      reason: 'denied',
    });
  });
});
