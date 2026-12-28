// Erfundene Bausteine eines Auftritts für die Tests des Vertrags: eine Startseite, Markenwerte und die Farbpaare, die
// `bausteine.css` wirklich benutzt. Namen und Farben sind erkennbar unecht.

export const BRAND_COLOURS = [
  '--marke-grund',
  '--marke-flaeche',
  '--marke-text',
  '--marke-gedaempft',
  '--marke-akzent',
  '--marke-akzent-text',
  '--marke-linie',
  '--marke-fokus',
] as const;

export type BrandColour = (typeof BRAND_COLOURS)[number];

export interface ContrastPair {
  readonly foreground: BrandColour;
  readonly background: BrandColour;
  readonly min: number;
}

// Abgeleitet aus `src/bausteine/bausteine.css`: welche Farbe dort auf welchem Grund steht. Text braucht 4,5:1
// (WCAG 1.4.3), Linien und der Fokus-Rahmen 3:1 gegen den Grund, auf dem sie liegen (WCAG 1.4.11). Benutzt
// `bausteine.css` eine Farbe neu auf einem anderen Grund, gehört das Paar hierher.
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  // `body`: Fließtext auf dem Grund der Seite.
  { foreground: '--marke-text', background: '--marke-grund', min: 4.5 },
  // `a`: Links im Inhalt und im Fuß.
  { foreground: '--marke-akzent', background: '--marke-grund', min: 4.5 },
  // `.begruessung p`.
  { foreground: '--marke-gedaempft', background: '--marke-grund', min: 4.5 },
  // `.sprungmarke`.
  { foreground: '--marke-akzent-text', background: '--marke-akzent', min: 4.5 },
  // `.kopf .wortmarke`, `.kategorien a`, Text in `.gericht` und `.rechtstext .platzhalter`.
  { foreground: '--marke-text', background: '--marke-flaeche', min: 4.5 },
  // `.gericht-nummer`, `.gericht-beschreibung`.
  { foreground: '--marke-gedaempft', background: '--marke-flaeche', min: 4.5 },
  // `.kategorie h3`, `.fuss`, Rand der Kategorie-Links nach außen.
  { foreground: '--marke-linie', background: '--marke-grund', min: 3 },
  // Rand von `.gericht`, Linien in `.preise`, Rand der Kategorie-Links nach innen.
  { foreground: '--marke-linie', background: '--marke-flaeche', min: 3 },
  // Rand links an `.rechtstext .platzhalter`.
  { foreground: '--marke-akzent', background: '--marke-flaeche', min: 3 },
  // `:focus-visible` um Elemente im Inhalt.
  { foreground: '--marke-fokus', background: '--marke-grund', min: 3 },
  // `:focus-visible` um die Wortmarke in der Kopfzeile.
  { foreground: '--marke-fokus', background: '--marke-flaeche', min: 3 },
];

export type Palette = Readonly<Record<BrandColour, string | null>>;

// Hell, alle Paare mit Abstand über der Grenze.
export const GOOD_PALETTE: Palette = {
  '--marke-grund': '#fbf6ee',
  '--marke-flaeche': '#ffffff',
  '--marke-text': '#2b1d14',
  '--marke-gedaempft': '#5e4a3c',
  '--marke-akzent': '#9c2f1e',
  '--marke-akzent-text': '#ffffff',
  '--marke-linie': '#8a7564',
  '--marke-fokus': '#1f4e8c',
};

// `null` lässt die Zeile weg.
export function markeCss(palette: Palette = GOOD_PALETTE, extra = ''): string {
  const colours = BRAND_COLOURS.flatMap((name) => {
    const value = palette[name];
    return value === null ? [] : [`  ${name}: ${value};`];
  });
  return [
    '/* Markenwerte einer erfundenen Probeküche. */',
    ':root {',
    ...colours,
    '  --marke-schrift: system-ui, sans-serif;',
    '  --marke-rundung: 0.75rem;',
    '}',
    '',
    '.kopf {',
    '  border-bottom: 4px solid var(--marke-akzent);',
    '}',
    '',
    '.begruessung h1 {',
    '  color: var(--marke-akzent);',
    '}',
    extra,
  ].join('\n');
}

const DEFAULT_IMPORTS = [
  "import Kopf from '@bausteine/Kopf.astro';",
  "import Seite from '@bausteine/Seite.astro';",
  "import Speisekarte from '@bausteine/Speisekarte.astro';",
  "import type { StartseiteProps } from '@bausteine/startseite.js';",
].join('\n');

const DEFAULT_BODY = [
  '<Seite title={`Speisekarte – ${auftritt.brandName}`} marke={true}>',
  '  <Kopf slot="kopf" brandName={auftritt.brandName} />',
  '  <h1>{auftritt.brandName}</h1>',
  '  <Speisekarte view={view} />',
  '  <div class="begruessung">',
  '    <p>Willkommen in der Probeküche. Dieses Restaurant ist erfunden.</p>',
  '  </div>',
  '</Seite>',
].join('\n');

// Eine Startseite in der Form eines Auftritts; `imports` und `body` ersetzen die Vorgabe.
export function startseite(
  parts: { readonly imports?: string; readonly body?: string } = {},
): string {
  return [
    '---',
    '// Startseite einer erfundenen Probeküche.',
    parts.imports ?? DEFAULT_IMPORTS,
    '',
    'type Props = StartseiteProps;',
    'const { auftritt, view } = Astro.props;',
    '---',
    '',
    parts.body ?? DEFAULT_BODY,
    '',
  ].join('\n');
}

export const GOOD_MANIFEST_SOURCE = [
  '// Erfundene Probeküche.',
  'export const auftritt = {',
  "  brandName: 'Probeküche (erfunden)',",
  "  hosts: ['beispiel-probe.localhost'],",
  '};',
  '',
].join('\n');

const HEX = /^#[0-9a-f]{6}$/i;

// Liest die Markenfarben aus einer `marke.css`, wie sie in ihr stehen; nur für den Vergleich in Tests.
export function brandColoursOf(css: string): Partial<Record<BrandColour, string>> {
  const found: Partial<Record<BrandColour, string>> = {};
  for (const name of BRAND_COLOURS) {
    const match = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(css);
    const value = match?.[1]?.trim();
    if (value !== undefined && HEX.test(value)) found[name] = value.toLowerCase();
  }
  return found;
}
