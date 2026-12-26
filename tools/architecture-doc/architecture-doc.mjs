// Ist-Architektur aus dem Repo ableiten und gegen `docs/architektur/ist.md` prüfen.
//
// Erzeugt wird nur, was sich ohne Urteil aus dem Dateisystem ablesen lässt: die Bausteine (Ordner mit
// package.json unter apps/, packages/, packages/modules/), ihre Abhängigkeiten untereinander, die
// Ordner unter src/ und die Namen der maschinell geprüften Abhängigkeitsregeln. Alles andere in der
// Datei (Zweck je Baustein, Abläufe, Abweichungen vom Ziel) schreibt der Agent `architektur-chronist`;
// hier wird nur geprüft, dass es zum Repo passt.

export const DOC_PATH = 'docs/architektur/ist.md';
export const BEGIN = '<!-- BEGIN:erzeugt (pnpm gen:architektur) -->';
export const END = '<!-- END:erzeugt -->';

const BLOCK_PARENTS = ['apps', 'packages', 'packages/modules'];
const PACKAGE_PARENTS = [...BLOCK_PARENTS, 'tools'];

/**
 * @typedef {{ listDirs: (path: string) => string[], readText: (path: string) => string | undefined, exists: (path: string) => boolean }} RepoFiles
 * @typedef {{ path: string, name: string, dependsOn: string[], folders: string[] }} Block
 * @param {string} a
 * @param {string} b
 */
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * @param {RepoFiles} fs
 * @param {string} dir
 */
function readPackage(fs, dir) {
  const text = fs.readText(`${dir}/package.json`);
  return text === undefined ? undefined : JSON.parse(text);
}

/**
 * @param {RepoFiles} fs
 * @param {string[]} parents
 */
function packageDirs(fs, parents) {
  return parents.flatMap((parent) =>
    fs
      .listDirs(parent)
      .map((name) => `${parent}/${name}`)
      .filter((dir) => fs.readText(`${dir}/package.json`) !== undefined),
  );
}

// `fs` ist hereingereicht (listDirs, readText, exists), damit die Ableitung ohne Dateisystem testbar ist.
/**
 * @param {RepoFiles} fs
 * @returns {Block[]}
 */
export function collectBlocks(fs) {
  const pathByName = new Map(
    packageDirs(fs, PACKAGE_PARENTS).map((dir) => [readPackage(fs, dir).name, dir]),
  );
  return packageDirs(fs, BLOCK_PARENTS)
    .map((dir) => {
      const pkg = readPackage(fs, dir);
      const dependsOn = Object.keys(pkg.dependencies ?? {})
        .filter((name) => pathByName.has(name))
        .map((name) => /** @type {string} */ (pathByName.get(name)))
        .sort(byText);
      return {
        path: dir,
        name: pkg.name,
        dependsOn,
        folders: fs.listDirs(`${dir}/src`).sort(byText),
      };
    })
    .sort((a, b) => byText(a.path, b.path));
}

/** @param {string} depcruiseConfigText */
export function ruleNames(depcruiseConfigText) {
  return [...depcruiseConfigText.matchAll(/^\s*name:\s*'([^']+)'/gm)].map((m) => m[1]);
}

/** @param {string} path */
const nodeId = (path) => path.replace(/[^a-zA-Z0-9]/g, '_');
/** @param {string} text */
const code = (text) => `\`${text}\``;
/** @param {string[]} items */
const list = (items) => (items.length === 0 ? '–' : items.map(code).join(', '));

/**
 * @param {Block[]} blocks
 * @param {string[]} rules
 */
export function renderGenerated(blocks, rules) {
  const paths = new Set(blocks.map((b) => b.path));
  const nodes = new Set(blocks.flatMap((b) => [b.path, ...b.dependsOn]));
  const lines = [BEGIN, '', '```mermaid', 'flowchart TD'];
  for (const path of [...nodes].sort(byText)) lines.push(`  ${nodeId(path)}["${path}"]`);
  for (const block of blocks) {
    for (const dep of block.dependsOn) lines.push(`  ${nodeId(block.path)} --> ${nodeId(dep)}`);
  }
  lines.push(
    '```',
    '',
    '| Baustein | Paket | hängt ab von | Ordner unter `src/` |',
    '|---|---|---|---|',
  );
  for (const block of blocks) {
    lines.push(
      `| ${code(block.path)} | ${code(block.name)} | ${list(block.dependsOn)} | ${list(block.folders)} |`,
    );
  }
  const outside = [...nodes].filter((path) => !paths.has(path)).sort(byText);
  if (outside.length > 0) {
    lines.push('', `Kein Baustein, aber zur Laufzeit eingebunden: ${list(outside)}.`);
  }
  // Eine Regel je Zeile: Zwei Zweige mit je einer neuen Regel geraten so nicht in dieselbe Zeile.
  lines.push('', 'Maschinell geprüfte Abhängigkeitsregeln (`.dependency-cruiser.cjs`):', '');
  for (const rule of rules) lines.push(`- ${code(rule)}`);
  lines.push('', END);
  return lines.join('\n');
}

/** @param {string} text */
const normalize = (text) => text.replace(/\r\n/g, '\n');

/** @param {string} doc */
function generatedSpan(doc) {
  const start = doc.indexOf(BEGIN);
  const end = doc.indexOf(END);
  return start === -1 || end === -1 || end < start ? undefined : { start, end: end + END.length };
}

// Ersetzt den erzeugten Abschnitt; `undefined`, wenn die Marken fehlen.
/**
 * @param {string} doc
 * @param {string} generated
 */
export function applyGenerated(doc, generated) {
  const text = normalize(doc);
  const span = generatedSpan(text);
  return span === undefined
    ? undefined
    : text.slice(0, span.start) + generated + text.slice(span.end);
}

// Bausteine, die der handgeschriebene Teil beschreibt: Tabellenzeilen, deren erste Zelle ein Pfad ist.
/** @param {string} handwritten */
function describedBlocks(handwritten) {
  return new Set(
    [...handwritten.matchAll(/^\|\s*`((?:apps|packages)\/[^`]+)`\s*\|/gm)].map((m) => m[1]),
  );
}

const REF_ROOT = /^(?:apps|packages|deploy|tools|docs|\.claude)\//;
const REF_SHAPE = /^([^\s:*{#()]+)(?::([A-Za-z_$][\w$]*))?$/;

// Verweise der Form `pfad` oder `pfad:Symbol` im handgeschriebenen Teil. Was wie ein Verweis beginnt,
// aber die Form nicht trifft (`pfad:fn()`, `pfad#anker`), bliebe sonst still ungeprüft und wird gemeldet.
// Muster mit `*` gelten als Sammelangabe und sind ausgenommen.
/** @param {string} handwritten */
function references(handwritten) {
  /** @type {{ path: string, symbol: string | undefined }[]} */
  const refs = [];
  /** @type {string[]} */
  const malformed = [];
  for (const [, span] of handwritten.matchAll(/`([^`\n]+)`/g)) {
    if (!REF_ROOT.test(span) || span.includes('*')) continue;
    const match = REF_SHAPE.exec(span);
    if (match === null) malformed.push(span);
    else refs.push({ path: match[1], symbol: match[2] });
  }
  return { refs, malformed };
}

// Ganzes Wort, damit `poll` nicht schon durch `pollStatusOf` als vorhanden gilt.
/**
 * @param {string} text
 * @param {string} symbol
 */
function hasWord(text, symbol) {
  const escaped = symbol.replaceAll('$', String.raw`\$`);
  return new RegExp(String.raw`(?<![\w$])${escaped}(?![\w$])`).test(text);
}

/**
 * @param {string | undefined} doc
 * @param {Block[]} blocks
 * @param {string} generated
 * @param {RepoFiles} fs
 */
export function checkDoc(doc, blocks, generated, fs) {
  if (doc === undefined) return [`${DOC_PATH} fehlt.`];
  const text = normalize(doc);
  const span = generatedSpan(text);
  if (span === undefined) return [`${DOC_PATH}: Marken des erzeugten Abschnitts fehlen.`];

  const problems = [];
  if (text.slice(span.start, span.end) !== generated) {
    problems.push(
      'Der erzeugte Abschnitt passt nicht mehr zum Repo — `pnpm gen:architektur` ausführen.',
    );
  }

  const handwritten = text.slice(0, span.start) + text.slice(span.end);
  const described = describedBlocks(handwritten);
  for (const block of blocks) {
    if (!described.has(block.path)) problems.push(`Baustein ohne Beschreibung: ${block.path}`);
  }
  const known = new Set(blocks.map((b) => b.path));
  for (const path of described) {
    if (!known.has(path))
      problems.push(`Beschreibung für einen Baustein, den es nicht gibt: ${path}`);
  }

  const { refs, malformed } = references(handwritten);
  for (const span of new Set(malformed)) {
    problems.push(`Verweis nicht prüfbar, erwartet \`pfad\` oder \`pfad:Symbol\`: ${span}`);
  }
  const seen = new Set();
  for (const ref of refs) {
    const key = `${ref.path}:${ref.symbol ?? ''}`;
    if (seen.has(key) || described.has(ref.path)) continue;
    seen.add(key);
    if (!fs.exists(ref.path)) {
      problems.push(`Verweis auf einen Pfad, den es nicht gibt: ${ref.path}`);
    } else if (ref.symbol !== undefined && !hasWord(fs.readText(ref.path) ?? '', ref.symbol)) {
      problems.push(`${ref.path} enthält ${ref.symbol} nicht mehr.`);
    }
  }
  return problems;
}
