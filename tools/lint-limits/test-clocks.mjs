// Bremse gegen Tests, die auf einem vollen Rechner rot werden, obwohl nichts kaputt ist. Ein Test hat genau eine Uhr:
// seine Zeitgrenze in Vitest oder Playwright, die nur einen Hänger melden soll. Gemeldet werden die Muster, die eine
// zweite mitbringen; Umwege über Hüllen und Variablen (`promisify(execFile)`, `const options = …`) sieht die Regel nicht.
export const TEST_FILES = [
  '**/*.test.{ts,tsx,mjs}',
  '**/*.test-support.{ts,tsx,mjs}',
  '**/test/**/*.{ts,tsx,mjs}',
  'e2e/**/*.ts',
];
// Prüft Hooks gegen die Frist, nach der Claude Code sie abbricht: Dort ist die Dauer die Anforderung.
const HOOK_DEADLINES = '.claude/hooks/test/throwaway-repo.mjs';

const STARTS_PROCESS = '/^(spawn|exec|execFile|fork)(Sync)?$/';
const PROCESS_CLOCK = [
  `CallExpression[callee.name=${STARTS_PROCESS}] > ObjectExpression > Property[key.name='timeout']`,
  `CallExpression[callee.property.name=${STARTS_PROCESS}] > ObjectExpression > Property[key.name='timeout']`,
  "Property[key.name='signal'] > CallExpression[callee.object.name='AbortSignal'][callee.property.name='timeout']",
  "CallExpression[callee.name='setTimeout'] > :function CallExpression[callee.property.name='kill']",
];

const CLOCK = (name) =>
  `CallExpression.left[callee.object.name='${name}'][callee.property.name='now']`;
// `Date.now() - DAY_MS` ist ein Zeitpunkt, keine Dauer: Abgezogen wird dort eine Konstante.
const SINCE = "BinaryExpression[operator='-'][right.name=/[a-z]/]";
const STOPWATCH = [
  `BinaryExpression[operator='-'] > ${CLOCK('performance')}`,
  `CallExpression[callee.name='expect'] ${SINCE} > ${CLOCK('Date')}`,
  `VariableDeclarator > ${SINCE} > ${CLOCK('Date')}`,
  `AssignmentExpression > ${SINCE} > ${CLOCK('Date')}`,
];

const ONE_CLOCK =
  'Ein Prozess im Test bekommt keine eigene Frist: `spawn` mit dem `signal` des Tests aufrufen ' +
  '(`it(name, async ({ signal }) => …)`), dann endet er mit dessen Zeitgrenze und nie davor. `spawnSync` hält den Test ' +
  'an, bis der Prozess endet, und taugt nur für kurze Befehle.';
const NO_STOPWATCH =
  'Eine gemessene Dauer wächst mit der Last des Rechners. Rechenaufwand über `process.threadCpuUsage()` prüfen, eine ' +
  'Frist über die Reihenfolge oder die eingereichte Uhr.';

export function testClockConfig() {
  return {
    files: TEST_FILES,
    ignores: [HOOK_DEADLINES],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...PROCESS_CLOCK.map((selector) => ({ selector, message: ONE_CLOCK })),
        ...STOPWATCH.map((selector) => ({ selector, message: NO_STOPWATCH })),
      ],
    },
  };
}
