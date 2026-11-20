import { describe, expect, it } from 'vitest';
import type { S3Settings } from '../src/config.ts';
import { s3RegisterStorage } from '../src/storage/s3.ts';
import { failingClient, fakeClient, networkError, s3Error } from './helpers/s3-fakes.ts';

// Ablage eines Register-Objekts am zweiten Ort (ADR 0066 Abschnitt 7): mit dem Anlegen-Zugang des Servers, unter dem
// Präfix der Sicherungen im Ordner `deletion-register/`, mit Prüfsumme, Sperre und ohne je zu überschreiben.

const CONFIG: S3Settings = {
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
const NAME = '0000000000000000042-0123456789abcdef.age';
const PUT = {
  name: NAME,
  body: Buffer.from('age-encrypted-line'),
  sha256Base64: 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=',
  retainUntil: new Date('2026-12-04T10:00:00Z'),
};

describe('s3RegisterStorage.put', () => {
  it('creates the object once under the register folder with checksum and lock', async () => {
    const { sent, client } = fakeClient(() => ({ ETag: '"example"' }));
    await expect(s3RegisterStorage(CONFIG, client).put(PUT)).resolves.toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.name).toBe('PutObjectCommand');
    expect(sent[0]?.input).toMatchObject({
      Bucket: 'fluvo-test-bucket',
      Key: `test-server/deletion-register/${NAME}`,
      Body: PUT.body,
      ContentLength: PUT.body.length,
      ChecksumSHA256: PUT.sha256Base64,
      IfNoneMatch: '*',
      ObjectLockMode: 'COMPLIANCE',
      ObjectLockRetainUntilDate: PUT.retainUntil,
      ContentType: 'application/octet-stream',
    });
  });

  it('works without a prefix', async () => {
    const { sent, client } = fakeClient(() => ({}));
    await s3RegisterStorage({ ...CONFIG, prefix: '' }, client).put(PUT);
    expect(sent[0]?.input['Key']).toBe(`deletion-register/${NAME}`);
  });

  it('reports an existing name as exists, and other refusals by reason', async () => {
    const cases = [
      [s3Error('PreconditionFailed', 412), 'exists'],
      [s3Error('AccessDenied', 403), 'denied'],
      [s3Error('BadDigest', 400), 'checksum_mismatch'],
      [networkError(), 'unreachable'],
      [s3Error('InternalError', 500), 'unknown'],
    ] as const;
    for (const [error, reason] of cases) {
      await expect(
        s3RegisterStorage(CONFIG, failingClient(error).client).put(PUT),
      ).resolves.toEqual({
        ok: false,
        reason,
      });
    }
  });
});
