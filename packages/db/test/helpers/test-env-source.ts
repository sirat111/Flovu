// Woher die DB-Tests ihre Zugangsdaten nehmen (load-env.ts). Reine Funktionen, damit die Entscheidung
// ohne Dateisystem und ohne Prozess-Umgebung testbar ist. Standardwerte werden nie still benutzt.
// Meldungen nennen nur Namen — nie Werte, denn darunter sind Passwörter.

export const REQUIRED_TEST_ENV = [
  'PGHOST',
  'PGPORT',
  'PGDATABASE',
  'FLOVU_APP_USER',
  'FLOVU_APP_PASSWORD',
  'FLOVU_MIGRATOR_USER',
  'FLOVU_MIGRATOR_PASSWORD',
  // Nur lesende Sicherungsrolle (ADR 0062); ihre Tests melden sich mit ihr an.
  'FLOVU_BACKUP_USER',
  'FLOVU_BACKUP_PASSWORD',
  // Rolle des Betreiber-Bereichs (ADR 0069 A); ihre Tests melden sich mit ihr an.
  'FLOVU_OPERATOR_USER',
  'FLOVU_OPERATOR_PASSWORD',
] as const;

// Setzt nur ein Werkzeug mit eigener Datenbank (`pnpm check:throwaway`). Dann ist die Umgebung die
// einzige Quelle: Eine Umgebungsdatei im Wurzelordner würde sonst fremde Werte (COMPOSE_PROJECT_NAME,
// weitere PG*-Werte) in einen Lauf tragen, der eine ganz andere Datenbank meint. Ohne Kennzeichen
// genügt die Umgebung nie: Ein Prozess mit geerbten Entwicklungswerten baute sonst die
// Entwicklungs-Datenbank neu auf.
export const ENV_SOURCE_FLAG = 'FLOVU_TEST_ENV_SOURCE';
export const ENV_SOURCE_FLAG_VALUE = 'environment';

export type RequiredTestEnvName = (typeof REQUIRED_TEST_ENV)[number];

type Env = Readonly<Record<string, string | undefined>>;

export type TestEnvSource =
  | { readonly kind: 'file' }
  | { readonly kind: 'environment' }
  | {
      readonly kind: 'missing';
      readonly missing: readonly RequiredTestEnvName[];
      readonly message: string;
    }
  | { readonly kind: 'no-source'; readonly message: string }
  | { readonly kind: 'invalid'; readonly message: string };

export type LoadedTestEnvCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly missing: readonly RequiredTestEnvName[];
      readonly message: string;
    };

const isMissing = (value: string | undefined): boolean =>
  value === undefined || value.trim() === '';

const missingNames = (env: Env): readonly RequiredTestEnvName[] =>
  REQUIRED_TEST_ENV.filter((name) => isMissing(env[name]));

export function resolveTestEnvSource(env: Env, envFileExists: boolean): TestEnvSource {
  const flag = env[ENV_SOURCE_FLAG];
  if (flag !== undefined) {
    if (flag !== ENV_SOURCE_FLAG_VALUE) {
      return {
        kind: 'invalid',
        message: `${ENV_SOURCE_FLAG} kennt nur den Wert "${ENV_SOURCE_FLAG_VALUE}".`,
      };
    }
    const missing = missingNames(env);
    if (missing.length === 0) return { kind: 'environment' };
    return {
      kind: 'missing',
      missing,
      message:
        `${ENV_SOURCE_FLAG}=${ENV_SOURCE_FLAG_VALUE} verlangt eine vollständige Umgebung (fehlt: ${missing.join(', ')}). ` +
        'Die Umgebungsdatei wird in diesem Fall nie geladen.',
    };
  }
  if (envFileExists) return { kind: 'file' };
  return {
    kind: 'no-source',
    message:
      'Umgebungsdatei im Repo-Wurzelordner fehlt — Vorlage siehe .env.example; ' +
      'in einem Arbeitsordner ohne Umgebungsdatei `pnpm check:throwaway`.',
  };
}

/** Nach dem Laden der Umgebungsdatei: Sie muss alle elf Werte setzen, sonst griffen Standardwerte. */
export function checkLoadedTestEnv(env: Env): LoadedTestEnvCheck {
  const missing = missingNames(env);
  if (missing.length === 0) return { ok: true };
  return {
    ok: false,
    missing,
    message: `Umgebungsdatei unvollständig (fehlt oder leer: ${missing.join(', ')}) — Vorlage siehe .env.example.`,
  };
}
