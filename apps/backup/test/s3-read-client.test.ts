import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createS3Client,
  createS3ReadClient,
  createS3RegisterClient,
  s3Reader,
  s3RegisterStorage,
  s3Storage,
} from '../src/storage/s3.ts';

// Der Lese-Client gibt eine hängende Leitung nach kurzer Stille auf, statt bis zum Gesamtlimit des
// Laufs zu warten. Gegenüber ist ein Server auf dem eigenen Rechner, der antwortet und dann schweigt —
// kein Zugriff nach draußen.

const NAME = 'fluvo-fluvo-20261116T010000Z.dump.age';
const SHA = 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=';
const CREDENTIALS = { accessKeyId: 'FAKEREADKEY4718', secretAccessKey: 'Lese-Geheim-4719' };
const TIMEOUTS = { connectionMs: 1_000, idleMs: 200 };

let server: Server | undefined;

afterEach(async () => {
  const running = server;
  server = undefined;
  if (running === undefined) return;
  running.closeAllConnections();
  await new Promise<void>((resolve) => running.close(() => resolve()));
});

async function serve(handle: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const started = createServer(handle);
  server = started;
  await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', () => resolve()));
  const address: AddressInfo | string | null = started.address();
  if (typeof address !== 'object' || address === null) throw new Error('server without port');
  return `http://127.0.0.1:${address.port}`;
}

const location = (endpoint: string) => ({
  endpoint,
  region: 'eu-test-1',
  bucket: 'fluvo-test-bucket',
  prefix: '',
  forcePathStyle: true,
});

describe('createS3ReadClient', () => {
  it('gives up on a storage that never answers', async () => {
    const endpoint = await serve(() => {
      // Nimmt die Anfrage an und antwortet nie.
    });
    const reader = s3Reader(
      location(endpoint),
      createS3ReadClient(location(endpoint), CREDENTIALS, TIMEOUTS),
    );
    // Eigens benannt: Die Gegenseite war erreichbar, hat aber geschwiegen.
    await expect(reader.list()).resolves.toEqual({ ok: false, reason: 'stalled' });
  });

  it('breaks off a download that stalls halfway', async () => {
    const endpoint = await serve((req, res) => {
      res.setHeader('ETag', '"etag-1"');
      res.setHeader('x-amz-checksum-sha256', SHA);
      res.setHeader('Content-Length', '1000');
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      // Ein Teil kommt, der Rest nie.
      res.write(Buffer.alloc(10));
    });
    const reader = s3Reader(
      location(endpoint),
      createS3ReadClient(location(endpoint), CREDENTIALS, TIMEOUTS),
    );
    const opened = await reader.open(NAME);
    expect(opened).toMatchObject({ ok: true, sha256Base64: SHA, bytes: 1000 });
    if (!opened.ok) return;
    await expect(
      (async () => {
        for await (const chunk of opened.body) void chunk;
      })(),
    ).rejects.toThrow();
  });
});

// Die Prüfung vor dem ersten Lauf: Schweigt der Speicher, muss der Dienst weiterkommen und Alarm geben können.
describe('createS3Client', () => {
  it('gives up the check on a storage that accepts the request and never answers', async () => {
    const endpoint = await serve(() => {
      // Nimmt die Anfrage an und antwortet nie.
    });
    const settings = {
      ...location(endpoint),
      kind: 's3' as const,
      accessKeyId: 'FAKEKEYID4714',
      secretAccessKey: 'S3-Geheim-4713',
      lockMode: 'COMPLIANCE' as const,
    };
    const storage = s3Storage(
      settings,
      createS3Client(settings),
      () => {
        throw new Error('the check opens no file');
      },
      200,
    );
    await expect(storage.check()).resolves.toEqual({ ok: false, reason: 'unreachable' });
  });
});

// Der Schieber des Löschregisters legt jede Minute ab; eine hängende Leitung darf seinen Takt nicht still anhalten.
describe('createS3RegisterClient', () => {
  it('gives up on a storage that accepts the upload and never answers', async () => {
    const endpoint = await serve((req) => {
      req.resume();
      // Nimmt die Ablage an und antwortet nie.
    });
    const settings = {
      ...location(endpoint),
      kind: 's3' as const,
      accessKeyId: 'FAKEKEYID4714',
      secretAccessKey: 'S3-Geheim-4713',
      lockMode: 'COMPLIANCE' as const,
    };
    const storage = s3RegisterStorage(settings, createS3RegisterClient(settings, TIMEOUTS));
    // Ohne die Fristen des Clients käme nie ein Ergebnis, und der Test liefe in seine Zeitgrenze.
    const result = await storage.put({
      name: '0000000000000000042-0123456789abcdef.age',
      body: Buffer.from('sealed'),
      sha256Base64: SHA,
      retainUntil: new Date('2026-12-04T10:00:00Z'),
    });
    expect(result.ok).toBe(false);
  });
});
