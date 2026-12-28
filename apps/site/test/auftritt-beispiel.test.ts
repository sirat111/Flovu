import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAuftrittRegistry } from '../src/lib/auftritt.js';
import { checkAuftrittSource } from '../src/lib/auftritt-contract.js';
import { checkAuftritteFolder } from '../src/lib/auftritte-folder.js';
import { contrastRatio, relativeLuminance } from '../src/lib/contrast.js';
import { importsOf } from './astro-imports.js';
import { diskFolder, folderNames } from './auftritte-disk.js';
import {
  BRAND_COLOURS,
  brandColoursOf,
  CONTRAST_PAIRS,
  type BrandColour,
} from './fixtures/auftritt.js';

// Die erfundenen Beispiel-Auftritte im öffentlichen Repo: Jeder trägt die Pflicht-Plätze und zeigt die Karte nur über
// die gemeinsamen Bausteine. In ihrem Code steht kein Gericht und kein Preis (ADR 0077 Punkte 2 und 3); was flovu
// weiß, kommt aus flovu. Stile stehen nur in `marke.css`, die nur unter der Adresse des Auftritts ausgeliefert wird.
// Der Vertrag läuft über jeden Ordner der Beispiele; über einen anderen Ordner (ADR 0078 Punkt 3) prüft ihn der Bau.

const auftritteDir = fileURLToPath(new URL('../auftritte/', import.meta.url));
const keys = folderNames(auftritteDir);
const read = (key: string, name: string): string =>
  readFileSync(join(auftritteDir, key, name), 'utf8');

async function manifestOf(key: string): Promise<unknown> {
  const module: unknown = await import(pathToFileURL(join(auftritteDir, key, 'auftritt.ts')).href);
  return typeof module === 'object' && module !== null && 'auftritt' in module
    ? module.auftritt
    : undefined;
}

// Spuren einer eigenen Karte im Code: Geldbeträge, Währung, Feldnamen der Karte.
const MENU_TRACES = [
  /\d+,\d{2}\b/,
  /€|\bEUR\b|\bEuro\b/i,
  /cents?\b/i,
  /\bprice|preis/i,
  /\ballergen/i,
  /\bvariants?\b|\bcategories\b|\bitems\b/,
];

// Kommentare erklären, sie zeigen nichts an; geprüft wird, was gebaut und gezeichnet wird. In diesen Dateien steht kein
// `//` außerhalb eines Kommentars (keine Adresse mit Schema).
function withoutComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\/[^\n]*/g, '');
}

describe('example presences', () => {
  it('are exactly the two invented examples', () => {
    expect(keys).toEqual(['beispiel-funke', 'beispiel-lumen']);
  });

  it('pass the check the build runs over their folder', async () => {
    expect(await checkAuftritteFolder(diskFolder(auftritteDir))).toEqual({
      ok: true,
      keys: ['beispiel-funke', 'beispiel-lumen'],
    });
  });
});

describe.each(keys)('example presence %s', (key) => {
  const files = readdirSync(join(auftritteDir, key));

  it('has exactly the files of a presence', () => {
    expect([...files].sort()).toEqual(['Startseite.astro', 'auftritt.ts', 'marke.css']);
  });

  it('declares a valid manifest under its preview address, with a brand marked as invented', async () => {
    const registry = createAuftrittRegistry([
      { key, manifest: await manifestOf(key), startseite: null, markeCss: read(key, 'marke.css') },
    ]);
    const chosen = registry.select(`${key}.localhost`);
    expect(chosen?.key).toBe(key);
    expect(chosen?.brandName).toMatch(/Beispiel|erfunden/);
  });

  it('keeps the contract of a presence', () => {
    expect(
      checkAuftrittSource({
        key,
        files,
        manifestSource: read(key, 'auftritt.ts'),
        startseite: read(key, 'Startseite.astro'),
        markeCss: read(key, 'marke.css'),
      }),
    ).toEqual([]);
  });

  it('builds its start page from the shared page frame and the shared menu', () => {
    const page = read(key, 'Startseite.astro');
    const imports = importsOf(page);
    expect(imports).toContain('@bausteine/Seite.astro');
    expect(imports).toContain('@bausteine/Speisekarte.astro');
    const template = withoutComments(page.replace(/^\s*---[\s\S]*?\n---/, ''));
    expect(template).toMatch(/<Seite\b/);
    expect(template).toMatch(/<Speisekarte\b/);
  });

  it('keeps styles in marke.css and has no script', () => {
    const page = read(key, 'Startseite.astro');
    expect(page).not.toMatch(/<style\b/i);
    expect(page).not.toMatch(/<script\b/i);
    expect(page).not.toMatch(/\sstyle\s*=/i);
  });

  it('sets every brand colour as a six-digit hex value', () => {
    expect(Object.keys(brandColoursOf(read(key, 'marke.css'))).sort()).toEqual(
      [...BRAND_COLOURS].sort(),
    );
  });

  it.each(CONTRAST_PAIRS.map((pair) => [pair.foreground, pair.background, pair.min] as const))(
    'has enough contrast for %s on %s (at least %d:1)',
    (foreground, background, min) => {
      const colours = brandColoursOf(read(key, 'marke.css'));
      const fg = colours[foreground];
      const bg = colours[background];
      expect(fg).toBeDefined();
      expect(bg).toBeDefined();
      if (fg === undefined || bg === undefined) return;
      expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(min);
    },
  );

  it.each(['Startseite.astro', 'auftritt.ts', 'marke.css'])(
    'holds no dish, price or allergen of its own in %s',
    (name) => {
      const text = withoutComments(read(key, name));
      for (const trace of MENU_TRACES) expect(text, String(trace)).not.toMatch(trace);
    },
  );
});

describe('the two examples look different', () => {
  const lumen = (): Partial<Record<BrandColour, string>> =>
    brandColoursOf(read('beispiel-lumen', 'marke.css'));
  const funke = (): Partial<Record<BrandColour, string>> =>
    brandColoursOf(read('beispiel-funke', 'marke.css'));

  function luminance(colours: Partial<Record<BrandColour, string>>, name: BrandColour): number {
    const value = colours[name];
    if (value === undefined) throw new Error(`${name} fehlt`);
    return relativeLuminance(value);
  }

  it('names the grill house as an invented example under its own preview address', async () => {
    const registry = createAuftrittRegistry([
      {
        key: 'beispiel-funke',
        manifest: await manifestOf('beispiel-funke'),
        startseite: null,
        markeCss: read('beispiel-funke', 'marke.css'),
      },
    ]);
    expect(registry.select('beispiel-funke.localhost')?.brandName).toBe(
      'Grillhaus Funke (Beispiel)',
    );
  });

  it('puts light text on a dark ground for the grill house', () => {
    const colours = funke();
    expect(luminance(colours, '--marke-grund')).toBeLessThan(luminance(colours, '--marke-text'));
    expect(luminance(colours, '--marke-flaeche')).toBeLessThan(luminance(colours, '--marke-text'));
  });

  it('puts dark text on a light ground for the trattoria', () => {
    const colours = lumen();
    expect(luminance(colours, '--marke-grund')).toBeGreaterThan(luminance(colours, '--marke-text'));
  });

  it('gives each presence a ground, text and accent colour of its own', () => {
    const a = lumen();
    const b = funke();
    for (const name of ['--marke-grund', '--marke-text', '--marke-akzent'] as const) {
      expect(b[name], name).toBeDefined();
      expect(b[name], name).not.toBe(a[name]);
    }
  });
});
