// Ablage am zweiten Ort über die S3-Schnittstelle (ADR 0062 A). Einzige Datei mit der S3-Bibliothek
// (Prüfregel s3-only-in-storage-adapter). Der Zugang des Servers darf nur neu anlegen: Jede Ablage
// verlangt, dass es den Namen noch nicht gibt, und setzt eine Sperre gegen Löschen bis `retainUntil`.
// Die Prüfsumme prüft der Speicher beim Annehmen — so ist die Ankunft ohne Leserecht belegt.
import { GetObjectLockConfigurationCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';
import type { S3Settings } from '../config.ts';
import type { BackupStorage, PutResult, StorageCheck } from './storage.ts';

export type S3Sender = { send(command: object): Promise<unknown> };

type ServiceError = { name: string; status: number | undefined };

function serviceError(error: unknown): ServiceError {
  if (typeof error !== 'object' || error === null) return { name: '', status: undefined };
  const name = 'name' in error && typeof error.name === 'string' ? error.name : '';
  const metadata = '$metadata' in error ? error.$metadata : undefined;
  const status =
    typeof metadata === 'object' &&
    metadata !== null &&
    'httpStatusCode' in metadata &&
    typeof metadata.httpStatusCode === 'number'
      ? metadata.httpStatusCode
      : undefined;
  return { name, status };
}

function putFailure(error: unknown): PutResult {
  const { name, status } = serviceError(error);
  if (status === 412) return { ok: false, reason: 'exists' };
  if (name === 'BadDigest' || name === 'InvalidDigest') {
    return { ok: false, reason: 'checksum_mismatch' };
  }
  if (status === 403) return { ok: false, reason: 'denied' };
  // Ohne Antwort-Status kam keine Antwort an: Netz oder Namensauflösung.
  if (status === undefined) return { ok: false, reason: 'unreachable' };
  return { ok: false, reason: 'unknown' };
}

function checkFailure(error: unknown): StorageCheck {
  const { name, status } = serviceError(error);
  if (name === 'ObjectLockConfigurationNotFoundError') {
    return { ok: false, reason: 'lock_not_enabled' };
  }
  if (status === 403) return { ok: false, reason: 'denied' };
  if (status === undefined) return { ok: false, reason: 'unreachable' };
  return { ok: false, reason: 'unknown' };
}

function lockEnabled(answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  const lock = 'ObjectLockConfiguration' in answer ? answer.ObjectLockConfiguration : undefined;
  return (
    typeof lock === 'object' &&
    lock !== null &&
    'ObjectLockEnabled' in lock &&
    lock.ObjectLockEnabled === 'Enabled'
  );
}

export function s3Storage(
  cfg: S3Settings,
  client: S3Sender,
  openFile: (path: string) => Readable,
): BackupStorage {
  return {
    kind: 's3',
    async check() {
      try {
        const answer = await client.send(
          new GetObjectLockConfigurationCommand({ Bucket: cfg.bucket }),
        );
        return lockEnabled(answer) ? { ok: true } : { ok: false, reason: 'lock_not_enabled' };
      } catch (error) {
        return checkFailure(error);
      }
    },
    async put(input) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: cfg.bucket,
            Key: `${cfg.prefix}${input.name}`,
            Body: openFile(input.filePath),
            ContentLength: input.bytes,
            ContentType: 'application/octet-stream',
            ChecksumSHA256: input.sha256Base64,
            // Nie überschreiben: Gibt es den Namen schon, lehnt der Speicher ab (412).
            IfNoneMatch: '*',
            ObjectLockMode: cfg.lockMode,
            ObjectLockRetainUntilDate: input.retainUntil,
          }),
        );
        return { ok: true };
      } catch (error) {
        return putFailure(error);
      }
    },
  };
}

export function createS3Client(cfg: S3Settings): S3Sender {
  return new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // Die Prüfsumme setzt der Adapter selbst; keine zusätzliche, die mancher Anbieter nicht kennt.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
}
