import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAuftrittRegistry } from '../src/lib/auftritt.js';
import { auftritt } from '../auftritte/beispiel-lumen/auftritt.js';
import { importsOf } from './astro-imports.js';

// Der eine Beispiel-Auftritt: Er trägt die Pflicht-Plätze und zeigt die Karte nur über die gemeinsamen Bausteine. In
// seinem Code steht kein Gericht und kein Preis (ADR 0077 Punkte 2 und 3); was flovu weiß, kommt aus flovu. Stile
// stehen nur in `marke.css`, die nur unter seiner Adresse ausgeliefert wird.

const dir = fileURLToPath(new URL('../auftritte/beispiel-lumen/', import.meta.url));
const files = readdirSync(dir);
const read = (name: string): string => readFileSync(join(dir, name), 'utf8');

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

describe('example presence beispiel-lumen', () => {
  it('has exactly the files of a presence', () => {
    expect([...files].sort()).toEqual(['Startseite.astro', 'auftritt.ts', 'marke.css']);
  });

  it('declares a valid manifest under its preview address', () => {
    const registry = createAuftrittRegistry([
      { key: 'beispiel-lumen', manifest: auftritt, startseite: null, markeCss: read('marke.css') },
    ]);
    expect(registry.select('beispiel-lumen.localhost')?.brandName).toBe(auftritt.brandName);
  });

  it('marks its brand as invented', () => {
    expect(auftritt.brandName).toMatch(/Beispiel|erfunden/);
  });

  it('builds its start page from the shared page frame and the shared menu', () => {
    const imports = importsOf(read('Startseite.astro'));
    expect(imports).toContain('@bausteine/Seite.astro');
    expect(imports).toContain('@bausteine/Speisekarte.astro');
  });

  it('keeps styles in marke.css and has no script', () => {
    const page = read('Startseite.astro');
    expect(page).not.toMatch(/<style\b/i);
    expect(page).not.toMatch(/<script\b/i);
    expect(page).not.toMatch(/\sstyle\s*=/i);
  });

  it('sets its brand values as CSS variables', () => {
    const css = read('marke.css');
    for (const name of ['--marke-grund', '--marke-text', '--marke-akzent', '--marke-fokus']) {
      expect(css).toContain(`${name}:`);
    }
  });

  it.each(['Startseite.astro', 'auftritt.ts', 'marke.css'])(
    'holds no dish, price or allergen of its own in %s',
    (name) => {
      const text = withoutComments(read(name));
      for (const trace of MENU_TRACES) expect(text, String(trace)).not.toMatch(trace);
    },
  );
});
