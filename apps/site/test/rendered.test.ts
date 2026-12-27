import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  appRoot,
  astroSettingsWritten,
  astroStarter,
  OWN_CACHE_ENV,
  ownCacheConfig,
  runNode,
  telemetryProbeEnv,
} from './astro-run.js';
import { TEST_MENU } from './fixtures/menu.js';

// Baut die Website wirklich, über denselben Starter wie `pnpm --filter @fluvo/site build`, startet den gebauten Server
// und ruft ihn über HTTP auf. Die Karte kommt von einer Attrappe der API in diesem Prozess. Geprüft wird, was ein Browser
// bekäme: Seiten, Status, Kopfzeilen. Kein Netz nach außen; dass Astro keine Nutzungsdaten erhebt, sorgt allein der
// Starter (geprüft unten).

const SITE_HOST = 'beispiel-lumen.localhost';
const NBSP = '\u00a0';
// Unter `dist/`, damit der gebaute Server seine Pakete aus apps/site findet; `dist/` ist überall ausgenommen.
const outDir = join(appRoot, 'dist', `test-${randomUUID()}`);

type ApiMode =
  | { readonly kind: 'menu'; readonly body: unknown }
  | { readonly kind: 'status'; readonly status: number }
  | { readonly kind: 'raw'; readonly body: string };

let apiMode: ApiMode = { kind: 'menu', body: TEST_MENU };
const apiHosts: string[] = [];
let api: Server;
let site: ChildProcess;
let siteOrigin = '';
let siteOutput = '';
let astroSettingsRoot = '';
let astroCacheRoot = '';

const baseEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // Vitest setzt NODE_ENV=test; gebaut und betrieben wird wie in Produktion.
  env['NODE_ENV'] = 'production';
  delete env['FLOVU_SITE_AUFTRITTE_DIR'];
  return env;
};

interface Fetched {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

function get(path: string, headers: Record<string, string> = {}): Promise<Fetched> {
  const url = new URL(path, siteOrigin);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

const fromSite = (path: string, extra: Record<string, string> = {}): Promise<Fetched> =>
  get(path, { host: `${SITE_HOST}:4321`, ...extra });

function startApi(): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://api.invalid');
    if (url.pathname !== '/api/public/menu') {
      res.writeHead(404).end();
      return;
    }
    apiHosts.push(url.searchParams.get('host') ?? '');
    if (apiMode.kind === 'status') {
      res.writeHead(apiMode.status, { 'content-type': 'application/json' }).end('{}');
      return;
    }
    const body = apiMode.kind === 'raw' ? apiMode.body : JSON.stringify(apiMode.body);
    res.writeHead(200, { 'content-type': 'application/json' }).end(body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function startSite(apiPort: number): Promise<ChildProcess> {
  const child = spawn(process.execPath, [join(outDir, 'server', 'entry.mjs')], {
    cwd: appRoot,
    env: {
      ...baseEnv(),
      HOST: '127.0.0.1',
      PORT: '0',
      FLOVU_SITE_API_URL: `http://127.0.0.1:${apiPort}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    const onData = (chunk: Buffer): void => {
      siteOutput += chunk.toString('utf8');
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(siteOutput);
      if (match !== null && siteOrigin === '') {
        siteOrigin = `http://127.0.0.1:${match[1]}`;
        resolve(child);
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => reject(new Error(`site exited early with ${String(code)}`)));
  });
}

beforeAll(async () => {
  mkdirSync(outDir, { recursive: true });
  astroSettingsRoot = mkdtempSync(join(tmpdir(), 'flovu-site-astro-'));
  astroCacheRoot = mkdtempSync(join(tmpdir(), 'flovu-site-cache-'));
  const args = [astroStarter, 'build', '--outDir', outDir, '--config', ownCacheConfig];
  const built = spawnSync(process.execPath, args, {
    cwd: appRoot,
    env: { ...telemetryProbeEnv(baseEnv(), astroSettingsRoot), [OWN_CACHE_ENV]: astroCacheRoot },
    encoding: 'utf8',
  });
  if (built.status !== 0) throw new Error(`astro build failed:\n${built.stdout}\n${built.stderr}`);
  api = await startApi();
  // Ein Server auf TCP liefert seine Adresse als Objekt; nur bei einer Pipe wäre es ein Text.
  site = await startSite((api.address() as AddressInfo).port);
}, 180_000);

afterAll(async () => {
  site?.kill();
  await new Promise<void>((resolve) => (api ? api.close(() => resolve()) : resolve()));
  rmSync(outDir, { recursive: true, force: true });
  if (astroSettingsRoot !== '') rmSync(astroSettingsRoot, { recursive: true, force: true });
  if (astroCacheRoot !== '') rmSync(astroCacheRoot, { recursive: true, force: true });
});

beforeEach(() => {
  apiMode = { kind: 'menu', body: TEST_MENU };
  apiHosts.length = 0;
});

const countOf = (text: string, pattern: RegExp): number => [...text.matchAll(pattern)].length;

function expectPageDuties(page: Fetched): void {
  expect(page.body).toMatch(/<html[^>]*\slang="de"/);
  expect(countOf(page.body, /<h1[\s>]/g)).toBe(1);
  expect(page.body).toMatch(/<a href="\/impressum">Impressum<\/a>/);
  expect(page.body).toMatch(/<a href="\/datenschutz">Datenschutz<\/a>/);
  expect(page.body).toMatch(/<a class="sprungmarke" href="#inhalt">/);
  expect(page.body).toMatch(/<main id="inhalt"/);
  // Nichts von außen, kein Skript, kein Inline-Stil (die CSP ließe ihn ohnehin nicht zu).
  expect(page.body).not.toMatch(/\s(?:src|href)="(?:https?:)?\/\//i);
  expect(page.body).not.toMatch(/<script\b/i);
  expect(page.body).not.toMatch(/<style\b/i);
  expect(page.body).not.toMatch(/\sstyle=/i);
}

function expectSecurityHeaders(page: Fetched): void {
  expect(page.headers['content-security-policy']).toMatch(/default-src 'none'/);
  expect(page.headers['x-content-type-options']).toBe('nosniff');
  expect(page.headers['x-frame-options']).toBe('DENY');
  expect(page.headers['cache-control']).toBe('no-store');
  expect(page.headers['set-cookie']).toBeUndefined();
}

describe('build through the starter', () => {
  it('leaves the telemetry of Astro off', () => {
    expect(astroSettingsWritten(astroSettingsRoot)).toEqual([]);
  });

  it('keeps its cache in a folder of its own', () => {
    expect(readdirSync(astroCacheRoot)).toContain('vite-sync');
  });
});

describe('rendered start page', () => {
  it('shows the dishes of the menu the API returns', async () => {
    const page = await fromSite('/');
    expect(page.status).toBe(200);
    expect(page.body).toContain('Trattoria Lumen (Beispiel)');
    expect(page.body).toContain('Pizza Probelauf (erfunden)');
    expect(page.body).toContain('Nr. 17');
    expect(page.body).toContain(`7,50${NBSP}€`);
    expect(page.body).toContain('Glutenhaltiges Getreide, Milch');
    expect(page.body).toContain('momentan aus');
    expect(page.body).toContain(`dick (erfunden)<span class="aufpreis"> +0,50${NBSP}€</span>`);
    expect(apiHosts).toEqual([SITE_HOST]);
  });

  it('shows a changed price on the next request', async () => {
    const changed = structuredClone(TEST_MENU);
    const variant = changed.categories[0]?.items[0]?.variants[0];
    if (variant !== undefined) variant.price_cents = 790;
    await fromSite('/');
    apiMode = { kind: 'menu', body: changed };
    const page = await fromSite('/');
    expect(page.body).toContain(`7,90${NBSP}€`);
    expect(page.body).not.toContain(`7,50${NBSP}€`);
  });

  it('shows no dish at all for an empty menu', async () => {
    apiMode = { kind: 'menu', body: { categories: [] } };
    const page = await fromSite('/');
    expect(page.status).toBe(200);
    expect(page.body).not.toMatch(/class="gericht"/);
    expect(page.body).toContain('Zurzeit stehen keine Gerichte auf der Karte.');
  });

  it('carries the security headers and sets no cookie', async () => {
    expectSecurityHeaders(await fromSite('/'));
  });

  it('serves the brand styles of the presence under its address only', async () => {
    const own = await fromSite('/marke.css');
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toMatch(/^text\/css/);
    expect(own.body).toContain('--marke-akzent: #9c2f1e');
    const other = await get('/marke.css', { host: 'unbekannt.localhost' });
    expect(other.status).toBe(404);
    expect(other.body).toBe('');
  });
});

describe('rendered page duties', () => {
  it.each(['/', '/impressum', '/datenschutz'])(
    '%s carries the duties of every page',
    async (path) => {
      const page = await fromSite(path);
      expect(page.status).toBe(200);
      expectPageDuties(page);
      expectSecurityHeaders(page);
    },
  );

  it.each([
    ['/impressum', 'Impressum'],
    ['/datenschutz', 'Datenschutzerklärung'],
  ])('%s is a recognisable placeholder', async (path, title) => {
    const page = await fromSite(path);
    expect(page.body).toContain(`<h1>${title}</h1>`);
    expect(page.body).toContain('Platzhalter.');
    expect(page.body).toContain('erfundenen Beispiel-Restaurant');
  });

  it('links only stylesheets of the site that carry the security headers', async () => {
    const page = await fromSite('/');
    const links = [...page.body.matchAll(/<link\b[^>]*\shref="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toEqual(['/bausteine.css', '/marke.css']);
    const css = await fromSite('/bausteine.css');
    expect(css.status).toBe(200);
    expect(css.headers['content-type']).toMatch(/^text\/css/);
    expect(css.body).toContain('.sprungmarke');
    expectSecurityHeaders(css);
    expectSecurityHeaders(await fromSite('/marke.css'));
  });

  it('gives the neutral page the shared styles but no brand', async () => {
    const page = await get('/', { host: 'unbekannt.localhost' });
    const links = [...page.body.matchAll(/<link\b[^>]*\shref="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toEqual(['/bausteine.css']);
  });
});

describe('rendered neutral page', () => {
  const MARKER = 'LECK-MARKE-7f3a';

  async function neutral(): Promise<Fetched> {
    const page = await get('/', { host: 'unbekannt.localhost' });
    expect(page.status).toBe(404);
    return page;
  }

  it('answers an unknown host with 404 without echoing it and without asking the API', async () => {
    const page = await get('/', { host: 'unbekannt-sonderzeichen.localhost' });
    expect(page.status).toBe(404);
    expect(page.body).not.toContain('unbekannt-sonderzeichen');
    expect(page.body).toContain('Diese Seite ist gerade nicht verfügbar');
    expect(apiHosts).toEqual([]);
    expectPageDuties(page);
    expectSecurityHeaders(page);
  });

  it('offers a plain way back to the start page', async () => {
    const page = await neutral();
    expect(page.body).toMatch(/<a href="\/">Zur Startseite<\/a>/);
  });

  it.each([
    ['an invalid host', { host: '127.0.0.1' }],
    ['a host with a user part', { host: 'gast@beispiel-lumen.localhost' }],
  ])('answers %s with the same page', async (_case, headers) => {
    const page = await get('/', headers);
    expect(page.status).toBe(404);
    expect(page.body).toBe((await neutral()).body);
  });

  it('answers a host the API does not know with the same page and 404', async () => {
    apiMode = { kind: 'status', status: 404 };
    const page = await fromSite('/');
    expect(page.status).toBe(404);
    expect(page.body).toBe((await neutral()).body);
    expect(page.body).not.toContain(SITE_HOST);
  });

  it('answers a failing API with the same page and 502', async () => {
    apiMode = { kind: 'status', status: 500 };
    const page = await fromSite('/');
    expect(page.status).toBe(502);
    expect(page.body).toBe((await neutral()).body);
  });

  it('draws nothing of an answer that breaks the schema', async () => {
    apiMode = { kind: 'menu', body: { ...structuredClone(TEST_MENU), tenant_id: MARKER } };
    const page = await fromSite('/');
    expect(page.status).toBe(502);
    expect(page.body).toBe((await neutral()).body);
    expect(page.body).not.toContain(MARKER);
    expect(page.body).not.toContain('Pizza Probelauf');
  });

  it('draws nothing of an answer that is not JSON', async () => {
    apiMode = { kind: 'raw', body: `<html>${MARKER}</html>` };
    const page = await fromSite('/');
    expect(page.status).toBe(502);
    expect(page.body).not.toContain(MARKER);
  });

  it('answers an unknown path with the same page and 404', async () => {
    const page = await fromSite('/gibt-es-nicht');
    expect(page.status).toBe(404);
    expect(page.body).toBe((await neutral()).body);
    expectSecurityHeaders(page);
  });

  it('serves the legal pages only under the address of a presence', async () => {
    const page = await get('/impressum', { host: 'unbekannt.localhost' });
    expect(page.status).toBe(404);
    expect(page.body).toBe((await neutral()).body);
  });

  it('never writes the host name into its output', () => {
    expect(siteOutput).not.toContain('beispiel-lumen');
    expect(siteOutput).not.toContain('unbekannt');
    expect(siteOutput).not.toContain(MARKER);
  });
});

describe('built-in routes of Astro', () => {
  // Der Bau bringt eigene Wege mit (Bilder, Server-Inseln). Die Website nutzt keinen; sie liefern nichts aus und tragen
  // dieselben Kopfzeilen.
  it.each(['/_image?href=%2Fbild.png&w=10&h=10&f=png', '/_server-islands/insel'])(
    '%s serves nothing and carries the security headers',
    async (path) => {
      const page = await fromSite(path);
      expect(page.status).toBeGreaterThanOrEqual(400);
      expectSecurityHeaders(page);
    },
  );
});

describe('X-Forwarded-Host', () => {
  it('does not turn an unknown host into a presence', async () => {
    const page = await get('/', { host: 'unbekannt.localhost', 'x-forwarded-host': SITE_HOST });
    expect(page.status).toBe(404);
    expect(apiHosts).toEqual([]);
  });

  it('does not change the host a presence is chosen and asked by', async () => {
    const page = await fromSite('/', { 'x-forwarded-host': 'unbekannt.localhost' });
    expect(page.status).toBe(200);
    expect(page.body).toContain('Pizza Probelauf (erfunden)');
    expect(apiHosts).toEqual([SITE_HOST]);
  });
});

describe('start of the built server', () => {
  it('refuses to start without a valid API address and names only the field', async ({
    signal,
  }) => {
    const run = await runNode([join(outDir, 'server', 'entry.mjs')], {
      cwd: appRoot,
      env: {
        ...baseEnv(),
        HOST: '127.0.0.1',
        PORT: '0',
        FLOVU_SITE_API_URL: 'ftp://geheim.invalid',
      },
      signal,
    });
    expect(run.status).not.toBe(0);
    const output = `${run.stdout}${run.stderr}`;
    expect(output).toContain('FLOVU_SITE_API_URL');
    expect(output).not.toContain('geheim.invalid');
  });
});
