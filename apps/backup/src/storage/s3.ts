// Ablage am zweiten Ort über die S3-Schnittstelle (ADR 0062 A). Einzige Datei mit der S3-Bibliothek
// (Prüfregel s3-only-in-storage-adapter). Der Zugang des Servers darf nur neu anlegen: Jede Ablage
// verlangt, dass es den Namen noch nicht gibt, und setzt eine Sperre gegen Löschen bis `retainUntil`.
// Die Prüfsumme prüft der Speicher beim Annehmen — so ist die Ankunft ohne Leserecht belegt.
// Lesen (`s3Reader`) gibt es nur mit dem Lese-Zugang des Betreibers im Ernstfall.
import {
  GetObjectCommand,
  GetObjectLockConfigurationCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { S3Location, S3Settings } from '../config.ts';
import { REGISTER_FOLDER } from '../register/entry.ts';
import type { RegisterStorage } from '../register/push.ts';
import type {
  BackupReader,
  StoredObject,
  BackupStorage,
  PutResult,
  ReadCredentials,
  ReadFailure,
  StorageCheck,
} from './storage.ts';

export type SendOptions = { abortSignal?: AbortSignal };
export type S3Sender = {
  send(command: object, options?: SendOptions): Promise<unknown>;
  destroy(): void;
};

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

// Nur für die kurze Prüfung, samt Wiederholungen der Bibliothek. Das Hochladen dauert je nach Größe viel länger und
// bekommt hier keine Grenze.
const CHECK_TIMEOUT_MS = 30_000;

export function s3Storage(
  cfg: S3Settings,
  client: S3Sender,
  openFile: (path: string) => Readable,
  checkTimeoutMs: number = CHECK_TIMEOUT_MS,
): BackupStorage {
  return {
    kind: 's3',
    async check() {
      try {
        const answer = await client.send(
          new GetObjectLockConfigurationCommand({ Bucket: cfg.bucket }),
          { abortSignal: AbortSignal.timeout(checkTimeoutMs) },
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

/**
 * Ablage der Register-Objekte (ADR 0066 Abschnitt 7) mit demselben Anlegen-Zugang, unter dem Präfix der Sicherungen im
 * Ordner `deletion-register/`: So gilt für beide dieselbe Ablaufregel, und kein Register-Objekt verfällt vor der
 * ältesten Sicherung, auf die es angewandt werden könnte.
 */
export function s3RegisterStorage(cfg: S3Settings, client: S3Sender): RegisterStorage {
  return {
    async put(input) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: cfg.bucket,
            Key: `${cfg.prefix}${REGISTER_FOLDER}${input.name}`,
            Body: input.body,
            ContentLength: input.body.length,
            ContentType: 'application/octet-stream',
            ChecksumSHA256: input.sha256Base64,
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

// Name, unter dem der HTTP-Handler der S3-Bibliothek ein Zeitlimit meldet.
const TIMEOUT_ERROR = 'TimeoutError';

function readFailure(error: unknown): ReadFailure {
  const { name, status } = serviceError(error);
  // Ein falsch eingestellter Speicher ist kein fehlendes Objekt.
  if (name === 'NoSuchBucket') return 'unknown';
  if (name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch') {
    return 'credentials_rejected';
  }
  if (status === 404) return 'not_found';
  if (status === 403) return 'denied';
  // Zeitlimit des HTTP-Handlers (Aufbau oder Stille): erreichbar vielleicht, aber stumm.
  if (status === undefined && name === TIMEOUT_ERROR) return 'stalled';
  if (status === undefined) return 'unreachable';
  return 'unknown';
}

// Antworten des Speichers sind eine Systemgrenze; geprüft wird nur, was das Lesen braucht.
const ListAnswer = z.object({
  Contents: z.array(z.object({ Key: z.string(), LastModified: z.date().optional() })).optional(),
  IsTruncated: z.boolean().optional(),
  NextContinuationToken: z.string().min(1).optional(),
});
const HeadAnswer = z.object({
  ETag: z.string().min(1).optional(),
  ChecksumSHA256: z.string().optional(),
  ContentLength: z.number().int().nonnegative().optional(),
  LastModified: z.date().optional(),
});
const GetAnswer = z.object({ Body: z.instanceof(Readable) });

const options = (signal: AbortSignal | undefined): SendOptions =>
  signal === undefined ? {} : { abortSignal: signal };

export function s3Reader(cfg: S3Location, client: S3Sender): BackupReader {
  const prefix = cfg.prefix === '' ? {} : { Prefix: cfg.prefix };
  return {
    async list(signal) {
      const listed = await this.listStored(signal);
      return listed.ok ? { ok: true, names: listed.objects.map(({ name }) => name) } : listed;
    },
    async listStored(signal) {
      const objects: StoredObject[] = [];
      const seen = new Set<string>();
      let token: string | undefined;
      try {
        for (;;) {
          const answer = ListAnswer.safeParse(
            await client.send(
              new ListObjectsV2Command({
                Bucket: cfg.bucket,
                ...prefix,
                ...(token === undefined ? {} : { ContinuationToken: token }),
              }),
              options(signal),
            ),
          );
          if (!answer.success) return { ok: false, reason: 'unknown' };
          for (const { Key, LastModified } of answer.data.Contents ?? []) {
            if (!Key.startsWith(cfg.prefix)) continue;
            objects.push({ name: Key.slice(cfg.prefix.length), storedAt: LastModified });
          }
          if (answer.data.IsTruncated !== true) return { ok: true, objects };
          // Eine unvollständige Liste darf nie entscheiden, welche Sicherung die neueste ist.
          token = answer.data.NextContinuationToken;
          if (token === undefined || seen.has(token)) return { ok: false, reason: 'unknown' };
          seen.add(token);
        }
      } catch (error) {
        return { ok: false, reason: readFailure(error) };
      }
    },
    async open(name, signal) {
      const key = { Bucket: cfg.bucket, Key: `${cfg.prefix}${name}` };
      try {
        const head = HeadAnswer.safeParse(
          await client.send(
            new HeadObjectCommand({ ...key, ChecksumMode: 'ENABLED' }),
            options(signal),
          ),
        );
        if (!head.success) return { ok: false, reason: 'unknown' };
        // Gelesen wird genau die Fassung, deren Prüfsumme eben genannt wurde.
        const etag = head.data.ETag;
        const got = GetAnswer.safeParse(
          await client.send(
            new GetObjectCommand({ ...key, ...(etag === undefined ? {} : { IfMatch: etag }) }),
            options(signal),
          ),
        );
        if (!got.success) return { ok: false, reason: 'unknown' };
        return {
          ok: true,
          body: got.data.Body,
          sha256Base64: head.data.ChecksumSHA256,
          bytes: head.data.ContentLength,
          storedAt: head.data.LastModified,
        };
      } catch (error) {
        return { ok: false, reason: readFailure(error) };
      }
    },
    close() {
      // Offene Keep-Alive-Verbindungen hielten den Prozess sonst nach dem Lauf noch am Leben.
      client.destroy();
    },
  };
}

export type ReadTimeouts = { connectionMs: number; idleMs: number };

// Verbindungsaufbau und Stille je Anfrage, auch mitten im Herunterladen. Ein hängender Speicher endet
// so nach Sekunden statt erst am Gesamtlimit des Laufs (main.ts), das daneben bestehen bleibt.
const READ_TIMEOUTS: ReadTimeouts = { connectionMs: 10_000, idleMs: 60_000 };

/** Client mit dem Lese-Zugang des Betreibers; der Zugang lebt nur im Arbeitsspeicher dieses Laufs. */
export function createS3ReadClient(
  cfg: S3Location,
  credentials: ReadCredentials,
  timeouts: ReadTimeouts = READ_TIMEOUTS,
): S3Sender {
  return new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    credentials: {
      accessKeyId: credentials.accessKeyId,
      secretAccessKey: credentials.secretAccessKey,
    },
    requestHandler: {
      connectionTimeout: timeouts.connectionMs,
      socketTimeout: timeouts.idleMs,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    // Die Prüfsumme gleicht das Holen selbst ab, über die ganze Datei auf der Platte; die Bibliothek
    // soll nicht zusätzlich während des Lesens abbrechen.
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

// Ablage eines Register-Objekts (wenige hundert Bytes): Antwortet der Speicher nicht, gibt der Schieber nach kurzer
// Zeit auf und meldet es, statt seinen Takt still anzuhalten.
const REGISTER_TIMEOUTS: ReadTimeouts = { connectionMs: 10_000, idleMs: 30_000 };

/** Client mit dem Anlegen-Zugang des Servers für das Löschregister, mit Zeitlimits je Anfrage. */
export function createS3RegisterClient(
  cfg: S3Settings,
  timeouts: ReadTimeouts = REGISTER_TIMEOUTS,
): S3Sender {
  return new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    requestHandler: { connectionTimeout: timeouts.connectionMs, socketTimeout: timeouts.idleMs },
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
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
