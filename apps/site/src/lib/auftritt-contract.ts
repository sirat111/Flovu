import type { PublicMenu } from '@fluvo/schemas/site';
import { contrastRatio } from './contrast.js';
import { toMenuView, type ItemView } from './menu-view.js';

// Der Vertrag eines Auftritts (ADR 0077 Punkt 3): was jeder Auftritt tragen muss und was er nie selbst tun darf. Er
// läuft am Quelltext eines Auftritts (beim Bau, vor allem anderen) und an der Startseite, die der gebaute Server unter
// seiner Adresse ausliefert. Beides sind reine Funktionen über Texte; gelesen wird woanders. Ein Verstoß ist ein
// Ergebnis, keine Ausnahme. Die Meldung nennt nur den Ordner und die Regel, nie eine Adresse und nichts aus der Karte.

export const AUFTRITT_FILES = ['auftritt.ts', 'Startseite.astro', 'marke.css'] as const;

export type ContractRule =
  | 'files'
  | 'uses-page-frame'
  | 'uses-menu'
  | 'no-own-style-or-script'
  | 'no-menu-data'
  | 'brand-colours'
  | 'colour-scheme'
  | 'contrast'
  | 'focus-and-links'
  | 'nothing-hidden'
  | 'legal-links'
  | 'allergens-per-item'
  | 'menu-shown';

export interface ContractViolation {
  readonly rule: ContractRule;
  readonly message: string;
}

export interface AuftrittSourceTexts {
  readonly key: string;
  // Alles, was im Ordner des Auftritts liegt.
  readonly files: readonly string[];
  readonly manifestSource: string;
  readonly startseite: string;
  readonly markeCss: string;
}

export interface RenderedStartseite {
  readonly key: string;
  readonly html: string;
  // Die Karte, mit der die Seite gezeichnet wurde.
  readonly menu: PublicMenu;
}

type Finding = readonly [rule: ContractRule, text: string];

const violations = (key: string, findings: readonly Finding[]): ContractViolation[] =>
  findings.map(([rule, text]) => ({ rule, message: `Auftritt ${key}: ${text}` }));

// --- Quelltext -------------------------------------------------------------------------------------------------------

const PAGE_FRAME = '@bausteine/Seite.astro';
const SHARED_MENU = '@bausteine/Speisekarte.astro';

// Kommentare zeigen nichts an und werden nicht gebaut. Zeichenketten bleiben stehen, damit ein `//` oder `/*` in
// einer Zeichenkette nicht als Kommentar zählt und den Rest der Zeile der Prüfung entzieht.
const CODE_COMMENT =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
const CSS_COMMENT = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*[\s\S]*?\*\//g;
const TEMPLATE_COMMENT = /<!--[\s\S]*?-->|\{\s*\/\*[\s\S]*?\*\/\s*\}/g;
const keepText = (_match: string, text: string | undefined): string => text ?? '';

const FRONTMATTER = /^\s*---\r?\n([\s\S]*?)\r?\n---/;
const IMPORT = /\bimport\s+(?:type\s+)?(?:([^'"]*?)\s+from\s+)?['"]([^'"]+)['"]/g;
const DEFAULT_NAME = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/;
const TAG_NAME = /<([A-Za-z_$][\w$]*)(?=[\s/>])/g;
const STYLESHEET = /\.(?:css|scss|sass|less|styl|stylus|pcss)(?:\?.*)?$/i;
// Am ganzen Text, auch in Kommentaren: So täuscht kein Kommentar-Zeichen in einer Zeichenkette die Prüfung.
const OWN_STYLE_OR_SCRIPT = /<style\b|<script\b|\sstyle\s*=/i;

// Spuren einer eigenen Karte: was sich anzeigen ließe (Betrag, Währung, Preis- und Allergen-Wort) …
const MENU_WORDS = [/\d+,\d{2}\b/, /€|\bEUR\b|\bEuro\b/i, /\bprice|preis/i, /\ballergen/i];
// … und die Felder, über die Code an der gemeinsamen Karte vorbei an ihre Daten käme. In `marke.css` sind dieselben
// Wörter gewöhnliches CSS (`align-items`), dort zählen sie nicht.
const MENU_FIELDS = [/cents?\b/i, /\bvariants?\b|\bcategories\b|\bitems\b/];

interface StartseiteParts {
  // Kopfteil ohne Kommentare.
  readonly head: string;
  // Zeichenteil ohne Kommentare.
  readonly template: string;
}

function partsOf(startseite: string): StartseiteParts {
  const match = FRONTMATTER.exec(startseite);
  const head = match?.[1] ?? '';
  const template = match === null ? startseite : startseite.slice(match[0].length);
  return {
    head: head.replace(CODE_COMMENT, keepText),
    template: template.replace(TEMPLATE_COMMENT, ''),
  };
}

function fileFindings(files: readonly string[]): Finding[] {
  const expected = new Set<string>(AUFTRITT_FILES);
  const missing = AUFTRITT_FILES.filter((name) => !files.includes(name));
  const findings: Finding[] = [];
  if (missing.length > 0) findings.push(['files', `es fehlt ${missing.join(', ')}`]);
  if (files.some((name) => !expected.has(name))) {
    findings.push(['files', `im Ordner liegt mehr als ${AUFTRITT_FILES.join(', ')}`]);
  }
  return findings;
}

function startseiteFindings({ head, template }: StartseiteParts, raw: string): Finding[] {
  const imports = [...head.matchAll(IMPORT)].map((match) => ({
    name: DEFAULT_NAME.exec((match[1] ?? '').trim())?.[1],
    specifier: match[2] ?? '',
  }));
  const tags = new Set([...template.matchAll(TAG_NAME)].map((match) => match[1]));
  // Der Baustein zählt nur, wenn er eingebunden ist und im Zeichenteil wirklich steht, gleich unter welchem Namen.
  const draws = (specifier: string): boolean =>
    imports.some(
      (entry) => entry.specifier === specifier && entry.name !== undefined && tags.has(entry.name),
    );
  const findings: Finding[] = [];
  if (!draws(PAGE_FRAME)) {
    findings.push(['uses-page-frame', 'Startseite.astro steht nicht im gemeinsamen Rahmen']);
  }
  if (!draws(SHARED_MENU)) {
    findings.push(['uses-menu', 'Startseite.astro zeigt die gemeinsame Speisekarte nicht']);
  }
  // Eigener Stil oder ein Skript würde zu einer gebauten Datei unter `/_astro/`, die der Server an der Middleware und
  // damit an den Sicherheits-Kopfzeilen vorbei ausliefert.
  if (OWN_STYLE_OR_SCRIPT.test(raw) || imports.some((entry) => STYLESHEET.test(entry.specifier))) {
    findings.push([
      'no-own-style-or-script',
      'Startseite.astro bringt eigenen Stil oder ein Skript mit',
    ]);
  }
  return findings;
}

function menuDataFindings(source: AuftrittSourceTexts, parts: StartseiteParts): Finding[] {
  const inCode = [...MENU_WORDS, ...MENU_FIELDS];
  const checked: readonly (readonly [name: string, text: string, traces: readonly RegExp[]])[] = [
    ['Startseite.astro', `${parts.head}\n${parts.template}`, inCode],
    ['auftritt.ts', source.manifestSource.replace(CODE_COMMENT, keepText), inCode],
    ['marke.css', source.markeCss.replace(CSS_COMMENT, keepText), MENU_WORDS],
  ];
  return checked
    .filter(([, text, traces]) => traces.some((trace) => trace.test(text)))
    .map(([name]) => ['no-menu-data', `${name} trägt Spuren einer eigenen Karte`]);
}

// --- Markenwerte -----------------------------------------------------------------------------------------------------

const BRAND_COLOURS = [
  '--marke-grund',
  '--marke-flaeche',
  '--marke-text',
  '--marke-gedaempft',
  '--marke-akzent',
  '--marke-akzent-text',
  '--marke-linie',
  '--marke-fokus',
] as const;
type BrandColour = (typeof BRAND_COLOURS)[number];
type BrandValues = ReadonlyMap<BrandColour, string>;

// Text braucht 4,5:1 (WCAG 1.4.3), Linien und der Fokus-Rahmen 3:1 gegen den Grund, auf dem sie liegen (WCAG 1.4.11).
const TEXT_CONTRAST = 4.5;
const LINE_CONTRAST = 3;

// Welche Farbe `bausteine.css` auf welchen Grund setzt. Benutzt es eine Farbe neu auf einem anderen Grund, gehört das
// Paar hierher.
const CONTRAST_PAIRS: readonly (readonly [BrandColour, BrandColour, number])[] = [
  ['--marke-text', '--marke-grund', TEXT_CONTRAST],
  ['--marke-akzent', '--marke-grund', TEXT_CONTRAST],
  ['--marke-gedaempft', '--marke-grund', TEXT_CONTRAST],
  ['--marke-akzent-text', '--marke-akzent', TEXT_CONTRAST],
  ['--marke-text', '--marke-flaeche', TEXT_CONTRAST],
  ['--marke-gedaempft', '--marke-flaeche', TEXT_CONTRAST],
  ['--marke-linie', '--marke-grund', LINE_CONTRAST],
  ['--marke-linie', '--marke-flaeche', LINE_CONTRAST],
  // Der Akzent als Rand auf der Fläche.
  ['--marke-akzent', '--marke-flaeche', LINE_CONTRAST],
  ['--marke-fokus', '--marke-grund', LINE_CONTRAST],
  ['--marke-fokus', '--marke-flaeche', LINE_CONTRAST],
];

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;
const WHITE = '#ffffff';
const BLACK = '#000000';
// Farben, die an den Markenwerten vorbei gesetzt wären: Ihr Kontrast wird nie gerechnet. Dazu zählt `transparent`,
// in dem Schrift unsichtbar wäre; als Teil eines längeren Namens zählt das Wort nicht. Andere Farbnamen (`white`)
// erkennt das Muster nicht.
const COLOUR_LITERAL =
  /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk)\s*\(|(?<![\w-])transparent(?![\w-])/i;

interface Declaration {
  readonly property: string;
  readonly value: string;
  // Steht unmittelbar in `:root`, ohne Bedingung darum.
  readonly inRoot: boolean;
}

// Die Festlegungen (`eigenschaft: wert`) einer CSS-Datei ohne Kommentare. Was vor einer `{` steht, ist ein Selektor
// oder eine Bedingung und keine Festlegung. Eigene Eigenschaften (`--…`) unterscheiden Groß und Klein, alle anderen
// nicht.
function declarationsOf(css: string): Declaration[] {
  const found: Declaration[] = [];
  const open: string[] = [];
  let segment = '';
  for (const char of css) {
    if (char === '{') {
      open.push(segment.trim().toLowerCase());
      segment = '';
      continue;
    }
    if (char !== ';' && char !== '}') {
      segment += char;
      continue;
    }
    const colon = segment.indexOf(':');
    if (colon > 0) {
      const name = segment.slice(0, colon).trim();
      found.push({
        property: name.startsWith('--') ? name : name.toLowerCase(),
        value: segment.slice(colon + 1).trim(),
        inRoot: open.length === 1 && open[0] === ':root',
      });
    }
    segment = '';
    if (char === '}') open.pop();
  }
  return found;
}

const isBrandColour = (property: string): property is BrandColour =>
  BRAND_COLOURS.some((name) => name === property);

function brandColours(declarations: readonly Declaration[]): {
  readonly values: BrandValues;
  readonly findings: Finding[];
} {
  const values = new Map<BrandColour, string>();
  const unusable: BrandColour[] = [];
  for (const name of BRAND_COLOURS) {
    const set = declarations.filter((declaration) => declaration.property === name);
    const [only] = set;
    // Genau ein Wert, den die Kontrast-Rechnung lesen kann und der auf der ganzen Seite gilt: Ein zweiter Wert, eine
    // andere Schreibweise oder ein Wert, der nur unter einem Selektor oder einer Bedingung gilt, entzöge die Farbe der
    // Rechnung. `bausteine.css` setzt seine Vorgaben in `:root`; nur ein Wert an derselben Stelle ersetzt sie überall.
    if (set.length === 1 && only?.inRoot === true && HEX_COLOUR.test(only.value)) {
      values.set(name, only.value);
    } else {
      unusable.push(name);
    }
  }
  const findings: Finding[] = [];
  if (unusable.length > 0) {
    findings.push([
      'brand-colours',
      `marke.css setzt ${unusable.join(', ')} nicht genau einmal in :root als sechsstelligen Hex-Wert`,
    ]);
  }
  const bypassing = declarations.some(
    ({ property, value }) => !isBrandColour(property) && COLOUR_LITERAL.test(value),
  );
  if (bypassing) {
    findings.push(['brand-colours', 'marke.css nennt eine Farbe außerhalb der Markenwerte']);
  }
  return { values, findings };
}

// Der gemeinsame Rahmen meldet dem Browser ein helles Schema. Auf dunklem Grund blieben Rollbalken und Bedienelemente
// des Browsers damit hell; ein dunkler Auftritt setzt deshalb `color-scheme: dark` in seinen Markenwerten, und nur er.
// Dunkel ist ein Grund, von dem sich Weiß stärker abhebt als Schwarz.
function schemeFindings(declarations: readonly Declaration[], values: BrandValues): Finding[] {
  const set = declarations.filter((declaration) => declaration.property === 'color-scheme');
  const [only] = set;
  const declared = only === undefined ? 'light' : only.value.toLowerCase();
  const readable = set.length <= 1 && only?.inRoot !== false;
  if (!readable || (declared !== 'light' && declared !== 'dark')) {
    return [
      ['colour-scheme', 'marke.css setzt color-scheme nicht einmal in :root als light oder dark'],
    ];
  }
  const ground = values.get('--marke-grund');
  // Ein fehlender oder unlesbarer Grund ist schon als Verstoß der Markenfarben gemeldet.
  if (ground === undefined) return [];
  const needed = contrastRatio(ground, WHITE) > contrastRatio(ground, BLACK) ? 'dark' : 'light';
  if (declared === needed) return [];
  return [
    [
      'colour-scheme',
      needed === 'dark'
        ? 'der dunkle Grund braucht color-scheme: dark in :root von marke.css'
        : 'color-scheme: dark in marke.css passt nicht zum hellen Grund',
    ],
  ];
}

function contrastFindings(values: BrandValues): Finding[] {
  return CONTRAST_PAIRS.flatMap(([foreground, background, min]): Finding[] => {
    const front = values.get(foreground);
    const back = values.get(background);
    // Eine fehlende oder unlesbare Farbe ist schon als Verstoß der Markenfarben gemeldet.
    if (front === undefined || back === undefined || contrastRatio(front, back) >= min) return [];
    const needed = String(min).replace('.', ',');
    return [['contrast', `Kontrast von ${foreground} auf ${background} liegt unter ${needed}:1`]];
  });
}

// Die folgenden Verbote in `marke.css` sind eine Prüfung gegen Versehen, keine Sicherheitsgrenze: CSS kennt viele
// Wege, etwas unsichtbar zu machen oder einen Rahmen zu entfernen, und ein Muster über den Text sieht nur die
// naheliegenden. Sie fangen ab, womit ein Auftritt den Fokus-Rahmen, die Kennzeichnung der Links oder einen
// Pflichtteil der Bausteine aus Versehen abschaltet. Ob die Pflichtteile am Ende sichtbar sind, lässt sich nur im
// Browser prüfen.
const IMPORTANT = /!\s*important/i;
// Ganz gesperrt, gleich mit welchem Wert: Jede Deckkraft unter 1 verfälscht den Kontrast, der aus den Markenfarben
// nachgerechnet wird, auch wenn sie nichts versteckt. `clip` und `clip-path` bleiben gesperrt, bis ein Auftritt sie
// wirklich braucht; dann wird die Regel am Wert geprüft.
const HIDING_PROPERTIES = new Set(['opacity', 'clip', 'clip-path']);

const startsWithProperty = (property: string, family: string): boolean =>
  property === family || property.startsWith(`${family}-`);

function hides({ property, value }: Declaration): boolean {
  if (property === 'display') return /^none\b/i.test(value);
  if (property === 'visibility') return /^(?:hidden|collapse)\b/i.test(value);
  return HIDING_PROPERTIES.has(property);
}

function guardFindings(css: string, declarations: readonly Declaration[]): Finding[] {
  const findings: Finding[] = [];
  const switchesOff = declarations.some(
    ({ property }) =>
      startsWithProperty(property, 'outline') || startsWithProperty(property, 'text-decoration'),
  );
  if (switchesOff || IMPORTANT.test(css)) {
    findings.push([
      'focus-and-links',
      'marke.css greift in Fokus-Rahmen oder Link-Kennzeichnung ein (outline, text-decoration, !important)',
    ]);
  }
  if (declarations.some(hides)) {
    findings.push(['nothing-hidden', 'marke.css blendet etwas aus']);
  }
  return findings;
}

function markeFindings(markeCss: string): Finding[] {
  const css = markeCss.replace(CSS_COMMENT, keepText);
  const declarations = declarationsOf(css);
  const colours = brandColours(declarations);
  return [
    ...colours.findings,
    ...schemeFindings(declarations, colours.values),
    ...contrastFindings(colours.values),
    ...guardFindings(css, declarations),
  ];
}

export function checkAuftrittSource(source: AuftrittSourceTexts): ContractViolation[] {
  const parts = partsOf(source.startseite);
  return violations(source.key, [
    ...fileFindings(source.files),
    ...startseiteFindings(parts, source.startseite),
    ...menuDataFindings(source, parts),
    ...markeFindings(source.markeCss),
  ]);
}

// --- Gerenderte Startseite -------------------------------------------------------------------------------------------

// Die Prüfung liest das HTML, das die gemeinsamen Bausteine zeichnen; sie hängt deshalb an deren Klassen (`gericht`,
// `gericht-name`, `allergene`). Text der Karte ist dort maskiert, ein `<` im HTML ist also immer ein Element.
const ATTRIBUTES = `((?:[^>"']|"[^"]*"|'[^']*')*)`;
const ANCHOR = new RegExp(`<a(?=[\\s>])${ATTRIBUTES}>([\\s\\S]*?)</a\\s*>`, 'gi');
const LINK = new RegExp(`<link(?=[\\s>/])${ATTRIBUTES}>`, 'gi');
const LIST_ITEM = new RegExp(`<li(?=[\\s>])${ATTRIBUTES}>`, 'gi');
const HEADING = new RegExp(`<h4(?=[\\s>])${ATTRIBUTES}>([\\s\\S]*?)</h4\\s*>`, 'gi');
const PARAGRAPH = new RegExp(`<p(?=[\\s>])${ATTRIBUTES}>([\\s\\S]*?)</p\\s*>`, 'gi');
const SPAN = new RegExp(`<span(?=[\\s>])${ATTRIBUTES}>[\\s\\S]*?</span\\s*>`, 'gi');
const ROW = /<tr(?=[\s>])[^>]*>([\s\S]*?)<\/tr\s*>/gi;
const CELL = /<t[hd](?=[\s>])[^>]*>([\s\S]*?)<\/t[hd]\s*>/gi;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const ENTITY = /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi;
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};
const OWN_STYLE_OR_SCRIPT_TAG = /<style\b|<script\b|<[a-z][^<>]*\sstyle\s*=/i;
const SITE_STYLESHEETS = new Set(['/bausteine.css', '/marke.css']);
const LEGAL_PATHS = ['/impressum', '/datenschutz'] as const;

function attributesOf(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of text.matchAll(ATTRIBUTE)) {
    found.set((match[1] ?? '').toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
  }
  return found;
}

const hasClass = (attributes: string, name: string): boolean =>
  (attributesOf(attributes).get('class') ?? '').split(/\s+/).includes(name);

// Leerraum zählt nicht, auch nicht das geschützte Leerzeichen zwischen Betrag und Währung.
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

function decodeEntity(entity: string, decimal?: string, hex?: string, name?: string): string {
  if (name !== undefined) return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
  const code =
    decimal === undefined ? Number.parseInt(hex ?? '', 16) : Number.parseInt(decimal, 10);
  return Number.isInteger(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

const textOf = (html: string): string =>
  plain(html.replace(/<[^>]*>/g, '').replace(ENTITY, decodeEntity));

const withoutSpan = (html: string, className: string): string =>
  html.replace(SPAN, (span: string, attributes: string) =>
    hasClass(attributes, className) ? '' : span,
  );

// Sichtbar heißt hier: nicht `hidden`, nicht vor Vorlesern versteckt und mit Text.
function hasVisibleLink(html: string, path: string): boolean {
  return [...html.matchAll(ANCHOR)].some((match) => {
    const attributes = attributesOf(match[1] ?? '');
    return (
      attributes.get('href') === path &&
      !attributes.has('hidden') &&
      (attributes.get('aria-hidden') ?? 'false') === 'false' &&
      textOf(match[2] ?? '') !== ''
    );
  });
}

interface DrawnItem {
  readonly name: string;
  readonly html: string;
}

// Je gezeichnetem Gericht sein Stück HTML, vom Beginn des Gerichts bis zum nächsten.
function drawnItems(html: string): DrawnItem[] {
  const starts = [...html.matchAll(LIST_ITEM)]
    .filter((match) => hasClass(match[1] ?? '', 'gericht'))
    .map((match) => match.index);
  return starts.map((start, index) => {
    const block = html.slice(start, starts[index + 1] ?? html.length);
    const heading = [...block.matchAll(HEADING)].find((match) =>
      hasClass(match[1] ?? '', 'gericht-name'),
    );
    return { name: textOf(withoutSpan(heading?.[2] ?? '', 'gericht-nummer')), html: block };
  });
}

function showsSizes(drawn: DrawnItem, item: ItemView): boolean {
  const rows = [...drawn.html.matchAll(ROW)].map((row) =>
    [...(row[1] ?? '').matchAll(CELL)].map((cell) => textOf(cell[1] ?? '')),
  );
  return item.sizes.every((size) =>
    rows.some((cells) => cells.includes(plain(size.name)) && cells.includes(plain(size.price))),
  );
}

function showsAllergens(drawn: DrawnItem, item: ItemView): boolean {
  const lines = [...drawn.html.matchAll(PARAGRAPH)]
    .filter((match) => hasClass(match[1] ?? '', 'allergene'))
    .map((match) => textOf(withoutSpan(match[2] ?? '', 'allergene-titel')));
  return lines.length > 0 && lines.every((line) => line === plain(item.allergenText));
}

function menuFindings(html: string, menu: PublicMenu): Finding[] {
  // Dasselbe Anzeige-Modell, aus dem die Bausteine zeichnen: Verglichen werden die fertigen Texte.
  const items = toMenuView(menu).categories.flatMap((category) => category.items);
  const unmatched = drawnItems(html);
  let complete = true;
  let allergens = true;
  for (const item of items) {
    // Je Gericht der Karte ein eigenes gezeichnetes Gericht, auch wenn zwei gleich heißen.
    const index = unmatched.findIndex((drawn) => drawn.name === plain(item.name));
    const [drawn] = index < 0 ? [] : unmatched.splice(index, 1);
    if (drawn === undefined || !showsSizes(drawn, item)) complete = false;
    if (drawn !== undefined && !showsAllergens(drawn, item)) allergens = false;
  }
  const findings: Finding[] = [];
  if (!complete) {
    findings.push([
      'menu-shown',
      'die Startseite zeigt nicht jedes Gericht der Karte mit Größen und Preisen',
    ]);
  }
  if (!allergens) {
    findings.push([
      'allergens-per-item',
      'die Startseite zeigt nicht bei jedem Gericht seine Allergene',
    ]);
  }
  return findings;
}

function loadsOwnStylesheet(html: string): boolean {
  return [...html.matchAll(LINK)].some((match) => {
    const attributes = attributesOf(match[1] ?? '');
    const rel = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/);
    return rel.includes('stylesheet') && !SITE_STYLESHEETS.has(attributes.get('href') ?? '');
  });
}

export function checkRenderedStartseite(page: RenderedStartseite): ContractViolation[] {
  const findings: Finding[] = [];
  const missing = LEGAL_PATHS.filter((path) => !hasVisibleLink(page.html, path));
  if (missing.length > 0) {
    findings.push(['legal-links', `die Startseite zeigt keinen Link zu ${missing.join(', ')}`]);
  }
  findings.push(...menuFindings(page.html, page.menu));
  if (OWN_STYLE_OR_SCRIPT_TAG.test(page.html) || loadsOwnStylesheet(page.html)) {
    findings.push([
      'no-own-style-or-script',
      'die Startseite bringt eigenen Stil oder ein Skript mit',
    ]);
  }
  return violations(page.key, findings);
}
