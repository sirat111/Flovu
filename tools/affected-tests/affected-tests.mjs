// Welche Tests vor dem Hochladen auf dem PC laufen. Alle laufen auf GitHub; hier zählt, dass ein Fehler in dem, was
// gerade geändert wurde, nach wenigen Minuten auffällt.
//
// Einstellungen, Abläufe und Doku erreicht kein Import: Dort zählt, welcher Test den Dateinamen nennt.
//
// Ohne Datenbank: was laut Importen von der Änderung abhängt und im selben Paket liegt. Ohne die zweite Bedingung liefe
// fast alles: Über die Sammeldateien von `schemas` und `core` hängt beinahe jeder Test an jeder Änderung dort.
// Mit Datenbank: über den Dateinamen. Importe taugen dafür nicht, diese Tests laden den ganzen Kern oder die ganze API.
import { globPattern, LOCAL_RULES } from '../../.claude/hooks/lib/high-risk.mjs';

/**
 * @typedef {import('../quick-check/plan.mjs').ChangedPath} ChangedPath
 * @typedef {{ green: boolean, chosen: number, left: number }} Outcome
 */

/** Bereiche, in denen ein Fehler oft erst an der echten Datenbank auffällt. */
export const DB_AREAS = [
  'Datenbank und Mandantentrennung',
  'Geld',
  'Anmeldung und Rechte',
  'Telefon-KI',
  'Personendaten',
];

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** Eine Änderung hieran lässt Vitest alle Tests starten. */
const TEST_RUNNER_SETTINGS = /(?:^|\/)vite(?:st)?\.config\.[cm]?[jt]s$/;
const TEST = /\.test\.(?:tsx?|mjs)$/;
const DB_TEST = /\.db\.test\.ts$/;
const PACKAGE =
  /^(?:packages\/modules\/[^/]+|(?:packages|apps|tools)\/[^/]+|\.claude\/hooks)(?=\/)/;
const SERVER_SOURCE = /^(?:packages|apps\/(?!web-))[^.]*\/src\/(?:.*\/)?([^/]+)\.ts$/;

/** @param {ChangedPath[]} changed */
export const sourcesOf = (changed) =>
  changed
    .filter(({ path, exists }) => exists && CODE.test(path) && !TEST_RUNNER_SETTINGS.test(path))
    .map(({ path }) => path);

/** @param {string} path */
const packageOf = (path) => PACKAGE.exec(path)?.[0];
/** @param {string} path */
const fileName = (path) => path.slice(path.lastIndexOf('/') + 1);

/**
 * Namen der geänderten Dateien, die kein Import erreicht: Einstellungen, Abläufe, Skripte, Doku. Ein Test, der eine
 * davon als Text liest, nennt ihren Namen.
 * @param {ChangedPath[]} changed
 */
export const readAsText = (changed) => [
  ...new Set(
    changed
      .map(({ path }) => path)
      .filter(
        (path) =>
          !CODE.test(path) || TEST_RUNNER_SETTINGS.test(path) || packageOf(path) === undefined,
      )
      .map(fileName),
  ),
];

/**
 * @param {string[]} sources
 * @param {string[]} affected
 */
export function nearTests(sources, affected) {
  const packages = new Set(sources.map(packageOf));
  return affected.filter((test) => {
    const home = packageOf(test);
    return sources.includes(test) || (home !== undefined && packages.has(home));
  });
}

/**
 * Alle Tests eines geänderten Werkzeugs: Viele starten es als eigenes Programm, davon weiß der Importgraph nichts.
 * @param {string[]} sources
 * @param {string[]} toolTests
 */
export function toolTestsFor(sources, toolTests) {
  const packages = new Set(sources.map(packageOf));
  return toolTests.filter((test) => packages.has(packageOf(test)));
}

/**
 * @param {string[]} sources
 * @param {string[]} dbTests
 */
export function dbTestsFor(sources, dbTests) {
  const names = sources
    .map((path) => (TEST.test(path) ? undefined : SERVER_SOURCE.exec(path)?.[1]))
    .filter((name) => name !== undefined && name !== 'index');
  return dbTests.filter(
    (test) =>
      sources.includes(test) ||
      names.some(
        (name) => fileName(test).startsWith(`${name}.`) || fileName(test).startsWith(`${name}-`),
      ),
  );
}

/**
 * Was je Bereich geändert ist; Bereiche ohne Änderung fehlen.
 * @param {ChangedPath[]} changed
 */
function changedByArea(changed) {
  /** @type {Map<string, string[]>} */
  const areas = new Map();
  for (const area of DB_AREAS) {
    const patterns = LOCAL_RULES[area].map(globPattern);
    const paths = changed
      .map(({ path }) => path)
      .filter((path) => patterns.some((pattern) => pattern.test(path)));
    if (paths.length > 0) areas.set(area, paths);
  }
  return areas;
}

/** @param {number} count */
const testFiles = (count) => `${count} ${count === 1 ? 'Testdatei' : 'Testdateien'}`;

/**
 * Fährt beide Teile, auch wenn der erste rot ist, und sagt, was offen bleibt. `true` heißt grün.
 * @param {{
 *   changed: ChangedPath[],
 *   dbTests: string[],
 *   toolTests: string[],
 *   testsNaming: (names: string[]) => string[],
 *   withoutDatabase: (sources: string[], choose: (affected: string[]) => string[]) => Promise<Outcome>,
 *   withDatabase: (files: string[]) => Promise<boolean>,
 *   say: (line: string) => void,
 * }} options
 */
export async function runAffected({
  changed,
  dbTests,
  toolTests,
  testsNaming,
  withoutDatabase,
  withDatabase,
  say,
}) {
  const sources = sourcesOf(changed);
  const areas = changedByArea(changed);
  const readers = testsNaming(readAsText(changed));
  if (sources.length === 0 && areas.size === 0 && readers.length === 0) {
    say('Kein Code gegenüber origin/main geändert, keine Tests nötig.');
    return true;
  }

  const plain = await withoutDatabase(sources, (affected) => [
    ...new Set([
      ...nearTests(sources, affected),
      ...toolTestsFor(sources, toolTests),
      ...readers.filter((path) => !DB_TEST.test(path)),
    ]),
  ]);
  const files = [
    ...new Set([...dbTestsFor(sources, dbTests), ...readers.filter((path) => DB_TEST.test(path))]),
  ];
  const dbGreen = files.length === 0 || (await withDatabase(files));

  say(
    `Nicht gelaufen: ${plain.left > 0 ? `${testFiles(plain.left)} aus anderen Paketen, ` : ''}Tests, die ganze Ordner als Text lesen, und Browser-Tests. Das prüft GitHub, Browser-Tests nur bei geänderter Oberfläche.`,
  );
  const uncovered = [...areas].filter(([, paths]) => dbTestsFor(paths, dbTests).length === 0);
  if (uncovered.length > 0) {
    say(
      `Kein Datenbank-Test zugeordnet, obwohl geändert: ${uncovered.map(([area]) => area).join(', ')}. Passende selbst wählen: pnpm check:throwaway test:db <Datei>`,
    );
  }
  const red = [
    ...(plain.green ? [] : ['Tests ohne Datenbank']),
    ...(dbGreen ? [] : ['Tests mit Datenbank']),
  ];
  say(
    red.length > 0
      ? `Betroffene Tests rot: ${red.join(', ')}.`
      : `Betroffene Tests grün: ${testFiles(plain.chosen)} ohne, ${files.length} mit Datenbank.`,
  );
  return red.length === 0;
}
