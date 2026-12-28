// PreToolUse (Read|Glob|Grep|NotebookRead|NotebookEdit): hält Agenten von den echten Pilot-Daten fern —
// Pilot-Kopie (`fluvo-pilot`/`fluvo_pilot`), Sicherungsordner (`fluvo-sicherung`) und Sicherungsdateien
// (`*.dump`, `*.dump.partial`). Write/Edit/MultiEdit prüft pre-write-guard.mjs, Shell-Befehle
// pre-bash-guard.mjs. Geprüft werden nur Pfade, nicht Suchmuster: Grep nach `fluvo_pilot` im Repo
// bleibt erlaubt. Exit 2 = blockieren.
import { resolve } from 'node:path';
import {
  readGuardInput,
  projectDir,
  reject,
  isPilotDataPath,
  isEnvFile,
  sessionInPilotCopy,
  ENV_ONLY_SIRAT,
  PILOT_ONLY_SIRAT,
} from './lib.mjs';

const input = readGuardInput();
const t = input.tool_input;
const base = input.cwd || projectDir(input);

// Bei Glob ist das Muster selbst ein Pfad, bei Grep nur der Filter `glob`.
const paths = [
  t.file_path,
  t.notebook_path,
  t.path,
  t.glob,
  input.tool_name === 'Glob' ? t.pattern : undefined,
].filter(/** @returns {p is string} */ (p) => typeof p === 'string' && p !== '');

// Relative Pfade (und Suchen ohne Pfad) beziehen sich auf den Arbeitsordner der Sitzung.
if (
  sessionInPilotCopy(input) ||
  paths.some((p) => isPilotDataPath(p) || isPilotDataPath(resolve(base, p)))
) {
  reject('Zugriff auf echte Pilot-Daten blockiert', [PILOT_ONLY_SIRAT]);
}
if (paths.some(isEnvFile)) reject('Zugriff auf eine Umgebungsdatei blockiert', [ENV_ONLY_SIRAT]);
