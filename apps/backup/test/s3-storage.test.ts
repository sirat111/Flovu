import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { BackupConfig } from '../src/config.ts';
import { s3Storage, type S3Sender } from '../src/storage/s3.ts';

// Der zweite Ort wird am Adapter ersetzt: Der Test zeichnet die Befehle an den S3-Client auf. Die
// S3-Bibliothek selbst bleibt im Adapter (Importregel `s3-only-in-storage-adapter`), deshalb prüft
// der Test Klassenname und Eingabe des Befehls statt der Klasse.

type S3Config = Extract<BackupConfig['storage'], { kind: 's3' }>;

const CONFIG: S3Config = {
  kind: 's3',
  endpoint: 'https://s3.example.invalid',
  region: 'eu-test-1',
  bucket: 'fluvo-test-bucket',
  prefix: 'test-server/',
  accessKeyId: 'EXAMPLEACCESSKEY',
  secretAccessKey: 'example-s3-key',
  forcePathStyle: true,
  lockMode: 'COMPLIANCE',
};

const NAME = 'fluvo-fluvo-20261116T010000Z.dump.age';
const PUT = {
  name: NAME,
  filePath: `/backups/${NAME}`,
  sha256Base64: 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=',
  bytes: 1234,
  retainUntil: new Date('2026-11-30T01:00:00Z'),
};

type Sent = { name: string; input: Readonly<Record<string, unknown>> };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function describeCommand(command: object): Sent {
  const input: unknown = 'input' in command ? command.input : undefined;
  if (!isRecord(input)) throw new Error('command without input');
  return { name: command.constructor.name, input };
}

function fakeClient(answer: (sent: Sent) => unknown): { sent: Sent[]; client: S3Sender } {
  const sent: Sent[] = [];
  const client: S3Sender = {
    send: async (command) => {
      const described = describeCommand(command);
      sent.push(described);
      return answer(described);
    },
  };
  return { sent, client };
}

function failingClient(error: unknown): { sent: Sent[]; client: S3Sender } {
  return fakeClient(() => {
    throw error;
  });
}

/** Fehlerform der S3-Bibliothek: Name und HTTP-Status unter `$metadata`. */
function s3Error(name: string, httpStatusCode: number): Error {
  return Object.assign(new Error('example service error'), {
    name,
    $metadata: { httpStatusCode },
  });
}

function networkError(): Error {
  return Object.assign(new Error('connect ECONNREFUSED 192.0.2.10:443'), {
    name: 'Error',
    code: 'ECONNREFUSED',
  });
}

function opener(): { opened: string[]; streams: Readable[]; openFile: (path: string) => Readable } {
  const opened: string[] = [];
  const streams: Readable[] = [];
  return {
    opened,
    streams,
    openFile: (path) => {
      opened.push(path);
      const stream = Readable.from([Buffer.from('encrypted bytes')]);
      streams.push(stream);
      return stream;
    },
  };
}

describe('s3Storage.put', () => {
  it('uploads the file once with checksum, lock and no-overwrite condition', async () => {
    const { sent, client } = fakeClient(() => ({ ETag: '"example"' }));
    const { opened, streams, openFile } = opener();
    const storage = s3Storage(CONFIG, client, openFile);

    await expect(storage.put(PUT)).resolves.toEqual({ ok: true });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.name).toBe('PutObjectCommand');
    expect(sent[0]?.input).toMatchObject({
      Bucket: 'fluvo-test-bucket',
      Key: `test-server/${NAME}`,
      Body: streams[0],
      ContentLength: 1234,
      ChecksumSHA256: 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=',
      IfNoneMatch: '*',
      ObjectLockMode: 'COMPLIANCE',
      ObjectLockRetainUntilDate: new Date('2026-11-30T01:00:00Z'),
      ContentType: 'application/octet-stream',
    });
    expect(opened).toEqual([`/backups/${NAME}`]);
    // Derselbe Strom, den openFile geliefert hat — nicht ein Puffer der ganzen Datei.
    expect(sent[0]?.input['Body']).toBe(streams[0]);
  });

  it('uses the bare name without a prefix and the configured lock mode', async () => {
    const { sent, client } = fakeClient(() => ({}));
    const storage = s3Storage(
      { ...CONFIG, prefix: '', lockMode: 'GOVERNANCE' },
      client,
      opener().openFile,
    );
    await storage.put(PUT);
    expect(sent[0]?.input).toMatchObject({ Key: NAME, ObjectLockMode: 'GOVERNANCE' });
  });

  it('is of kind s3', () => {
    expect(s3Storage(CONFIG, fakeClient(() => ({})).client, opener().openFile).kind).toBe('s3');
  });

  it.each([
    ['exists', s3Error('PreconditionFailed', 412)],
    ['checksum_mismatch', s3Error('BadDigest', 400)],
    ['checksum_mismatch', s3Error('InvalidDigest', 400)],
    ['denied', s3Error('AccessDenied', 403)],
    ['unknown', s3Error('InternalError', 500)],
    ['unknown', s3Error('NoSuchBucket', 404)],
    ['unreachable', networkError()],
    ['unreachable', Object.assign(new Error('socket hang up'), { $metadata: {} })],
  ])('reports %s for a failed upload and does not throw', async (reason, error) => {
    const storage = s3Storage(CONFIG, failingClient(error).client, opener().openFile);
    await expect(storage.put(PUT)).resolves.toEqual({ ok: false, reason });
  });

  it('never retries an upload on its own', async () => {
    const { sent, client } = failingClient(s3Error('InternalError', 500));
    await s3Storage(CONFIG, client, opener().openFile).put(PUT);
    expect(sent).toHaveLength(1);
  });
});

describe('s3Storage.check', () => {
  it('asks the bucket for its object lock configuration', async () => {
    const { sent, client } = fakeClient(() => ({
      ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled' },
    }));
    await expect(s3Storage(CONFIG, client, opener().openFile).check()).resolves.toEqual({
      ok: true,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.name).toBe('GetObjectLockConfigurationCommand');
    expect(sent[0]?.input).toEqual({ Bucket: 'fluvo-test-bucket' });
  });

  it.each([
    ['no configuration', {}],
    ['no enabled flag', { ObjectLockConfiguration: {} }],
    ['an unexpected flag', { ObjectLockConfiguration: { ObjectLockEnabled: 'Disabled' } }],
  ])('reports lock_not_enabled for %s', async (_case, answer) => {
    const { client } = fakeClient(() => answer);
    await expect(s3Storage(CONFIG, client, opener().openFile).check()).resolves.toEqual({
      ok: false,
      reason: 'lock_not_enabled',
    });
  });

  it.each([
    ['lock_not_enabled', s3Error('ObjectLockConfigurationNotFoundError', 404)],
    ['denied', s3Error('AccessDenied', 403)],
    ['unknown', s3Error('NoSuchBucket', 404)],
    ['unknown', s3Error('InternalError', 500)],
    ['unreachable', networkError()],
  ])('reports %s when the check fails and does not throw', async (reason, error) => {
    await expect(
      s3Storage(CONFIG, failingClient(error).client, opener().openFile).check(),
    ).resolves.toEqual({ ok: false, reason });
  });

  it('opens no file for the check', async () => {
    const { opened, openFile } = opener();
    const { client } = fakeClient(() => ({
      ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled' },
    }));
    await s3Storage(CONFIG, client, openFile).check();
    expect(opened).toEqual([]);
  });
});
