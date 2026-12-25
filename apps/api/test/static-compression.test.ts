import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { CONTENT_SECURITY_POLICY } from '../src/plugins/security-headers.js';

// Verdichtete Auslieferung (ADR 0035, Nachtrag): Beim Bau liegen neben den Textdateien der App eine `.br`- und eine
// `.gz`-Fassung; der statische Weg waehlt nach `Accept-Encoding`. Verdichtet wird nichts im Lauf. Eine Antwort der
// API enthaelt Geheimnisse neben Eingaben von aussen und bleibt deshalb immer unverdichtet, ebenso die Live-Meldung
// (`live-stream-routes.db.test.ts`). Eine fehlende Teil-Datei ist 404 und nie die index.html.

const HTML =
  '<!doctype html><title>Testhuelle</title><script type="module" src="/assets/app.js"></script>';
const SCRIPT = `export const probe = '${'flovu '.repeat(200)}';`;
const STYLE = `.probe { color: teal; } ${'/* fuell */'.repeat(100)}`;
const FONT = Buffer.from('keine echte Schrift');
const BROWSER = 'gzip, deflate, br, zstd';

let staticDir = '';
let operatorDir = '';

function writeCompressed(file: string, text: string): void {
  writeFileSync(file, text);
  writeFileSync(`${file}.br`, brotliCompressSync(text));
  writeFileSync(`${file}.gz`, gzipSync(text));
}

beforeAll(() => {
  staticDir = mkdtempSync(join(tmpdir(), 'flovu-static-'));
  mkdirSync(join(staticDir, 'assets'));
  writeCompressed(join(staticDir, 'index.html'), HTML);
  writeCompressed(join(staticDir, 'assets', 'app.js'), SCRIPT);
  writeCompressed(join(staticDir, 'assets', 'app.css'), STYLE);
  writeFileSync(join(staticDir, 'assets', 'plain.js'), SCRIPT);
  writeFileSync(join(staticDir, 'assets', 'nunito.woff2'), FONT);
  operatorDir = mkdtempSync(join(tmpdir(), 'flovu-static-operator-'));
  mkdirSync(join(operatorDir, 'assets'));
  writeFileSync(join(operatorDir, 'index.html'), '<title>Betreiber</title>');
  writeFileSync(join(operatorDir, 'assets', 'operator.js'), SCRIPT);
});

afterAll(() => {
  for (const dir of [staticDir, operatorDir]) rmSync(dir, { recursive: true, force: true });
});

const areaOff = () => ({ staticDir });
const areaOn = () => ({
  staticDir,
  operator: {
    host: 'betrieb.flovu.test',
    port: 443,
    totpKey: Buffer.alloc(32, 0x5a),
    staticDir: operatorDir,
  },
});

describe.each([
  ['operator area off', areaOff],
  ['operator area on', areaOn],
] as const)('compressed delivery of the app (%s)', (_area, options) => {
  async function get(url: string, acceptEncoding?: string, method: 'GET' | 'HEAD' = 'GET') {
    const app = buildApp(options());
    try {
      return await app.inject({
        method,
        url,
        headers: acceptEncoding === undefined ? {} : { 'accept-encoding': acceptEncoding },
      });
    } finally {
      await app.close();
    }
  }

  it.each([
    ['/assets/app.js', SCRIPT, /javascript/],
    ['/assets/app.css', STYLE, /text\/css/],
    ['/', HTML, /text\/html/],
    ['/index.html', HTML, /text\/html/],
    ['/neu', HTML, /text\/html/],
  ])('%s arrives as brotli in the browser, with its own type', async (url, text, type) => {
    const res = await get(url, BROWSER);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-encoding']).toBe('br');
    expect(res.headers['content-type']).toMatch(type);
    expect(res.headers['vary']).toMatch(/accept-encoding/i);
    expect(brotliDecompressSync(res.rawPayload).toString('utf8')).toBe(text);
  });

  it('falls back to gzip and to the plain file for clients that cannot read more', async () => {
    const zipped = await get('/assets/app.js', 'gzip');
    expect(zipped.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(zipped.rawPayload).toString('utf8')).toBe(SCRIPT);

    const plain = await get('/assets/app.js');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body).toBe(SCRIPT);
  });

  it('serves a file without a compressed sibling as it is', async () => {
    const res = await get('/assets/plain.js', BROWSER);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.body).toBe(SCRIPT);
  });

  it('never compresses fonts', async () => {
    const res = await get('/assets/nunito.woff2', BROWSER);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.rawPayload.equals(FONT)).toBe(true);
  });

  // Ein Verdichter im Lauf laesst kleine Antworten meist aus; erst eine Liste zeigt ihn.
  it('never compresses a long answer of the API', async () => {
    const list = Array.from({ length: 500 }, (_, i) => ({ id: i, note: 'Liste aus der Probe' }));
    const app = buildApp(options());
    try {
      app.get('/api/probe-liste', () => list);
      const res = await app.inject({
        url: '/api/probe-liste',
        headers: { 'accept-encoding': BROWSER },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-encoding']).toBeUndefined();
      expect(res.rawPayload.length).toBeGreaterThan(10_000);
      expect(res.json()).toEqual(list);
    } finally {
      await app.close();
    }
  });

  it('never compresses an answer of the API', async () => {
    for (const url of ['/api/health', '/api/session', '/api/gibtsnicht']) {
      const res = await get(url, BROWSER);
      expect(res.headers['content-type'], url).toMatch(/application\/json/);
      expect(res.headers['content-encoding'], url).toBeUndefined();
      expect(() => res.json(), url).not.toThrow();
    }
  });

  it.each(['/', '/neu', '/assets/app.js', '/assets/fehlt.js'])(
    'keeps the security headers, compressed or missing: %s',
    async (url) => {
      const res = await get(url, BROWSER);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    },
  );

  it.each(['/assets/app.js.br', '/assets/app.js.gz', '/index.html.br'])(
    'the compressed file has no address of its own: %s',
    async (url) => {
      const res = await get(url, BROWSER);
      expect(res.headers['content-type']).not.toMatch(/javascript|octet-stream|brotli|gzip/);
    },
  );

  it.each([
    '/assets/order-pages-altefassung.js',
    '/assets/order-pages-altefassung.js?v=1',
    '/assets/app.js.br',
    '/assets/',
    '/assets/tief/drin',
  ])('a missing part of the app is 404 and never the shell: %s', async (url) => {
    for (const method of ['GET', 'HEAD'] as const) {
      const res = await get(url, BROWSER, method);
      expect(res.statusCode, method).toBe(404);
      expect(res.headers['content-type'], method).toMatch(/application\/json/);
      expect(res.headers['content-encoding'], method).toBeUndefined();
    }
  });

  it('a page of the app that only begins like the folder still gets the shell', async () => {
    const res = await get('/assetsliste', BROWSER);
    expect(res.statusCode).toBe(200);
    expect(brotliDecompressSync(res.rawPayload).toString('utf8')).toBe(HTML);
  });
});

it('the operator app is served as built, without a compressed sibling', async () => {
  const app = buildApp(areaOn());
  try {
    for (const url of ['/', '/assets/operator.js', '/konten']) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: { host: 'betrieb.flovu.test', 'accept-encoding': BROWSER },
      });
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-encoding'], url).toBeUndefined();
    }
  } finally {
    await app.close();
  }
});
