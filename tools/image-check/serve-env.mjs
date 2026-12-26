// Umgebung und Pfade für `pnpm image:serve`, rein und ohne Docker testbar.
import { resolve } from 'node:path';

// Was die Docker-Kommandozeile zum Laufen braucht (Windows und Unix). Bewusst ohne DOCKER_*: Ein Wert aus
// der Umgebungsdatei könnte Docker sonst an einen fremden Rechner oder eine fremde Konfiguration lenken.
const DOCKER_CLIENT = new Set(
  [
    'PATH',
    'PATHEXT',
    'SYSTEMROOT',
    'WINDIR',
    'COMSPEC',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMDATA',
    'PROGRAMFILES',
    'PROGRAMW6432',
    'HOME',
    'XDG_RUNTIME_DIR',
  ].map((name) => name.toUpperCase()),
);

// Werte, die der Container aus dieser Umgebung übernimmt: Zugang der Laufzeitrolle und Datenbankname.
// Nie der Umbau-, Superuser- oder Betreiber-Zugang (ADR 0059 Frage 7).
export const PASSED_THROUGH = ['PGDATABASE', 'FLOVU_APP_USER', 'FLOVU_APP_PASSWORD'];
export const OPTIONAL_PASSED_THROUGH = ['FLOVU_LOG_LEVEL'];

/**
 * Die kleine Umgebung, mit der Docker aufgerufen wird.
 * @param {NodeJS.ProcessEnv} env
 */
export function dockerEnvironment(env) {
  /** @type {NodeJS.ProcessEnv} */
  const result = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const passed =
      PASSED_THROUGH.includes(name) || (OPTIONAL_PASSED_THROUGH.includes(name) && value !== '');
    if (passed || DOCKER_CLIENT.has(name.toUpperCase())) result[name] = value;
  }
  return result;
}

// Komma trennt die Felder von `--mount`, ein Anführungszeichen ändert ihre Lesart.
const MOUNT_UNSAFE = /[,"]/;

/**
 * Absoluter Quellpfad für `--mount type=bind,source=…`; Pfade, die die Felder verschieben könnten, nie.
 * @param {string} value
 * @param {string} cwd
 * @returns {{ ok: true, path: string } | { ok: false }}
 */
export function tlsMountSource(value, cwd) {
  if (MOUNT_UNSAFE.test(value)) return { ok: false };
  return { ok: true, path: resolve(cwd, value) };
}

/**
 * Eigene Zeile, wenn der Container mit einem Fehler endet — nicht nach Strg+C. Nennt nur Exit-Code und
 * Namen, nie Werte; die Ursache steht in den Zeilen von Docker und Server davor.
 * @param {number | null} code
 * @param {{ interrupted: boolean }} options
 */
export function exitNotice(code, { interrupted }) {
  if (interrupted || code === 0 || code === null) return null;
  return (
    `Der Container endete mit Exit-Code ${code}. Die Ursache steht in den Zeilen darüber (Docker oder ` +
    'Server). Prüfen: Im Terminal gesetzte Variablen haben Vorrang vor der Umgebungsdatei; mit ' +
    'FLOVU_LOG_LEVEL silent erscheint keine Meldung des Servers.'
  );
}

/**
 * Hinweis vor dem Start, wenn der Server wegen der Protokollstufe stumm bliebe.
 * @param {NodeJS.ProcessEnv} env
 */
export function silentLogNotice(env) {
  if ((env.FLOVU_LOG_LEVEL ?? '').toLowerCase() !== 'silent') return null;
  return 'Hinweis: FLOVU_LOG_LEVEL steht auf silent — Fehler des Servers bleiben dann unsichtbar.';
}
