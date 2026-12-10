import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Die Betreiber-App ist keine PWA (ADR 0071): kein Service Worker, kein Manifest, kein Plugin dafür. Eine
// zwischengespeicherte Hülle könnte eine beendete Sitzung überdauern, und unter dem Betreiber-Namen darf nichts
// registriert werden, das sich in den Browser einnistet. Geprüft werden Paket, Bau-Einstellung, Seite und Quellen;
// was der Bau tatsächlich erzeugt, prüft build-output.test.ts.

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const read = (file: string): string => readFileSync(join(appRoot, file), 'utf8');

const PWA_PACKAGES = /^(?:vite-plugin-pwa|workbox-.+|@vite-pwa\/.+)$/;
const SERVICE_WORKER_USE = /serviceWorker|virtual:pwa-register|registerSW|workbox/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(?:ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe('operator app without service worker', () => {
  it('has no PWA package among its dependencies', () => {
    const manifest: unknown = JSON.parse(read('package.json'));
    if (typeof manifest !== 'object' || manifest === null) throw new Error('package.json leer');
    const names = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
      .flatMap((field) => {
        const deps: unknown = Reflect.get(manifest, field);
        return typeof deps === 'object' && deps !== null ? Object.keys(deps) : [];
      })
      .filter((name) => PWA_PACKAGES.test(name));
    expect(names).toEqual([]);
  });

  it('does not use a PWA plugin in its build configuration', () => {
    const config = read('vite.config.ts');
    expect(config).not.toMatch(/vite-plugin-pwa|VitePWA|workbox/);
  });

  it('has a page that links no web app manifest and runs no inline script', () => {
    expect(existsSync(join(appRoot, 'index.html')), 'index.html fehlt').toBe(true);
    const html = read('index.html');
    expect(html).not.toMatch(/<link[^>]+rel=["']?manifest/i);
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      expect(match[1] ?? '', 'Skript ohne src').toMatch(/\bsrc\s*=/);
      expect((match[2] ?? '').trim()).toBe('');
    }
  });

  it('registers no service worker anywhere in its sources', () => {
    const files = sourceFiles(join(appRoot, 'src'));
    // Ohne Quellen liefe die Prüfung leer und wäre grundlos grün.
    expect(
      files.some((file) => /main\.tsx$/.test(file)),
      'src/main.tsx fehlt',
    ).toBe(true);
    const offenders = files.filter((file) => SERVICE_WORKER_USE.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('ships no service worker or manifest file from its public folder', () => {
    const publicDir = join(appRoot, 'public');
    const files = existsSync(publicDir) ? readdirSync(publicDir, { recursive: true }) : [];
    const offenders = files
      .map(String)
      .filter((file) =>
        /(?:^|[\\/])(?:sw\.js|workbox-[^\\/]*\.js|manifest\.webmanifest)$/.test(file),
      );
    expect(offenders).toEqual([]);
  });
});
