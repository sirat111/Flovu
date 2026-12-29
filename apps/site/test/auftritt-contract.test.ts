import { describe, expect, it } from 'vitest';
import { ALLERGEN_LABELS_DE } from '@fluvo/schemas';
import { PublicMenuSchema } from '@fluvo/schemas/site';
import {
  checkAuftrittSource,
  checkRenderedStartseite,
  type AuftrittSourceTexts,
  type ContractViolation,
} from '../src/lib/auftritt-contract.js';
import {
  CONTRAST_PAIRS,
  GOOD_MANIFEST_SOURCE,
  GOOD_PALETTE,
  markeCss,
  startseite,
  type Palette,
} from './fixtures/auftritt.js';
import { EMPTY_TEST_MENU, TEST_MENU } from './fixtures/menu.js';

// Der Vertrag eines Auftritts (ADR 0077 Punkt 3): was jeder Auftritt tragen muss und was er nie selbst tun darf. Er
// prüft den Quelltext eines Auftritts und die Startseite, die der gebaute Server unter seiner Adresse ausliefert. Jede
// Regel hat hier eine Gegenprobe, an der sie anschlägt, und den Gut-Fall, der durchgeht; so zeigt sich, dass der
// Vertrag rot wird, wenn ein Pflichtteil fehlt. Alles ist erfunden; Meldungen nennen den Ordner und die Regel, nie
// eine Adresse.

const KEY = 'beispiel-probe';
const HOST = 'beispiel-probe.localhost';
const NBSP = '\u00a0';

// Dunkler Grund mit heller Schrift, alle Paare mit Abstand über der Grenze.
const DARK_PALETTE: Palette = {
  '--marke-grund': '#101418',
  '--marke-flaeche': '#1c232b',
  '--marke-text': '#f2f5f7',
  '--marke-gedaempft': '#c3ccd4',
  '--marke-akzent': '#7fd1ff',
  '--marke-akzent-text': '#06131c',
  '--marke-linie': '#8796a3',
  '--marke-fokus': '#ffe27a',
};

const rulesOf = (violations: readonly ContractViolation[]): string[] =>
  [...new Set(violations.map((v) => v.rule))].sort();

function source(overrides: Partial<AuftrittSourceTexts> = {}): AuftrittSourceTexts {
  return {
    key: KEY,
    files: ['auftritt.ts', 'Startseite.astro', 'marke.css'],
    manifestSource: GOOD_MANIFEST_SOURCE,
    startseite: startseite(),
    markeCss: markeCss(),
    ...overrides,
  };
}

const sourceRules = (overrides: Partial<AuftrittSourceTexts>): string[] =>
  rulesOf(checkAuftrittSource(source(overrides)));

describe('checkAuftrittSource', () => {
  it('accepts a presence that keeps every rule', () => {
    expect(checkAuftrittSource(source())).toEqual([]);
  });

  it('names the folder and the rule, never an address', () => {
    const violations = checkAuftrittSource(source({ files: ['auftritt.ts', 'Startseite.astro'] }));
    expect(violations.length).toBeGreaterThan(0);
    for (const violation of violations) {
      expect(violation.message).toContain(KEY);
      expect(violation.message).not.toContain(HOST);
    }
  });

  describe('files', () => {
    it('refuses a presence with a file beyond the three', () => {
      const files = ['auftritt.ts', 'Startseite.astro', 'marke.css', 'notizen.txt'];
      expect(sourceRules({ files })).toEqual(['files']);
    });

    it('refuses a presence without marke.css', () => {
      expect(sourceRules({ files: ['auftritt.ts', 'Startseite.astro'] })).toContain('files');
    });
  });

  describe('shared page frame and shared menu', () => {
    const WITHOUT_FRAME_IMPORT = [
      "import Kopf from '@bausteine/Kopf.astro';",
      "import Speisekarte from '@bausteine/Speisekarte.astro';",
      "import type { StartseiteProps } from '@bausteine/startseite.js';",
    ].join('\n');
    const BODY_WITHOUT_FRAME = [
      '<Kopf brandName={auftritt.brandName} />',
      '<h1>{auftritt.brandName}</h1>',
      '<Speisekarte view={view} />',
    ].join('\n');

    it('refuses a start page without the shared page frame', () => {
      const page = startseite({ imports: WITHOUT_FRAME_IMPORT, body: BODY_WITHOUT_FRAME });
      expect(sourceRules({ startseite: page })).toEqual(['uses-page-frame']);
    });

    it('refuses a start page that imports the page frame but does not use it', () => {
      expect(sourceRules({ startseite: startseite({ body: BODY_WITHOUT_FRAME }) })).toEqual([
        'uses-page-frame',
      ]);
    });

    it('refuses a start page that imports the menu but does not use it', () => {
      const body = [
        '<Seite title="Probeküche" marke={true}>',
        '  <h1>{auftritt.brandName}</h1>',
        '</Seite>',
      ].join('\n');
      expect(sourceRules({ startseite: startseite({ body }) })).toEqual(['uses-menu']);
    });

    it('does not count a menu that stands only in a comment', () => {
      const body = [
        '<Seite title="Probeküche" marke={true}>',
        '  <h1>{auftritt.brandName}</h1>',
        '  <!-- <Speisekarte view={view} /> -->',
        '</Seite>',
      ].join('\n');
      expect(sourceRules({ startseite: startseite({ body }) })).toEqual(['uses-menu']);
    });

    it('refuses a start page without any import of the menu', () => {
      const imports = [
        "import Seite from '@bausteine/Seite.astro';",
        "import type { StartseiteProps } from '@bausteine/startseite.js';",
      ].join('\n');
      const body = ['<Seite title="Probeküche" marke={true}>', '  <h1>Probe</h1>', '</Seite>'].join(
        '\n',
      );
      expect(sourceRules({ startseite: startseite({ imports, body }) })).toEqual(['uses-menu']);
    });

    it('accepts the shared parts under names of its own', () => {
      const imports = [
        "import Rahmen from '@bausteine/Seite.astro';",
        "import Karte from '@bausteine/Speisekarte.astro';",
        "import type { StartseiteProps } from '@bausteine/startseite.js';",
      ].join('\n');
      const body = [
        '<Rahmen title="Probeküche" marke={true}>',
        '  <h1>{auftritt.brandName}</h1>',
        '  <Karte view={view} />',
        '</Rahmen>',
      ].join('\n');
      expect(checkAuftrittSource(source({ startseite: startseite({ imports, body }) }))).toEqual(
        [],
      );
    });
  });

  describe('no style or script of its own in the start page', () => {
    // Gestaltung, die nicht über `/marke.css` läuft, liefert der Server als gebaute Datei unter `/_astro/` aus, an der
    // Middleware und damit an den Sicherheits-Kopfzeilen vorbei.
    const withBody = (extra: string): string =>
      startseite({
        body: [
          '<Seite title="Probeküche" marke={true}>',
          '  <h1>{auftritt.brandName}</h1>',
          `  ${extra}`,
          '  <Speisekarte view={view} />',
          '</Seite>',
        ].join('\n'),
      });

    it.each([
      ['a style block', '<style>h1 { letter-spacing: 0.1em; }</style>'],
      ['a global style block', '<style is:global>h1 { letter-spacing: 0.1em; }</style>'],
      ['a script', '<script>document.title = "x";</script>'],
      ['a style attribute', '<p style="letter-spacing: 0.1em">Willkommen</p>'],
    ])('refuses %s', (_case, extra) => {
      expect(sourceRules({ startseite: withBody(extra) })).toEqual(['no-own-style-or-script']);
    });

    it('refuses a stylesheet imported in the frontmatter', () => {
      const imports = [
        "import Seite from '@bausteine/Seite.astro';",
        "import Speisekarte from '@bausteine/Speisekarte.astro';",
        "import '@bausteine/bausteine.css';",
        "import type { StartseiteProps } from '@bausteine/startseite.js';",
      ].join('\n');
      const body = [
        '<Seite title="Probeküche" marke={true}>',
        '  <h1>{auftritt.brandName}</h1>',
        '  <Speisekarte view={view} />',
        '</Seite>',
      ].join('\n');
      expect(sourceRules({ startseite: startseite({ imports, body }) })).toEqual([
        'no-own-style-or-script',
      ]);
    });
  });

  describe('no dish, price or allergen of its own', () => {
    const inStartseite = (text: string): string =>
      startseite({
        body: [
          '<Seite title="Probeküche" marke={true}>',
          '  <h1>{auftritt.brandName}</h1>',
          `  <p>${text}</p>`,
          '  <Speisekarte view={view} />',
          '</Seite>',
        ].join('\n'),
      });

    // Je eine Spur einer eigenen Karte: Betrag, Währung, Feldnamen der Karte.
    it.each([
      ['an amount', 'Pizza ab 7,50'],
      ['the euro sign', 'alles in €'],
      ['EUR', 'ab 5 EUR'],
      ['Euro', 'unter zehn Euro'],
      ['cents', 'price in cents'],
      ['price', 'best price'],
      ['Preis', 'faire Preise'],
      ['allergens', 'Allergene: Milch'],
      ['variants', '{view.variants}'],
      ['categories', '{view.categories}'],
      ['items', '{view.items}'],
    ])('refuses %s in the start page', (_case, text) => {
      expect(sourceRules({ startseite: inStartseite(text) })).toEqual(['no-menu-data']);
    });

    it('refuses a hard-coded price in auftritt.ts', () => {
      const manifestSource = GOOD_MANIFEST_SOURCE.replace(
        "hosts: ['beispiel-probe.localhost'],",
        "hosts: ['beispiel-probe.localhost'],\n  price: 750,",
      );
      expect(manifestSource).not.toBe(GOOD_MANIFEST_SOURCE);
      expect(sourceRules({ manifestSource })).toEqual(['no-menu-data']);
    });

    it('refuses a price written into marke.css', () => {
      const css = markeCss(GOOD_PALETTE, '.kopf::after {\n  content: "Preise ab 7,50";\n}');
      expect(sourceRules({ markeCss: css })).toEqual(['no-menu-data']);
    });

    it('ignores what stands only in comments', () => {
      const page = startseite({
        body: [
          '<Seite title="Probeküche" marke={true}>',
          '  <!-- Kein Preis und kein Allergen hier, etwa 7,50 € -->',
          '  <h1>{auftritt.brandName}</h1>',
          '  <Speisekarte view={view} />',
          '</Seite>',
        ].join('\n'),
      });
      const css = markeCss(GOOD_PALETTE, '/* Preise und Allergene kommen aus flovu. */');
      const manifestSource = `// Kein price, keine items.\n${GOOD_MANIFEST_SOURCE}`;
      expect(
        checkAuftrittSource(source({ startseite: page, markeCss: css, manifestSource })),
      ).toEqual([]);
    });
  });

  describe('brand colours', () => {
    it('refuses brand styles without one of the colours', () => {
      const css = markeCss({ ...GOOD_PALETTE, '--marke-fokus': null });
      expect(sourceRules({ markeCss: css })).toEqual(['brand-colours']);
    });

    it.each([
      ['a three-digit hex value', '#fff'],
      ['an rgb value', 'rgb(255, 255, 255)'],
      ['a named colour', 'white'],
      ['a variable', 'var(--marke-grund)'],
    ])('refuses %s, whose contrast cannot be computed', (_case, value) => {
      const css = markeCss({ ...GOOD_PALETTE, '--marke-akzent-text': value });
      expect(sourceRules({ markeCss: css })).toEqual(['brand-colours']);
    });

    it('refuses a colour that is set twice', () => {
      // Ein zweiter Wert hebelt die Rechnung aus; hier hätte er sogar genug Kontrast.
      const css = markeCss(GOOD_PALETTE, ':root {\n  --marke-text: #000000;\n}');
      expect(sourceRules({ markeCss: css })).toEqual(['brand-colours']);
    });

    it('refuses a colour that bypasses the brand values', () => {
      const css = markeCss(GOOD_PALETTE, '.begruessung p {\n  color: #777777;\n}');
      expect(sourceRules({ markeCss: css })).toEqual(['brand-colours']);
    });

    // `transparent` ist auch eine Farbe an den Markenwerten vorbei: Schrift in ihr ist unsichtbar.
    it.each([
      ['as a text colour', '.begruessung p {\n  color: transparent;\n}'],
      ['in capitals within a longer value', '.fuss {\n  border-top: 1px solid TRANSPARENT;\n}'],
    ])('refuses transparent %s', (_case, extra) => {
      expect(sourceRules({ markeCss: markeCss(GOOD_PALETTE, extra) })).toEqual(['brand-colours']);
    });

    it('does not mistake a comment or a longer word for transparent', () => {
      const css = markeCss(
        GOOD_PALETTE,
        [
          '/* Nie: color: transparent; */',
          '.transparent-rand {',
          '  grid-area: halbtransparent;',
          '  view-transition-name: kopf-transparent-nicht;',
          '}',
        ].join('\n'),
      );
      expect(checkAuftrittSource(source({ markeCss: css }))).toEqual([]);
    });

    // `bausteine.css` setzt seine Vorgaben in `:root`; nur ein Wert an derselben Stelle ersetzt sie auf der ganzen
    // Seite. Ein Wert unter einem anderen Selektor oder einer Bedingung gälte nur dort, gerechnet würde aber mit ihm.
    it.each([
      ['under another selector', '.kopf {\n  --marke-fokus: #1f4e8c;\n}'],
      ['under html, which loses against :root', 'html {\n  --marke-fokus: #1f4e8c;\n}'],
      [
        'under a condition',
        '@media (min-width: 40rem) {\n  :root {\n    --marke-fokus: #1f4e8c;\n  }\n}',
      ],
    ])('refuses a colour that is set %s', (_case, extra) => {
      const css = markeCss({ ...GOOD_PALETTE, '--marke-fokus': null }, extra);
      expect(sourceRules({ markeCss: css })).toEqual(['brand-colours']);
    });
  });

  describe('colour scheme of the browser', () => {
    // Der gemeinsame Rahmen meldet dem Browser ein helles Schema. Auf dunklem Grund blieben Rollbalken und
    // Bedienelemente des Browsers sonst hell; ein dunkler Auftritt sagt es deshalb in seinen Markenwerten, und nur er.
    const scheme = (value: string): string => `:root {\n  color-scheme: ${value};\n}`;

    it('accepts a dark ground that tells the browser so', () => {
      const css = markeCss(DARK_PALETTE, scheme('dark'));
      expect(checkAuftrittSource(source({ markeCss: css }))).toEqual([]);
    });

    it('refuses a dark ground that leaves the browser on its light scheme', () => {
      expect(sourceRules({ markeCss: markeCss(DARK_PALETTE) })).toEqual(['colour-scheme']);
    });

    it('refuses a dark scheme on a light ground', () => {
      const css = markeCss(GOOD_PALETTE, scheme('dark'));
      expect(sourceRules({ markeCss: css })).toEqual(['colour-scheme']);
    });

    it('accepts a light ground that names its light scheme', () => {
      const css = markeCss(GOOD_PALETTE, scheme('light'));
      expect(checkAuftrittSource(source({ markeCss: css }))).toEqual([]);
    });

    it.each([
      ['both schemes, which would follow the device', scheme('light dark')],
      ['a scheme under another selector', '.kopf {\n  color-scheme: dark;\n}'],
      [
        'a scheme under a condition',
        '@media (prefers-color-scheme: dark) {\n  :root {\n    color-scheme: dark;\n  }\n}',
      ],
      ['a scheme that is set twice', `${scheme('dark')}\n${scheme('dark')}`],
    ])('refuses %s', (_case, extra) => {
      expect(sourceRules({ markeCss: markeCss(DARK_PALETTE, extra) })).toEqual(['colour-scheme']);
    });
  });

  describe('contrast', () => {
    it.each(CONTRAST_PAIRS.map((pair) => [pair.foreground, pair.background] as const))(
      'refuses %s on %s without enough contrast',
      (foreground, background) => {
        // Gleiche Farbe auf gleichem Grund: 1:1.
        const css = markeCss({ ...GOOD_PALETTE, [foreground]: GOOD_PALETTE[background] });
        const violations = checkAuftrittSource(source({ markeCss: css }));
        expect(rulesOf(violations)).toEqual(['contrast']);
        expect(
          violations.some((v) => v.message.includes(foreground) && v.message.includes(background)),
        ).toBe(true);
      },
    );

    const onWhite = (gedaempft: string): string =>
      markeCss({
        ...GOOD_PALETTE,
        '--marke-grund': '#ffffff',
        '--marke-flaeche': '#ffffff',
        '--marke-gedaempft': gedaempft,
      });

    it('refuses text just below 4.5:1', () => {
      expect(sourceRules({ markeCss: onWhite('#777777') })).toEqual(['contrast']);
    });

    it('accepts text just above 4.5:1', () => {
      expect(checkAuftrittSource(source({ markeCss: onWhite('#767676') }))).toEqual([]);
    });

    it('refuses an accent line that does not stand out from the surface, though every other pair holds', () => {
      // #707070 hält auf Weiß knapp 5:1, auf der grauen Fläche nur gut 2:1.
      const css = markeCss({
        '--marke-grund': '#ffffff',
        '--marke-flaeche': '#b0b0b0',
        '--marke-text': '#1a1a1a',
        '--marke-gedaempft': '#1a1a1a',
        '--marke-akzent': '#707070',
        '--marke-akzent-text': '#ffffff',
        '--marke-linie': '#1a1a1a',
        '--marke-fokus': '#1a1a1a',
      });
      const violations = checkAuftrittSource(source({ markeCss: css }));
      expect(violations.map((v) => v.rule)).toEqual(['contrast']);
      expect(violations[0]?.message).toContain('--marke-akzent');
      expect(violations[0]?.message).toContain('--marke-flaeche');
    });

    it('asks only 3:1 of lines and focus', () => {
      // #949494 auf Weiß liegt bei gut 3:1, für Text zu wenig, für Linien und den Fokus genug.
      const css = markeCss({
        ...GOOD_PALETTE,
        '--marke-grund': '#ffffff',
        '--marke-flaeche': '#ffffff',
        '--marke-linie': '#949494',
        '--marke-fokus': '#949494',
      });
      expect(checkAuftrittSource(source({ markeCss: css }))).toEqual([]);
    });
  });

  describe('focus ring and link underline cannot be switched off', () => {
    // Eine Prüfung gegen Versehen, keine Sicherheitsgrenze: CSS hat viele Wege, etwas unsichtbar zu machen. Sie fängt
    // die naheliegenden, mit denen ein Auftritt Fokus-Rahmen oder Link-Kennzeichnung der Bausteine abschalten würde.
    it.each([
      ['outline: none', 'a:focus-visible {\n  outline: none;\n}'],
      ['outline: 0', ':focus-visible {\n  outline: 0;\n}'],
      ['outline-width', ':focus-visible {\n  outline-width: 0;\n}'],
      ['outline-style', ':focus-visible {\n  outline-style: none;\n}'],
      ['outline-color', ':focus-visible {\n  outline-color: var(--marke-grund);\n}'],
      ['text-decoration: none', '.fuss a {\n  text-decoration: none;\n}'],
      ['text-decoration-line', 'a {\n  text-decoration-line: none;\n}'],
      ['!important', '.fuss a {\n  color: var(--marke-text) !important;\n}'],
    ])('refuses %s', (_case, extra) => {
      expect(sourceRules({ markeCss: markeCss(GOOD_PALETTE, extra) })).toEqual(['focus-and-links']);
    });
  });

  describe('nothing required is hidden', () => {
    it.each([
      ['a hidden footer', '.fuss {\n  display: none;\n}'],
      ['display:none without spaces in capitals', '.gericht-status {\n  DISPLAY:NONE;\n}'],
      ['visibility: hidden', '.fuss {\n  visibility: hidden;\n}'],
      ['visibility: collapse', '.gericht-status {\n  visibility: collapse;\n}'],
      ['opacity', '.fuss nav {\n  opacity: 0;\n}'],
      ['clip', '.fuss {\n  clip: rect(0 0 0 0);\n}'],
      ['clip-path', '.fuss {\n  clip-path: inset(50%);\n}'],
    ])('refuses %s', (_case, extra) => {
      expect(sourceRules({ markeCss: markeCss(GOOD_PALETTE, extra) })).toEqual(['nothing-hidden']);
    });

    it('accepts a different layout of the same parts', () => {
      const css = markeCss(GOOD_PALETTE, '.fuss ul {\n  display: grid;\n}');
      expect(checkAuftrittSource(source({ markeCss: css }))).toEqual([]);
    });

    it('ignores rules that stand only in comments', () => {
      const css = markeCss(GOOD_PALETTE, '/* Nie: outline: none; display: none; */');
      expect(checkAuftrittSource(source({ markeCss: css }))).toEqual([]);
    });
  });
});

// Eine Startseite, wie die gemeinsamen Bausteine sie zeichnen, für die erfundene Test-Karte. Die Gegenproben bauen
// sie mit je einem fehlenden oder veränderten Teil.

const menu = PublicMenuSchema.parse(TEST_MENU);
const GLUTEN_MILK = `${ALLERGEN_LABELS_DE.gluten}, ${ALLERGEN_LABELS_DE.milk}`;

interface ItemParts {
  readonly name: string;
  readonly number?: string;
  readonly available?: boolean;
  readonly sizes: readonly (readonly [string, string])[];
  readonly extra?: string;
  // `null` lässt die Allergen-Zeile weg.
  readonly allergens: string | null;
}

function itemHtml(item: ItemParts): string {
  const sizes = item.sizes
    .map(([size, price]) => `<tr><th scope="row">${size}</th><td>${price}</td></tr>`)
    .join('');
  return [
    `<li class="gericht" data-verfuegbar="${item.available === false ? 'nein' : 'ja'}">`,
    '<h4 class="gericht-name">',
    item.number === undefined ? '' : `<span class="gericht-nummer">Nr. ${item.number}</span>`,
    `<span>${item.name}</span></h4>`,
    item.available === false ? '<p class="gericht-status">momentan aus</p>' : '',
    '<table class="preise"><caption class="nur-vorleser">Größen und Preise</caption>',
    `<tbody>${sizes}</tbody></table>`,
    item.extra ?? '',
    item.allergens === null
      ? ''
      : `<p class="allergene"><span class="allergene-titel">Allergene:</span> ${item.allergens}</p>`,
    '</li>',
  ].join('');
}

const PROBELAUF: ItemParts = {
  name: 'Pizza Probelauf (erfunden)',
  number: '17',
  sizes: [
    ['klein', `7,50${NBSP}€`],
    ['groß', `10,50${NBSP}€`],
  ],
  extra:
    '<p class="gericht-beschreibung">Mit Tomaten vom Testfeld (erfunden)</p>' +
    '<div class="zusatz"><p class="zusatz-titel">Extras gegen Aufpreis:</p><ul>' +
    `<li>Extra Testkäse (erfunden): klein +1,00${NBSP}€, groß +1,50${NBSP}€</li></ul></div>`,
  allergens: GLUTEN_MILK,
};
const CALZONE: ItemParts = {
  name: 'Calzone Attrappe (erfunden)',
  available: false,
  sizes: [['Standard', `11,00${NBSP}€`]],
  extra:
    '<div class="zusatz"><p class="zusatz-titel">Teig (erfunden), zur Wahl:</p><ul>' +
    '<li>dünn (erfunden)</li>' +
    `<li>dick (erfunden)<span class="aufpreis"> Aufpreis 0,50${NBSP}€</span></li></ul></div>`,
  allergens: 'keine Angabe',
};
const LIMO: ItemParts = {
  name: 'Limo Platzhalter (erfunden)',
  number: '90',
  sizes: [['0,33 l', `2,50${NBSP}€`]],
  allergens: 'keine Angabe',
};

const LEGAL_LINKS =
  '<li><a href="/impressum">Impressum</a></li><li><a href="/datenschutz">Datenschutz</a></li>';

interface PageParts {
  readonly items?: {
    readonly probelauf?: ItemParts | null;
    readonly calzone?: ItemParts;
    readonly limo?: ItemParts;
  };
  readonly head?: string;
  readonly main?: string;
  readonly legalLinks?: string;
}

function pageHtml(parts: PageParts = {}): string {
  const probelauf = parts.items?.probelauf === undefined ? PROBELAUF : parts.items.probelauf;
  const calzone = parts.items?.calzone ?? CALZONE;
  const limo = parts.items?.limo ?? LIMO;
  return [
    '<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">',
    '<title>Speisekarte – Probeküche (erfunden)</title>',
    '<link rel="stylesheet" href="/bausteine.css"><link rel="stylesheet" href="/marke.css">',
    parts.head ?? '',
    '</head><body><a class="sprungmarke" href="#inhalt">Zum Inhalt springen</a>',
    '<header class="kopf"><a class="wortmarke" href="/">Probeküche (erfunden)</a></header>',
    '<main id="inhalt" tabindex="-1"><h1>Probeküche (erfunden)</h1>',
    parts.main ?? '',
    '<section class="speisekarte" aria-labelledby="speisekarte-titel">',
    '<h2 id="speisekarte-titel">Speisekarte</h2>',
    '<nav class="kategorien" aria-label="Kategorien der Speisekarte"><ul>',
    '<li><a href="#kategorie-1">Testpizzen (erfunden)</a></li>',
    '<li><a href="#kategorie-2">Testgetränke (erfunden)</a></li></ul></nav>',
    '<section class="kategorie" aria-labelledby="kategorie-1">',
    '<h3 id="kategorie-1">Testpizzen (erfunden)</h3><ul class="gerichte">',
    probelauf === null ? '' : itemHtml(probelauf),
    itemHtml(calzone),
    '</ul></section>',
    '<section class="kategorie" aria-labelledby="kategorie-2">',
    '<h3 id="kategorie-2">Testgetränke (erfunden)</h3><ul class="gerichte">',
    itemHtml(limo),
    '</ul></section></section></main>',
    '<footer class="fuss"><nav aria-label="Rechtliches"><ul>',
    parts.legalLinks ?? LEGAL_LINKS,
    '</ul></nav></footer></body></html>',
  ].join('\n');
}

const renderedRules = (html: string): string[] =>
  rulesOf(checkRenderedStartseite({ key: KEY, html, menu }));

describe('checkRenderedStartseite', () => {
  it('accepts a start page with every required part', () => {
    expect(checkRenderedStartseite({ key: KEY, html: pageHtml(), menu })).toEqual([]);
  });

  it('accepts an empty menu that says so', () => {
    const empty = PublicMenuSchema.parse(EMPTY_TEST_MENU);
    const html = [
      '<!DOCTYPE html><html lang="de"><head><title>Probeküche</title></head><body><main id="inhalt">',
      '<h1>Probeküche (erfunden)</h1><section class="speisekarte"><h2>Speisekarte</h2>',
      '<p class="speisekarte-leer">Zurzeit stehen keine Gerichte auf der Karte.</p></section></main>',
      `<footer class="fuss"><nav aria-label="Rechtliches"><ul>${LEGAL_LINKS}</ul></nav></footer>`,
      '</body></html>',
    ].join('');
    expect(checkRenderedStartseite({ key: KEY, html, menu: empty })).toEqual([]);
  });

  it('names the folder and the rule, never an address', () => {
    const violations = checkRenderedStartseite({
      key: KEY,
      html: pageHtml({ legalLinks: '' }),
      menu,
    });
    expect(violations.length).toBeGreaterThan(0);
    for (const violation of violations) {
      expect(violation.message).toContain(KEY);
      expect(violation.message).not.toContain(HOST);
    }
  });

  describe('legal links', () => {
    it.each([
      ['without a link to the imprint', '<li><a href="/datenschutz">Datenschutz</a></li>'],
      ['without a link to the privacy notice', '<li><a href="/impressum">Impressum</a></li>'],
      [
        'with a hidden link to the imprint',
        '<li><a href="/impressum" hidden>Impressum</a></li><li><a href="/datenschutz">Datenschutz</a></li>',
      ],
      [
        'with a link to the privacy notice hidden from screen readers',
        '<li><a href="/impressum">Impressum</a></li><li><a href="/datenschutz" aria-hidden="true">Datenschutz</a></li>',
      ],
      [
        'with an empty link to the imprint',
        '<li><a href="/impressum"></a></li><li><a href="/datenschutz">Datenschutz</a></li>',
      ],
    ])('refuses a start page %s', (_case, legalLinks) => {
      expect(renderedRules(pageHtml({ legalLinks }))).toEqual(['legal-links']);
    });
  });

  describe('allergens per item', () => {
    it('refuses a start page where one item lacks its allergen line', () => {
      const html = pageHtml({ items: { calzone: { ...CALZONE, allergens: null } } });
      expect(renderedRules(html)).toEqual(['allergens-per-item']);
    });

    it('refuses a start page that shows another text than the allergens of the item', () => {
      const html = pageHtml({ items: { probelauf: { ...PROBELAUF, allergens: 'keine Angabe' } } });
      expect(renderedRules(html)).toEqual(['allergens-per-item']);
    });
  });

  describe('menu from flovu', () => {
    it('refuses a start page that leaves out an item of the menu', () => {
      expect(renderedRules(pageHtml({ items: { probelauf: null } }))).toContain('menu-shown');
    });

    it('refuses a start page that leaves out a price of the menu', () => {
      const html = pageHtml({ items: { limo: { ...LIMO, sizes: [['0,33 l', '']] } } });
      expect(renderedRules(html)).toEqual(['menu-shown']);
    });
  });

  describe('no style or script of its own', () => {
    it.each([
      ['a style block', { head: '<style>h1{color:#000000}</style>' }],
      [
        'a stylesheet built under /_astro/',
        { head: '<link rel="stylesheet" href="/_astro/index.Ab12Cd.css">' },
      ],
      ['a script', { head: '<script type="module" src="/_astro/page.Ab12Cd.js"></script>' }],
      ['a style attribute', { main: '<p style="color:#000000">Willkommen</p>' }],
    ])('refuses a start page with %s', (_case, parts) => {
      expect(renderedRules(pageHtml(parts))).toEqual(['no-own-style-or-script']);
    });
  });
});
