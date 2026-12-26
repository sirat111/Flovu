// Deploy- und Rückroll-Befehl auf dem Server (ADR 0064 Abschnitt 6), geprüft ohne Docker: Die Skripte laufen
// unter Bash mit falschen Programmen `docker`, `flock` und `cat` vorn im Suchpfad, ohne `sbin` darin
// (fake-server.test-support.mjs). Läuft unter Linux und unter Windows mit Git-Bash; jeder Test hat seinen
// eigenen Wegwerf-„Server“, deshalb laufen die Tests nebeneinander.
//
// Schnittstelle
//   deploy/server/deploy.sh [--no-pull] [--allow-swap] <release-datei>
//   deploy/server/rollback.sh
//   Umgebung (Pflicht):  FLOVU_DEPLOY_STATE_DIR  Zustandsordner (release.env, release.previous.env,
//                                                deploy.log, Sperre deploy.lock)
//                        FLOVU_DEPLOY_ENV_FILE   Server-Umgebungsdatei für Compose (FLOVU_SECRETS_DIR,
//                                                FLOVU_ACME_DIR, Ports, Rechnername; nicht geheim)
//   Umgebung (optional): FLOVU_DEPLOY_WAIT_SECONDS  Frist für `up --wait` und das Lebenszeichen
//   Release-Datei: genau FLOVU_APP_IMAGE, FLOVU_OPS_IMAGE, FLOVU_BACKUP_IMAGE, je `<repo>@sha256:<64 hex>`.
//   Compose bekommt die Release-Datei und die Server-Umgebungsdatei als `--env-file`; die Release-Datei
//   gewinnt auch gegen gleichnamige Variablen der Shell.
//   Lebenszeichen: `/api/health` über `docker compose … exec … proxy …` durch den Türsteher.
//   deploy.log: eine Zeile je Lauf mit den Wörtern `deploy` bzw. `rollback` und `ok` bzw. `fehler`, dazu
//   `app=<image>`, `ops=<image>`, `backup=<image>` und `migrations=<N>` (bei deploy: in diesem Lauf
//   angewandt, 0 wenn der Umbau nicht lief, `unbekannt` wenn er ohne Zahl endete).
//   Die Sicherung zählt nur mit ihrem Abschluss-Ereignis `run_succeeded`; `run_skipped_empty` (Datenbank
//   noch ohne Umbau) nur beim ersten Deployment. Der Umbau zählt nur mit der Zeile „Umbau fertig: N …“.
//   Ein gescheiterter Lauf lässt release.env und release.previous.env so, wie sie vorher waren.
//   Ausgabe: feste Zeilen mit Images und Zahlen; nichts aus Umgebungs- und Geheimnisdateien und nichts von
//   dem, was Docker oder die Container ausgeben. Zahlen angewandter Migrationen als „<N> Migration(en)“.
//
// Gemeinsamer Teil der Tests deploy-*.test.mjs, rollback*.test.mjs und recreate-proxy.test.mjs: Fälle, Hilfen und
// das erweiterte `it` mit dem Wegwerf-„Server“ je Test. Aufgeteilt, damit die Dateien auf mehrere Arbeiter verteilt
// laufen; innerhalb einer Datei laufen höchstens fünf Tests nebeneinander.
import { test as base, expect } from 'vitest';
import {
  APP_ENV_VALUES,
  BACKUP_SKIPPED_EMPTY,
  createServer,
  digest,
  ENV_VALUE_MARKER,
  envText,
  LEAK_MARKER,
  operatorDbUnreachable,
  parseEnv,
  release,
  SECRET_MARKER,
  SWAPS_HEADER,
  withoutSbin,
} from './fake-server.test-support.mjs';
import {
  ALLOW,
  ALLOW_ADDRESS,
  ALLOW_DEFAULT,
  ALLOW_INVALID,
  ALLOW_LINE_FORMS,
  ALLOW_MAPPED,
  ALLOW_NARROW,
  ALLOW_READ_BY_COMPOSE,
  ALLOW_TOO_WIDE,
  ALLOW_VALID,
  expectAllowNamedNotShown,
  expectMappedNamed,
  expectTooWideNamed,
  withAllowLines,
} from './operator-allow-cases.test-support.mjs';
import { runMigrate } from '../../apps/api/ops/run-migrate.ts';
import {
  ROLE_ATTRIBUTE_PROBLEMS,
  ROLE_GRANT_PROBLEMS,
  ROLE_PROBLEMS,
} from '../../packages/db/src/maintenance/index.ts';

export const MIGRATED = (count) => `Umbau fertig: ${count} Migration(en) angewandt.\n`;

// Was der Umbau-Läufer bei einem Rollenproblem wirklich ausgibt: aus seinem Code, mit dem Umbau als Stellvertreter.
export async function runnerLines(outcome) {
  const lines = [];
  const code = await runMigrate(
    [],
    { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-container' },
    { migrate: async () => outcome },
    { out: () => undefined, err: (text) => lines.push(text) },
  );
  if (code !== 1 || lines.length === 0) throw new Error('runner did not stop with a role line');
  return lines;
}
export const unsafe = (problems) => ({
  ok: false,
  error: 'unsafe_roles',
  roles: [{ role: 'fluvo_operator', problems: [...problems] }],
});
export const ROLE_ABORTS = [
  {
    label: 'a missing role',
    lines: await runnerLines({ ok: false, error: 'missing_roles', roles: ['fluvo_operator'] }),
  },
  { label: 'every attribute', lines: await runnerLines(unsafe(ROLE_ATTRIBUTE_PROBLEMS)) },
  {
    label: 'everything revoked by hand',
    lines: await runnerLines(unsafe(ROLE_GRANT_PROBLEMS)),
  },
  { label: 'every problem at once', lines: await runnerLines(unsafe(ROLE_PROBLEMS)) },
];
export const STEPS = ['pull', 'backup', 'migrate', 'up', 'health'];

export const MARKERS = [ENV_VALUE_MARKER, SECRET_MARKER, LEAK_MARKER];
export const SUITE = { concurrent: true, timeout: 120_000 };

// Erlaubnisliste des Betreiber-Namens (ADR 0071 Nachtrag 2026-12-11): Nach ihren eigenen Prüfungen fragen die Skripte
// Compose, welchen Wert der Türsteher bekäme (`config --format json proxy`, mit denselben Dateien wie der Start), und
// brechen ab, wenn er nicht genau der geprüfte ist — ohne Zeile genau die Vorgabe. Was Compose liefert, steuert hier die
// Steuerdatei des Nachbaus; `line` ist die Zeile in server.env (fehlt: keine Zeile).
export const COMPOSE_DIFFERS = [
  { label: 'swallows the line and lets everyone in', line: ALLOW_NARROW, compose: ALLOW_DEFAULT },
  { label: 'reads another list than the script', line: ALLOW_NARROW, compose: '192.0.2.0/24' },
  { label: 'sets a list although server.env has none', compose: ALLOW_NARROW },
  { label: 'gives an empty value', line: ALLOW_NARROW, compose: '' },
  {
    label: 'gives the value with an escaped quote behind it',
    line: ALLOW_NARROW,
    compose: `${ALLOW_NARROW}\\"`,
  },
  {
    label: 'gives the value behind an escaped quote',
    line: ALLOW_NARROW,
    compose: `\\"${ALLOW_NARROW}`,
  },
  {
    label: 'gives the value with an escaped backslash',
    line: ALLOW_NARROW,
    compose: `${ALLOW_NARROW}\\\\`,
  },
  { label: 'gives no value at all', line: ALLOW_NARROW, absent: true },
  { label: 'gives no value although server.env has none', absent: true },
  { label: 'names the field twice', line: ALLOW_NARROW, twice: true },
];
export function arrangeComposeDiffers(server, { line, compose, absent = false, twice = false }) {
  server.setServerEnv(
    envText(
      line === undefined ? server.serverEnvValues : { ...server.serverEnvValues, [ALLOW]: line },
    ),
  );
  if (absent) server.control('compose-allow-absent');
  else if (twice) server.control('out-config', `        "${ALLOW}": "${line}",\n`);
  else server.control('compose-allow', compose);
}
// Nur Feldname und Hinweis, keiner der beiden Werte.
export function expectComposeDiffersNamed(output) {
  expect(output).toMatch(/Abbruch: .*FLOVU_OPERATOR_ALLOW/);
  expect(output).toMatch(/Docker liest die Zeile anders als geprüft/);
  expect(output).toMatch(/Anführungszeichen, Rückstriche, unsichtbare Zeichen/);
  for (const value of [ALLOW_ADDRESS, '192.0.2.', '0.0.0.0', '::/0'])
    expect(output).not.toContain(value);
}
// Die Zeile im Normalfall: Compose liest dasselbe wie das Skript.
export const ALLOW_PRESENCE = [
  { label: 'with a line', line: ALLOW_NARROW },
  { label: 'without a line', line: undefined },
];
export const withAllow = (server, line) =>
  server.setServerEnv(
    envText(
      line === undefined ? server.serverEnvValues : { ...server.serverEnvValues, [ALLOW]: line },
    ),
  );
export const ALLOW_STATUS = [
  {
    label: 'not set',
    line: undefined,
    status: /Erlaubnisliste des Betreiber-Namens: nicht gesetzt, alle Adressen erlaubt/,
  },
  {
    label: 'set with one entry',
    line: ALLOW_NARROW,
    status: /Erlaubnisliste des Betreiber-Namens: gesetzt, 1 Eintrag\b/,
  },
  {
    label: 'set with two entries',
    line: `${ALLOW_NARROW},2001:db8:77:1::/64`,
    status: /Erlaubnisliste des Betreiber-Namens: gesetzt, 2 Einträge/,
  },
];
export const WINDOWS_LINE_END = /FLOVU_OPERATOR_ALLOW.*Windows-Zeilenende/;
// Frage nach der aufgelösten Konfiguration des Türstehers: `config` mit JSON-Ausgabe, nur der Dienst proxy.
export const isProxyQuery = (call) => / config --format json proxy$/.test(call.args);

// Je Test ein eigener Wegwerf-„Server“ samt den Auswertungen seiner Protokolle.
export const it = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Vitest verlangt für Fixtures ein Objektmuster.
  server: async ({}, use) => {
    const server = createServer();
    await use(server);
    await server.cleanUp();
  },
  w: async ({ server }, use) => {
    const steps = () => server.dockerCalls().map((call) => call.step);
    await use({
      steps,
      workSteps: () => steps().filter((step) => step !== 'other'),
      of: (step) => server.dockerCalls().filter((call) => call.step === step),
      lastLog: () => server.logLines().at(-1) ?? '',
      async deployOk(tag, migrations = 0, args = []) {
        server.control('out-migrate', MIGRATED(migrations));
        const result = await server.deploy([...args, server.releaseFile(tag)]);
        expect(result.code, result.output).toBe(0);
        server.clearControl('out-migrate');
        return result;
      },
      snapshot: () => ({
        current: server.stateFile('release.env'),
        previous: server.stateFile('release.previous.env'),
      }),
      expectUntouched(before) {
        expect(server.stateFile('release.env')).toBe(before.current);
        expect(server.stateFile('release.previous.env')).toBe(before.previous);
      },
      expectLeakFree(text) {
        for (const marker of MARKERS) expect(text).not.toContain(marker);
      },
      stateText: () =>
        ['release.env', 'release.previous.env', 'deploy.log']
          .map((name) => server.stateFile(name) ?? '')
          .join('\n'),
    });
  },
});

// Rückroll: Fassung A und danach B sind ausgerollt.
export const twoReleases = async (w, migrationsOfB = 0) => {
  await w.deployOk('A');
  await w.deployOk('B', migrationsOfB);
};

// Hart vor jedem Schritt: Die laufende Fassung bleibt, und die Meldung sagt, was zu tun ist.
export const rollbackRefused = async (server, w, change) => {
  await twoReleases(w);
  server.resetCalls();
  const before = w.snapshot();
  change();
  const result = await server.rollback();
  expect(result.code).not.toBe(0);
  for (const step of ['up', 'stop', 'health']) expect(w.steps()).not.toContain(step);
  expect(server.runningApp()).toBe(release('B').FLOVU_APP_IMAGE);
  expect(result.output).not.toMatch(/Fertig/);
  w.expectUntouched(before);
  w.expectLeakFree(result.output);
  return result;
};

// Die Erlaubnisliste wird wie in deploy.sh hart geprüft: `up` kann den Türsteher mit der geänderten server.env neu
// erstellen, und ein Wert, den das Skript ablehnt oder anders liest als Compose, käme sonst bis zu ihm.
export const expectAllowRefusalSaysWhatToDo = (output) => {
  expect(output).toMatch(/Abbruch: .*FLOVU_OPERATOR_ALLOW/);
  expect(output).toMatch(/berichtigen oder löschen/);
  expect(output).toMatch(/noch einmal/);
};

// Betreiber-Einstellungen in deploy.sh: Fassung A läuft, die Aufrufe dafür zählen nicht mit.
export const operatorRunning = async (server, w) => {
  await w.deployOk('A');
  server.resetCalls();
  return w.snapshot();
};
export function expectOperatorRefusedBeforeWork(w, result, before) {
  expect(result.code).not.toBe(0);
  for (const step of [...STEPS, 'stop']) expect(w.steps()).not.toContain(step);
  w.expectUntouched(before);
  w.expectLeakFree(result.output);
}
