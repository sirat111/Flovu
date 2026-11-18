import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ManifestOptions } from 'vite-plugin-pwa';
import { describe, expect, it } from 'vitest';
import { pwaOptions } from '../src/pwa/pwa-config';

// Das Manifest ist typisiert als `false | Partial<ManifestOptions>`; hier auf ein Objekt eingrenzen.
function manifestOf(): Partial<ManifestOptions> {
  const m = pwaOptions.manifest;
  if (!m) throw new Error('manifest fehlt');
  return m;
}

// PWA-Grundgeruest: Manifest-Form, Service-Worker-Konfiguration ohne API-Cache und ohne
// Schreib-Warteschlange (ADR 0013), und eine Registrierung in einer eigenen Datei mit Fehler-
// behandlung — ohne vom Plugin eingefuegtes Inline-Skript (damit eine strenge CSP nach ADR 0035 moeglich ist).
const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const indexHtml = fileURLToPath(new URL('../index.html', import.meta.url));
const registerFile = fileURLToPath(new URL('../src/pwa/register.ts', import.meta.url));
// Design-System ist die einzige Quelle der Wahrheit (ADR 0032). Das Manifest (JSON) und das
// <meta theme-color> (HTML) koennen aber keine CSS-Variable referenzieren; sie tragen feste Hex-Werte.
// Dieser Test liest tokens.css NUR und belegt, dass die Literale mit den Tokens uebereinstimmen.
const tokensCss = fileURLToPath(
  new URL('../../../docs/konzept/oberflaechen/design-system/tokens.css', import.meta.url),
);

// Wert eines Tokens aus dem hellen :root-Block (nicht aus den dunklen :root[...]-Bloecken) lesen.
function lightTokenValue(name: string): string {
  const css = readFileSync(tokensCss, 'utf8');
  // ":root {" trifft nur den hellen Basisblock; ":root[data-theme='dark']" hat nach :root ein "[".
  const rootBlock = css.match(/:root\s*\{([\s\S]*?)\}/);
  if (!rootBlock?.[1]) throw new Error(':root-Block nicht gefunden');
  const m = rootBlock[1].match(new RegExp(`--${name}\\s*:\\s*([^;]+);`));
  if (!m?.[1]) throw new Error(`Token --${name} nicht gefunden`);
  return m[1].trim().toLowerCase();
}

function metaThemeColor(): string {
  const html = readFileSync(indexHtml, 'utf8');
  const m = html.match(/<meta\s+name="theme-color"\s+content="([^"]+)"/i);
  if (!m?.[1]) throw new Error('<meta name="theme-color"> nicht gefunden');
  return m[1].trim().toLowerCase();
}

describe('PWA manifest', () => {
  it('traegt Name flovu, Sprache de und eigenstaendige Anzeige', () => {
    const manifest = manifestOf();
    expect(manifest.name).toBe('flovu');
    expect(manifest.lang).toBe('de');
    expect(manifest.display).toBe('standalone');
  });

  it('zeigt unter dem Symbol auf dem Tablet den Kurznamen flovu und beschreibt die App als flovu Annahme', () => {
    const manifest = manifestOf();
    expect(manifest.short_name).toBe('flovu');
    expect(manifest.description).toBe('flovu Annahme');
  });

  it('hat Symbole 192 und 512 inkl. maskable, und die Dateien liegen vor', () => {
    const icons = manifestOf().icons ?? [];
    expect(icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(icons.some((i) => i.sizes === '512x512')).toBe(true);
    expect(icons.some((i) => String(i.purpose ?? '').includes('maskable'))).toBe(true);
    for (const icon of icons) {
      expect(existsSync(`${publicDir}/${icon.src}`), `fehlt: ${icon.src}`).toBe(true);
    }
  });
});

describe('PWA service worker', () => {
  it('cacht nur die App-Huelle: keine runtimeCaching-Regel (keine API-Antworten, keine Outbox)', () => {
    // Ohne runtimeCaching landet keine API-Antwort im Cache; die Schreib-Warteschlange ruht (ADR 0013).
    const workbox = pwaOptions.workbox ?? {};
    expect('runtimeCaching' in workbox ? workbox.runtimeCaching : undefined).toBeUndefined();
  });

  it('haelt die API aus dem Navigations-Fallback heraus', () => {
    const denylist = pwaOptions.workbox?.navigateFallbackDenylist ?? [];
    expect(denylist.some((re) => re.test('/api/orders'))).toBe(true);
  });
});

describe('PWA registration', () => {
  it('laesst das Plugin kein (Inline-)Skript einfuegen', () => {
    expect(pwaOptions.injectRegister).toBe(false);
  });

  it('index.html enthaelt kein Inline-Skript (nur externe Skripte mit src)', () => {
    const html = readFileSync(indexHtml, 'utf8');
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      expect(m[2]?.trim()).toBe(''); // kein Skriptinhalt direkt im HTML
    }
  });

  it('registriert den Service Worker in einer eigenen Datei mit Fehlerbehandlung', () => {
    expect(existsSync(registerFile)).toBe(true);
    const src = readFileSync(registerFile, 'utf8');
    // Registriert einen Service Worker ...
    expect(src).toMatch(/serviceWorker\.register\(/);
    // ... und meldet einen Fehler, statt ihn zu verschlucken (kein leeres catch).
    expect(src).toMatch(/\.catch\(/);
    expect(src).toMatch(/console\.(?:error|warn)\(/);
  });
});

describe('PWA Markenfarben stimmen mit den Tokens ueberein', () => {
  it('manifest.theme_color entspricht --brand-teal aus tokens.css', () => {
    const manifest = manifestOf();
    expect(String(manifest.theme_color).toLowerCase()).toBe(lightTokenValue('brand-teal'));
  });

  it('manifest.background_color entspricht dem hellen --color-bg aus tokens.css', () => {
    const manifest = manifestOf();
    expect(String(manifest.background_color).toLowerCase()).toBe(lightTokenValue('color-bg'));
  });

  it('<meta name="theme-color"> in index.html entspricht --brand-teal aus tokens.css', () => {
    expect(metaThemeColor()).toBe(lightTokenValue('brand-teal'));
  });
});
