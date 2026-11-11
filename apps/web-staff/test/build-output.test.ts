import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Schritt 5 / Regel 8: "kein Inline-Skript" und "nichts Fremdes/Geheimes im Build" wurden bisher nur an
// Quelle und Konfiguration geprueft (pwa.test.ts, fonts.test.ts). Dieser Test baut die App WIRKLICH
// (vite build ueber die Programmier-Schnittstelle mit der App-Vite-Config) in einen Wegwerf-Ordner und
// prueft das Ergebnis — so faellt auch auf, was erst der Bundler erzeugt (Inline-Polyfill, Sourcemap mit
// Pfad, eingebettete Google-Fonts-URL). Die strenge CSP (ADR 0035) baut darauf; dieser Test ist ihr Netz.

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = resolve(appRoot, '..', '..');
// Erkennbar erfundene Fassung für diesen Bau.
const BUILT_VERSION = 'bautest-0815';

// Nur Text-Dateien inhaltlich durchsuchen; woff2/png/ico sind binaer und tragen die gesuchten
// ASCII-Zeichenketten nicht sinnvoll.
const TEXT_EXT = new Set([
  '.html',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.json',
  '.webmanifest',
  '.map',
  '.svg',
  '.txt',
]);

function walk(dir: string): readonly string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function extOf(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot === -1 ? '' : file.slice(dot).toLowerCase();
}

describe('vite build output', () => {
  let outDir = '';
  let files: readonly string[] = [];
  let relFiles: readonly string[] = [];
  let textContents: ReadonlyArray<readonly [string, string]> = [];

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'fluvo-web-staff-build-'));
    // Wie `pnpm build` in Produktion bauen: so wird genau das geprueft, was ausgeliefert wird. vitest
    // setzt NODE_ENV='test'; das zwingt vite/React sonst in den Dev-Modus (React-Dev-Build, eingebettete
    // absolute Pfade) und der Test wuerde Build-Artefakte pruefen, die es im Versand nie gibt. Darum
    // NODE_ENV fuer den Bau auf 'production' setzen und danach den vorigen Wert wiederherstellen.
    const previousNodeEnv = process.env.NODE_ENV;
    const previousVersion = process.env.FLUVO_APP_VERSION;
    process.env.NODE_ENV = 'production';
    process.env.FLUVO_APP_VERSION = BUILT_VERSION;
    try {
      await build({
        root: appRoot,
        configFile: join(appRoot, 'vite.config.ts'),
        mode: 'production',
        logLevel: 'silent',
        build: { outDir, emptyOutDir: true },
      });
    } finally {
      process.env.NODE_ENV = previousNodeEnv;
      if (previousVersion === undefined) delete process.env.FLUVO_APP_VERSION;
      else process.env.FLUVO_APP_VERSION = previousVersion;
    }
    files = walk(outDir);
    relFiles = files.map((f) => f.slice(outDir.length + 1).replaceAll('\\', '/'));
    textContents = files
      .filter((f) => TEXT_EXT.has(extOf(f)))
      .map(
        (f) => [f.slice(outDir.length + 1).replaceAll('\\', '/'), readFileSync(f, 'utf8')] as const,
      );
  }, 120000);

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it('index.html enthaelt kein <script> ohne src (auch keine Inline-Module/Polyfills)', () => {
    const indexFile = files.find((f) => f.endsWith('index.html'));
    expect(indexFile, 'index.html fehlt im Build').toBeDefined();
    if (indexFile === undefined) throw new Error('index.html fehlt im Build');
    const html = readFileSync(indexFile, 'utf8');
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const attrs = match[1] ?? '';
      const body = match[2] ?? '';
      expect(
        /\bsrc\s*=/.test(attrs),
        `Inline-<script> ohne src gefunden: ${match[0].slice(0, 120)}`,
      ).toBe(true);
      expect(body.trim(), `Skript-Inhalt direkt im HTML: ${body.slice(0, 120)}`).toBe('');
    }
  });

  // ADR 0035 D6: Die CSP traegt kein `style-src 'unsafe-inline'`. Darum darf die gebaute
  // index.html weder ein <style>-Element noch `style=`-Attribute enthalten — sonst blockte der Browser
  // sie und die Oberflaeche braeche. Stylesheets kommen ausschliesslich als verlinkte CSS-Dateien.
  it('index.html enthaelt kein <style>-Element und keine style=-Attribute', () => {
    const indexFile = files.find((f) => f.endsWith('index.html'));
    expect(indexFile, 'index.html fehlt im Build').toBeDefined();
    if (indexFile === undefined) throw new Error('index.html fehlt im Build');
    const html = readFileSync(indexFile, 'utf8');
    expect(/<style\b/i.test(html), 'Inline-<style> im HTML gefunden').toBe(false);
    expect(/\sstyle\s*=/i.test(html), 'style=-Attribut im HTML gefunden').toBe(false);
  });

  it('keine Datei im Build verweist auf Google Fonts', () => {
    // Ohne Textdateien liefe die Schleife leer und der Test waere grundlos gruen.
    expect(textContents.length).toBeGreaterThan(0);
    for (const [rel, text] of textContents) {
      expect(text, `${rel} enthaelt fonts.googleapis.com`).not.toMatch(/fonts\.googleapis\.com/);
      expect(text, `${rel} enthaelt fonts.gstatic.com`).not.toMatch(/fonts\.gstatic\.com/);
    }
  });

  it('keine Datei im Build enthaelt docs/konzept oder einen absoluten Pfad des Rechners', () => {
    const repoForward = repoRoot.replaceAll('\\', '/');
    const repoBack = repoRoot.replaceAll('/', '\\');
    expect(textContents.length).toBeGreaterThan(0);
    for (const [rel, text] of textContents) {
      expect(text, `${rel} enthaelt docs/konzept`).not.toMatch(/docs[\\/]konzept/);
      expect(text, `${rel} enthaelt den absoluten Repo-Pfad`).not.toContain(repoForward);
      expect(text, `${rel} enthaelt den absoluten Repo-Pfad`).not.toContain(repoBack);
    }
  });

  it('traegt die beim Bauen gesetzte Fassung im Bündel', () => {
    const scripts = textContents.filter(
      ([rel]) => rel.startsWith('assets/') && rel.endsWith('.js'),
    );
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.some(([, text]) => text.includes(BUILT_VERSION))).toBe(true);
  });

  // Die Übernahme einer neuen Fassung (pwa/app-update.ts) baut auf genau diesem Verhalten: eine neue Fassung
  // wartet, bis die App sie im Leerlauf ruft, und die Seite gehört ihr erst nach dem Neuladen.
  it('der Service Worker wartet auf SKIP_WAITING und übernimmt offene Seiten nicht von selbst', () => {
    const sw = textContents.find(([rel]) => rel === 'sw.js')?.[1] ?? '';
    expect(sw).toMatch(/"SKIP_WAITING"===\w+\.data\.type&&self\.skipWaiting\(\)/);
    expect(sw.match(/skipWaiting\(\)/g)).toHaveLength(1);
    expect(sw).not.toMatch(/clients\.claim|clientsClaim/);
  });

  it('Service Worker und Manifest liegen im Build', () => {
    expect(relFiles, 'sw.js fehlt').toContain('sw.js');
    expect(
      relFiles.some((f) => f.endsWith('.webmanifest')),
      'Manifest (*.webmanifest) fehlt',
    ).toBe(true);
  });
});
