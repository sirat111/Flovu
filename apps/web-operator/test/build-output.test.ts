import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Baut die Betreiber-App wirklich (wie `pnpm build`) in einen Wegwerf-Ordner und prüft das Ergebnis: Was der
// Bundler erzeugt, sieht eine Prüfung der Quellen nicht. Unter dem Betreiber-Namen wird genau dieser Ordner
// ausgeliefert; ein Service Worker oder ein Manifest darin wäre eine PWA durch die Hintertür (ADR 0071).

const appRoot = fileURLToPath(new URL('..', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

describe('build output of the operator app', () => {
  let outDir = '';
  let relFiles: readonly string[] = [];
  let indexHtml = '';

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'flovu-web-operator-build-'));
    // Wie in Produktion bauen; Vitest setzt NODE_ENV=test und zwänge Vite sonst in den Entwicklungsbau.
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await build({
        root: appRoot,
        configFile: join(appRoot, 'vite.config.ts'),
        mode: 'production',
        logLevel: 'silent',
        build: { outDir, emptyOutDir: true },
      });
    } finally {
      // Eine Zuweisung von `undefined` hinterließe den Text "undefined" in der Umgebung.
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
    relFiles = walk(outDir).map((f) => f.slice(outDir.length + 1).replaceAll('\\', '/'));
    indexHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
  }, 120_000);

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it('produces a page and its bundles', () => {
    expect(relFiles).toContain('index.html');
    expect(relFiles.some((file) => /^assets\/[^/]+\.js$/.test(file))).toBe(true);
  });

  it('contains no service worker, no workbox runtime and no web app manifest', () => {
    const offenders = relFiles.filter((file) =>
      /(?:^|\/)(?:sw\.js|workbox-[^/]*\.js|manifest\.webmanifest|registerSW\.js)$/.test(file),
    );
    expect(offenders).toEqual([]);
  });

  it('registers no service worker from any bundle', () => {
    const scripts = relFiles.filter((file) => file.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
    for (const file of scripts) {
      const text = readFileSync(join(outDir, file), 'utf8');
      expect(text, file).not.toMatch(/serviceWorker\s*\.\s*register/);
    }
  });

  it('carries only the operator session schemas, not the whole schema package', () => {
    // `validate_address` ist ein Werkzeugname der Telefon-KI aus @fluvo/schemas; im Bündel hieße das, dass der
    // Wurzel-Einstieg mit allen Schemas mitgebaut wurde.
    const scripts = relFiles.filter((file) => file.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
    for (const file of scripts) {
      const text = readFileSync(join(outDir, file), 'utf8');
      expect(text, file).toContain('signed_in');
      expect(text, file).not.toContain('validate_address');
    }
  });

  it('has no inline script and no inline style in the page (strict CSP)', () => {
    for (const match of indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      expect(match[1] ?? '', 'Skript ohne src').toMatch(/\bsrc\s*=/);
      expect((match[2] ?? '').trim()).toBe('');
    }
    expect(indexHtml).not.toMatch(/<style\b/i);
    expect(indexHtml).not.toMatch(/\sstyle\s*=/i);
    expect(indexHtml).not.toMatch(/<link[^>]+rel=["']?manifest/i);
  });
});
