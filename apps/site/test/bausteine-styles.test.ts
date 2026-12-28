import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/lib/contrast.js';
import { appRoot } from './astro-run.js';
import { astroFilesIn, importsOf } from './astro-imports.js';
import {
  BRAND_COLOURS,
  brandColoursOf,
  CONTRAST_PAIRS,
  type BrandColour,
} from './fixtures/auftritt.js';

// Gemeinsame Bausteine und Seiten tragen keine eigene Gestaltung und kein Skript. Ein `<style>`-Block, ein
// `style=`-Attribut oder ein Stylesheet-Import würde zu einer gebauten Datei unter `/_astro/`, die der Node-Adapter an
// der Middleware und damit an den Sicherheits-Kopfzeilen vorbei ausliefert; die CSP ließe Inline-Stil ohnehin nicht zu.
// Gestaltung steht in `bausteine.css` und `marke.css`, die die Website selbst ausliefert.

const files = [
  ...astroFilesIn(join(appRoot, 'src', 'bausteine')),
  ...astroFilesIn(join(appRoot, 'src', 'pages')),
];
const cases = files.map((file) => [relative(appRoot, file), file] as const);

describe('shared building blocks and pages', () => {
  it('are found', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it.each(cases)('%s has no style block, style attribute or script', (_name, file) => {
    const text = readFileSync(file, 'utf8');
    expect(text).not.toMatch(/<style\b/i);
    expect(text).not.toMatch(/<script\b/i);
    expect(text).not.toMatch(/\sstyle\s*=/i);
  });

  it.each(cases)('%s imports no stylesheet', (_name, file) => {
    const stylesheets = importsOf(readFileSync(file, 'utf8')).filter((specifier) =>
      /\.(?:css|scss|sass|less)(?:\?.*)?$/.test(specifier),
    );
    expect(stylesheets).toEqual([]);
  });
});

describe('colours of bausteine.css', () => {
  const css = readFileSync(join(appRoot, 'src', 'bausteine', 'bausteine.css'), 'utf8');
  const NOT_COLOURS = new Set(['--marke-schrift', '--marke-schrift-titel', '--marke-rundung']);

  // Die Farbpaare des Vertrags stehen in `test/fixtures/auftritt.ts`. Liest `bausteine.css` eine Markenfarbe, die
  // dort fehlt, prüfte der Vertrag ihren Kontrast nie.
  it('reads exactly the brand colours whose pairs the contract checks', () => {
    const used = new Set(
      [...css.matchAll(/var\((--marke-[a-z-]+)\)/g)].flatMap((m) =>
        m[1] === undefined ? [] : [m[1]],
      ),
    );
    const colours = [...used].filter((name) => !NOT_COLOURS.has(name)).sort();
    const paired = new Set<string>(
      CONTRAST_PAIRS.flatMap((pair) => [pair.foreground, pair.background]),
    );
    expect(colours).toEqual([...BRAND_COLOURS].sort());
    expect(colours.filter((name) => !paired.has(name))).toEqual([]);
  });

  // Setzt eine Regel selbst einen Grund und zeichnet darauf Schrift, Rand oder Rahmen in einer Markenfarbe, steht das
  // Paar fest und muss in der Liste stehen. Einen geerbten Grund zeigt die Datei nicht: Liegt ein Rand auf dem Grund
  // eines umgebenden Elements, findet diese Prüfung das Paar nicht.
  it('pairs every brand colour a rule draws on the ground the same rule sets', () => {
    const isColour = (name: string): name is BrandColour =>
      BRAND_COLOURS.some((colour) => colour === name);
    const drawnOnOwnGround = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\{([^{}]*)\}/g)]
      .map((rule) =>
        (rule[1] ?? '').split(';').flatMap((declaration) => {
          const colon = declaration.indexOf(':');
          if (colon < 0) return [];
          const colours = [...declaration.slice(colon + 1).matchAll(/var\((--marke-[a-z-]+)\)/g)]
            .flatMap((m) => (m[1] === undefined ? [] : [m[1]]))
            .filter(isColour);
          return [{ property: declaration.slice(0, colon).trim(), colours }];
        }),
      )
      .flatMap((declarations) => {
        const coloursOf = (property: RegExp): BrandColour[] =>
          declarations.filter((d) => property.test(d.property)).flatMap((d) => d.colours);
        const grounds = coloursOf(/^background(?:-color)?$/);
        const drawn = coloursOf(/^(?:color|border|outline)/);
        return grounds.flatMap((background) =>
          drawn.map((foreground) => ({ foreground, background })),
        );
      });
    // Die Sprungmarke, die Kategorie-Links, die Gericht-Karte und der Platzhalter der Rechtstexte.
    expect(drawnOnOwnGround.length).toBeGreaterThan(3);
    const unpaired = drawnOnOwnGround
      .filter(
        (drawn) =>
          !CONTRAST_PAIRS.some(
            (pair) => pair.foreground === drawn.foreground && pair.background === drawn.background,
          ),
      )
      .map((drawn) => `${drawn.foreground} auf ${drawn.background}`);
    expect(unpaired).toEqual([]);
  });

  // Ohne Marke (neutrale Fehlseite) gelten die Vorgaben aus `bausteine.css`; auch sie halten die Paare.
  it.each(CONTRAST_PAIRS.map((pair) => [pair.foreground, pair.background, pair.min] as const))(
    'has default colours with enough contrast for %s on %s (at least %d:1)',
    (foreground, background, min) => {
      const defaults = brandColoursOf(css);
      const fg = defaults[foreground];
      const bg = defaults[background];
      expect(fg).toBeDefined();
      expect(bg).toBeDefined();
      if (fg === undefined || bg === undefined) return;
      expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(min);
    },
  );
});
