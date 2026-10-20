import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Regel 9 sinngemaess fuer das Design-System: tokens.css/bausteine.css sind die EINZIGE Quelle fuer
// Farben und Bausteine. Das eigene App-CSS bindet sie ein (per Alias) und beschreibt nur das
// Seitenlayout — es definiert keine CSS-Variablen (also auch keine Tokens) neu und setzt keine festen
// Farbwerte, sondern nimmt Farben ausschliesslich ueber var(--...) aus den Tokens.
// Diese Tests lesen alle CSS-Dateien unter apps/web-staff/src (nicht die eingebundenen docs-Dateien).

const srcDir = fileURLToPath(new URL('../src', import.meta.url));

function cssFilesUnder(dir: string): readonly string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = `${dir}/${entry}`;
    if (statSync(full).isDirectory()) {
      out.push(...cssFilesUnder(full));
    } else if (entry.endsWith('.css')) {
      out.push(full);
    }
  }
  return out;
}

// Block-Kommentare entfernen und @import-Zeilen (dort steht der Alias-Pfad) ausklammern, damit die
// Pruefungen nur echten Regelinhalt sehen.
function normalize(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('@import'))
    .join('\n');
}

// var(...)-Aufrufe (auch verschachtelte) aus einem Wert entfernen, damit z. B. var(--brand-teal) den
// Farbnamen "teal" NICHT als festen Farbwert erscheinen laesst.
function stripVar(value: string): string {
  let out = value;
  let previous = '';
  while (out !== previous) {
    previous = out;
    out = out.replace(/var\([^()]*\)/g, ' ');
  }
  return out;
}

// Erlaubte Farb-Schluesselwoerter (neben var(--...)). Alles andere Farbartige faellt auf.
const ALLOWED_COLOR_KEYWORDS = new Set([
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'currentcolor',
  'transparent',
  'none',
]);

// Farb-Eigenschaften, deren Wert eine Farbe traegt (inkl. Kurzformen background/box-shadow).
const COLOR_PROPS = new Set([
  'color',
  'background',
  'background-color',
  'border-color',
  'outline-color',
  'fill',
  'stroke',
  'box-shadow',
]);

// Standard-CSS-Farbnamen (benannte Farben). Keiner davon ist ein Layout-Schluesselwort, darum ohne
// Fehlalarm fuer background/box-shadow (repeat, inset, center, cover, ...).
const NAMED_COLORS = new Set([
  'aliceblue',
  'antiquewhite',
  'aqua',
  'aquamarine',
  'azure',
  'beige',
  'bisque',
  'black',
  'blanchedalmond',
  'blue',
  'blueviolet',
  'brown',
  'burlywood',
  'cadetblue',
  'chartreuse',
  'chocolate',
  'coral',
  'cornflowerblue',
  'cornsilk',
  'crimson',
  'cyan',
  'darkblue',
  'darkcyan',
  'darkgoldenrod',
  'darkgray',
  'darkgreen',
  'darkgrey',
  'darkkhaki',
  'darkmagenta',
  'darkolivegreen',
  'darkorange',
  'darkorchid',
  'darkred',
  'darksalmon',
  'darkseagreen',
  'darkslateblue',
  'darkslategray',
  'darkslategrey',
  'darkturquoise',
  'darkviolet',
  'deeppink',
  'deepskyblue',
  'dimgray',
  'dimgrey',
  'dodgerblue',
  'firebrick',
  'floralwhite',
  'forestgreen',
  'fuchsia',
  'gainsboro',
  'ghostwhite',
  'gold',
  'goldenrod',
  'gray',
  'green',
  'greenyellow',
  'grey',
  'honeydew',
  'hotpink',
  'indianred',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lavenderblush',
  'lawngreen',
  'lemonchiffon',
  'lightblue',
  'lightcoral',
  'lightcyan',
  'lightgoldenrodyellow',
  'lightgray',
  'lightgreen',
  'lightgrey',
  'lightpink',
  'lightsalmon',
  'lightseagreen',
  'lightskyblue',
  'lightslategray',
  'lightslategrey',
  'lightsteelblue',
  'lightyellow',
  'lime',
  'limegreen',
  'linen',
  'magenta',
  'maroon',
  'mediumaquamarine',
  'mediumblue',
  'mediumorchid',
  'mediumpurple',
  'mediumseagreen',
  'mediumslateblue',
  'mediumspringgreen',
  'mediumturquoise',
  'mediumvioletred',
  'midnightblue',
  'mintcream',
  'mistyrose',
  'moccasin',
  'navajowhite',
  'navy',
  'oldlace',
  'olive',
  'olivedrab',
  'orange',
  'orangered',
  'orchid',
  'palegoldenrod',
  'palegreen',
  'paleturquoise',
  'palevioletred',
  'papayawhip',
  'peachpuff',
  'peru',
  'pink',
  'plum',
  'powderblue',
  'purple',
  'rebeccapurple',
  'red',
  'rosybrown',
  'royalblue',
  'saddlebrown',
  'salmon',
  'sandybrown',
  'seagreen',
  'seashell',
  'sienna',
  'silver',
  'skyblue',
  'slateblue',
  'slategray',
  'slategrey',
  'snow',
  'springgreen',
  'steelblue',
  'tan',
  'teal',
  'thistle',
  'tomato',
  'turquoise',
  'violet',
  'wheat',
  'white',
  'whitesmoke',
  'yellow',
  'yellowgreen',
]);

// Farbfunktionen inkl. der modernen (oklch/oklab/lab/lch/hwb/color) — die sollen genauso auffallen.
const COLOR_FUNCTION = /\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|hwb|color)\s*\(/i;
const HEX_COLOR = /#[0-9a-fA-F]{3,8}\b/;

// Jede Deklaration (property: value) aus normalisiertem CSS herausloesen.
function declarations(css: string): ReadonlyArray<readonly [string, string]> {
  const out: Array<readonly [string, string]> = [];
  for (const m of css.matchAll(/([-a-zA-Z]+)\s*:\s*([^;{}]+)/g)) {
    out.push([(m[1] ?? '').toLowerCase(), (m[2] ?? '').trim()]);
  }
  return out;
}

// Ein Wert gilt als fester Farbwert, wenn nach Entfernen von var(...) und erlaubten Schluesselwoertern
// noch etwas Farbartiges uebrig ist: Hex, eine Farbfunktion oder ein benannter CSS-Farbname.
function hasHardcodedColor(value: string): boolean {
  const rest = stripVar(value);
  if (HEX_COLOR.test(rest)) return true;
  if (COLOR_FUNCTION.test(rest)) return true;
  for (const word of rest.toLowerCase().match(/[a-z][a-z-]*/g) ?? []) {
    if (ALLOWED_COLOR_KEYWORDS.has(word)) continue;
    if (NAMED_COLORS.has(word)) return true;
  }
  return false;
}

describe('design system binding', () => {
  it('es gibt mindestens eine eigene CSS-Datei, die das Design-System einbindet', () => {
    const files = cssFilesUnder(srcDir);
    expect(files.length).toBeGreaterThan(0);
    const bindsDesignSystem = files.some((f) => {
      const css = readFileSync(f, 'utf8');
      return css.includes('tokens.css') && css.includes('bausteine.css');
    });
    expect(bindsDesignSystem).toBe(true);
  });

  it('keine Definition einer CSS-Variable im App-CSS (Tokens nur ueber var() nutzen)', () => {
    const offenders: string[] = [];
    // Ohne CSS-Dateien liefe die Schleife leer und der Test waere grundlos gruen.
    expect(cssFilesUnder(srcDir).length).toBeGreaterThan(0);
    for (const f of cssFilesUnder(srcDir)) {
      const css = normalize(readFileSync(f, 'utf8'));
      // Eine Variablen-DEFINITION ist `--name:` (Doppelpunkt). Nutzung ist `var(--name)` — dort folgt
      // auf den Namen `)` oder `,`, nie `:`. Also faellt JEDE eigene Definition auf, nicht nur
      // --color-/--brand-, damit die App keine zweite Kopie irgendeines Tokens anlegt.
      const matches = css.match(/--[A-Za-z][\w-]*\s*:/g);
      if (matches) offenders.push(`${f}: ${matches.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('keine festen Farbwerte im App-CSS (Farben nur ueber var(--...) oder erlaubte Schluesselwoerter)', () => {
    const offenders: string[] = [];
    expect(cssFilesUnder(srcDir).length).toBeGreaterThan(0);
    for (const f of cssFilesUnder(srcDir)) {
      const css = normalize(readFileSync(f, 'utf8'));
      for (const [prop, value] of declarations(css)) {
        if (!COLOR_PROPS.has(prop)) continue;
        if (hasHardcodedColor(value)) offenders.push(`${f}: ${prop}: ${value}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
