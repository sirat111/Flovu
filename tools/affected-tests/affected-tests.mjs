// Welche Tests vor dem Hochladen auf dem PC laufen. Die volle Kette fährt GitHub; hier zählt, dass ein Fehler in dem,
// was gerade geändert wurde, nach wenigen Minuten auffällt.
//
// Einstellungen, Abläufe und Doku erreicht kein Import: Dort zählt, welcher Test den Dateinamen nennt.
//
// Ohne Datenbank: was laut Importen von der Änderung abhängt und im selben Paket liegt. Ohne die zweite Bedingung liefe
// fast alles: Über die Sammeldateien von `schemas` und `core` hängt beinahe jeder Test an jeder Änderung dort.
// Mit Datenbank: über den Dateinamen. Importe taugen dafür nicht, diese Tests laden den ganzen Kern oder die ganze API.
/**
 * @typedef {import('../quick-check/plan.mjs').ChangedPath} ChangedPath
 * @typedef {{ green: boolean, chosen: number, skipped: number, left: number }} Outcome
 */

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** Eine Änderung hieran lässt Vitest alle Tests starten. */
const TEST_RUNNER_SETTINGS = /(?:^|\/)vite(?:st)?\.config\.[cm]?[jt]s$/;
const TEST = /\.test\.(?:tsx?|mjs)$/;
const DB_TEST = /\.db\.test\.ts$/;
const PACKAGE =
  /^(?:packages\/modules\/[^/]+|(?:packages|apps|tools)\/[^/]+|\.claude\/hooks)(?=\/)/;
/** Einstellungen, von denen jeder Test abhängen kann. */
const REPO_SETTINGS =
  /(?:^|\/)(?:package\.json|pnpm-(?:lock|workspace)\.yaml|tsconfig[^/]*\.json)$/;
const SERVER_SOURCE =
  /^(?:packages|apps\/(?!web-))[^.]*\/(?:src|ops|seed|demo)\/(?:.*\/)?([^/]+)\.ts$/;
/** Datenbank selbst und Hilfsdateien der Tests: Ein Fehler darin trifft viele Datenbank-Tests, keiner heißt so. */
const DATABASE_BASIS =
  /^(?:packages\/db\/migrations\/(?!meta\/)|docker\/postgres\/|(?:packages|apps\/(?!web-))[^.]*\/test\/)/;
const NOTHING = 'Kein Test gelaufen: Zu dieser Änderung ist keiner zugeordnet.';
/** Unter Windows nimmt die Shell rund 8.190 Zeichen je Befehl. */
const LIST_LENGTH = 6000;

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
 * @param {string[]} paths
 * @param {string[]} toolTests
 */
export function toolTestsFor(paths, toolTests) {
  const packages = new Set(paths.map(packageOf));
  return toolTests.filter((test) => packages.has(packageOf(test)));
}

/**
 * @param {string[]} paths
 * @param {string[]} dbTests
 */
export function dbTestsFor(paths, dbTests) {
  const names = paths
    .map((path) => (TEST.test(path) ? undefined : SERVER_SOURCE.exec(path)?.[1]))
    .filter((name) => name !== undefined && name !== 'index');
  return dbTests.filter(
    (test) =>
      paths.includes(test) ||
      names.some(
        (name) => fileName(test).startsWith(`${name}.`) || fileName(test).startsWith(`${name}-`),
      ),
  );
}

/**
 * Ob ein Fehler in der Datei erst an der echten Datenbank auffallen kann. Schemas prüfen Tests ohne Datenbank,
 * Sammeldateien reichen nur weiter.
 * @param {string} path
 */
function needsDatabase(path) {
  if (TEST.test(path) || path.startsWith('packages/schemas/')) return false;
  return DATABASE_BASIS.test(path) || (SERVER_SOURCE.exec(path)?.[1] ?? 'index') !== 'index';
}

/**
 * Ob eine Testdatei ganz abgeschaltet ist: Dann prüft sie nichts und zählt nicht als Test zu einer Änderung.
 * @param {string} text
 */
export const isSwitchedOff = (text) =>
  /^describe\.skip\(/m.test(text) && !/^(?:describe|it|test)(?:\.(?!skip\()[^(]*)?\(/m.test(text);

/**
 * Das Ergebnis eines Laufs aus dem Stand jeder Datei. Rot ist auch, was gewählt war und nicht zu Ende lief.
 * @param {string[]} files
 * @param {Map<string, string>} states
 */
export function judge(files, states) {
  const results = [...states.values()];
  const missing = files.filter(
    (path) => !['passed', 'skipped', 'failed'].includes(states.get(path) ?? ''),
  );
  return {
    green: missing.length === 0 && !results.includes('failed'),
    skipped: results.filter((state) => state === 'skipped').length,
    missing,
  };
}

/**
 * Teilt eine Dateiliste so, dass jeder Teil in eine Befehlszeile passt.
 * @param {string[]} files
 */
export function batchesOf(files) {
  /** @type {string[][]} */
  const batches = [];
  let length = Infinity;
  for (const file of files) {
    length += file.length + 1;
    if (length > LIST_LENGTH) {
      batches.push([]);
      length = file.length;
    }
    batches.at(-1)?.push(file);
  }
  return batches;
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
  const paths = changed.map(({ path }) => path);
  const sources = sourcesOf(changed);
  const readers = testsNaming(readAsText(changed));
  const tools = toolTestsFor(paths, toolTests);
  const unassigned = paths.filter(
    (path) => needsDatabase(path) && dbTestsFor([path], dbTests).length === 0,
  );
  const files = [
    ...new Set([...dbTestsFor(paths, dbTests), ...readers.filter((path) => DB_TEST.test(path))]),
  ];
  if (sources.length + readers.length + tools.length + files.length + unassigned.length === 0) {
    say(NOTHING);
    return true;
  }

  const plain = await withoutDatabase(sources, (affected) => [
    ...new Set([
      ...nearTests(sources, affected),
      ...tools,
      ...readers.filter((path) => !DB_TEST.test(path)),
    ]),
  ]);
  const dbGreen = files.length === 0 || (await withDatabase(files));

  const open = [
    ...(plain.skipped > 0 ? [`${testFiles(plain.skipped)} übersprungen`] : []),
    ...(plain.left > 0 ? [`${testFiles(plain.left)} aus anderen Paketen`] : []),
    ...(paths.some((path) => REPO_SETTINGS.test(path) || TEST_RUNNER_SETTINGS.test(path))
      ? ['alle übrigen Tests, obwohl geänderte Einstellungen jeden betreffen können']
      : []),
    'die übrigen Datenbank-Tests',
    'Tests, die ganze Ordner als Text lesen',
  ];
  say(
    `Nicht gelaufen: ${open.join(', ')} und Browser-Tests. Das prüft GitHub, Browser-Tests nur bei geänderter Oberfläche.`,
  );
  if (unassigned.length > 0) {
    const isMigration = (/** @type {string} */ path) => path.endsWith('.sql');
    const list = [
      ...unassigned.filter(isMigration),
      ...unassigned.filter((path) => !isMigration(path)),
    ];
    say(
      `Kein Datenbank-Test zugeordnet, passende selbst wählen (pnpm check:throwaway test:db <Datei>):\n${list.map((path) => `- ${path}`).join('\n')}`,
    );
  }
  const red = [
    ...(plain.green ? [] : ['Tests ohne Datenbank']),
    ...(dbGreen ? [] : ['Tests mit Datenbank']),
  ];
  if (red.length > 0) {
    say(`Betroffene Tests rot: ${red.join(', ')}. Die Ursache steht weiter oben.`);
  } else if (plain.chosen + files.length === 0) {
    say(NOTHING);
  } else {
    say(`Betroffene Tests grün: ${testFiles(plain.chosen)} ohne, ${files.length} mit Datenbank.`);
  }
  return red.length === 0;
}
