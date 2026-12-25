// Welche Prüfungen eine Änderung braucht. Die Aufrufe stammen aus den Skripten in package.json, damit Kurzprüfung und
// `pnpm check` dasselbe prüfen. Typen, Lint und Format laufen nur über das, was die Änderung berührt.
const ENTRY = {
  tsc: 'node_modules/typescript/bin/tsc',
  depcruise: 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
  prettier: 'node_modules/prettier/bin/prettier.cjs',
  eslint: 'node_modules/eslint/bin/eslint.js',
};
/** Prüfen in Sekunden das ganze Repo und laufen deshalb immer. */
const WHOLE_REPO = [
  ['Doku-Grenzen', 'check:docs'],
  ['Migrationen', 'check:migrations'],
  ['Ist-Architektur', 'check:architektur'],
  ['Prozess-Spuren', 'check:traces'],
];
// Windows nimmt höchstens 32.767 Zeichen je Befehlszeile.
const MAX_PATH_CHARS = 24_000;

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TYPED = /\.(?:[cm]?[jt]s|[jt]sx|json)$/;
/** Ändern die Typen überall: Pakete, Fassungen, gemeinsame Einstellungen. */
const TYPES_EVERYWHERE = /(?:^|\/)package\.json$|^pnpm-(?:lock|workspace)\.yaml$|(?:^|\/)tsconfig[^/]*\.json$/;
const GRAPH = /^(?:apps|packages|tools)\/|^\.dependency-cruiser\.cjs$/;
const NO_TYPES = /^(?:docs|retell-ai|\.claude|\.github)\//;
const OWN_PROGRAM = /^apps\/(?:web-staff|web-operator|backup)\//;
/** Was die eigenständigen Typ-Teile lesen. Ein unbekannter Teil läuft bei jeder Änderung. */
const READS = new Map([
  ['tsconfig.typecheck.json', (path) => !OWN_PROGRAM.test(path) && !path.startsWith('e2e/')],
  ['e2e/tsconfig.json', (path) => !OWN_PROGRAM.test(path)],
  ['apps/web-staff/tsconfig.json', (path) => /^(?:apps\/web-staff|packages\/schemas)\//.test(path)],
  ['apps/web-operator/tsconfig.json', (path) => /^(?:apps\/web-operator|packages\/schemas)\//.test(path)],
  ['apps/backup/tsconfig.json', (path) => path.startsWith('apps/backup/')],
]);

/** Die Aufrufe eines Skripts aus package.json, je einer in Wörtern ohne Anführungszeichen und ohne den Befehlsnamen. */
function callsOf(scripts, name) {
  if (scripts[name] === undefined) throw new Error(`Skript \`${name}\` fehlt in package.json.`);
  return scripts[name].split('&&').map((command) => {
    const words = command.match(/"[^"]*"|\S+/g) ?? [];
    return words.slice(1).map((word) => word.replace(/^"(.*)"$/, '$1'));
  });
}

const configOf = (args) => args[args.indexOf('-p') + 1];

/** Die Einstellungsdateien aller Teile von `pnpm typecheck`. */
export const typeProjects = (scripts) => callsOf(scripts, 'typecheck').map(configOf);

function needsTypes(config, paths) {
  const reads = READS.get(config);
  if (reads === undefined) return true;
  return paths.some((path) => TYPES_EVERYWHERE.test(path) || (TYPED.test(path) && !NO_TYPES.test(path) && reads(path)));
}

function inParts(paths) {
  const parts = [[]];
  let size = 0;
  for (const path of paths) {
    if (size + path.length > MAX_PATH_CHARS) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1).push(path);
    size += path.length + 1;
  }
  return parts;
}

function overFiles(name, script, tool, args, paths, repair) {
  if (paths.length === 0) return [];
  const parts = inParts(paths);
  return parts.map((part, i) => ({
    name: parts.length === 1 ? name : `${name} ${i + 1}/${parts.length}`,
    script,
    entry: ENTRY[tool],
    args: [...args, '--', ...part],
    repair,
  }));
}

/** ESLint-Aufruf aus dem Skript `lint`, ohne „das ganze Repo“ (`.`) und ohne eigene Arbeiter: Für wenige Dateien kosten sie mehr, als sie bringen. */
function lintArgs(scripts) {
  const [words] = callsOf(scripts, 'lint');
  return [...words.filter((word) => word !== '.' && !word.startsWith('--concurrency')), '--no-warn-ignored'];
}

/** `changed` aus `changedPaths`, `scripts` aus package.json. */
export function planChecks({ changed, scripts }) {
  const paths = changed.map(({ path }) => path);
  const existing = changed.filter(({ exists }) => exists).map(({ path }) => path);
  const notes = [];
  if (paths.some((path) => path === 'eslint.config.mjs' || path.startsWith('tools/lint-limits/'))) {
    notes.push('Lint-Regeln geändert: Das ganze Repo prüft erst `pnpm lint`.');
  }
  if (paths.some((path) => /^\.prettier/.test(path))) {
    notes.push('Format-Regeln geändert: Das ganze Repo prüft erst `pnpm format:check`.');
  }

  const types = callsOf(scripts, 'typecheck')
    .filter((args) => needsTypes(configOf(args), paths))
    .map((args) => ({
      name: `Typen (${configOf(args)})`,
      script: 'typecheck',
      entry: ENTRY.tsc,
      args: [ENTRY.tsc, ...args],
      repair: `Typfehler beheben, dann: pnpm exec tsc ${args.join(' ')}`,
    }));
  const lint = overFiles(
    'Lint',
    'lint',
    'eslint',
    lintArgs(scripts),
    existing.filter((path) => CODE.test(path)),
    'pnpm exec eslint --fix <Datei>, den Rest von Hand',
  );
  const format = overFiles(
    'Format',
    'format:check',
    'prettier',
    [ENTRY.prettier, '--check', '--ignore-unknown'],
    existing,
    'pnpm exec prettier --write <Datei>',
  );
  const boundaries = paths.some((path) => GRAPH.test(path))
    ? [
        {
          name: 'Modulgrenzen',
          script: 'depcruise',
          entry: ENTRY.depcruise,
          args: [ENTRY.depcruise, ...callsOf(scripts, 'depcruise')[0]],
          repair: 'Import entfernen, Module sprechen über Events des Kerns; dann: pnpm depcruise',
        },
      ]
    : [];
  const wholeRepo = WHOLE_REPO.map(([name, script]) => {
    const [args] = callsOf(scripts, script);
    return { name, script, entry: args[0], args, repair: `Meldung folgen, dann: pnpm ${script}` };
  });
  // Teures zuerst, damit am Ende nicht alle auf den längsten warten.
  return { jobs: [...types, ...lint, ...boundaries, ...format, ...wholeRepo], notes };
}
