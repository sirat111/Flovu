// PreToolUse (Write|Edit|MultiEdit): blockiert Verstöße gegen die nicht verhandelbaren flovu-Regeln,
// bevor sie in einer Datei landen. Exit 2 = blockieren, Begründung geht an das Modell.
import { resolve } from 'node:path';
import {
  readInput,
  checkoutFile,
  isEnvFile,
  newText,
  isFullWrite,
  reject,
  projectDir,
  isPilotDataPath,
  sessionInPilotCopy,
  PILOT_ONLY_SIRAT,
} from './lib.mjs';
import { forbiddenContent } from './lib/forbidden-content.mjs';

const input = readInput();
const { file } = checkoutFile(input, (input.tool_input || {}).file_path);

// 0) Business Brain ist von hier aus nur lesbar — er hat einen eigenen Agenten mit eigener Buchführung.
if (
  /Business_Brain/i.test(file) ||
  /Business_Brain/i.test(String((input.tool_input || {}).file_path || ''))
) {
  reject(`Schreibzugriff auf den Business Brain blockiert (${file})`, [
    'Aus dem flovu-Repo wird der Business Brain nur gelesen. Änderungen dort als fertigen Auftrag für Sirat formulieren; er führt sie im Vault aus (index.md/log.md-Buchführung, raw/ ist unveränderlich).',
  ]);
}

// 0b) Echte Pilot-Daten (Pilot-Kopie, Sicherungen) fasst kein Agent an. Geprüft wird nur der Pfad —
//     Inhalte dürfen die Namen nennen (Doku, Werkzeuge). Lesen sperrt pre-read-guard.mjs.
const rawPath = String((input.tool_input || {}).file_path || '');
if (
  sessionInPilotCopy(input) ||
  isPilotDataPath(rawPath) ||
  isPilotDataPath(resolve(input.cwd || projectDir(input), rawPath))
) {
  reject('Schreibzugriff auf echte Pilot-Daten blockiert', [PILOT_ONLY_SIRAT]);
}

// 1) Geheimnisse und Verstöße gegen die Regeln, die sich am Text erkennen lassen (auch vor dem Hochladen geprüft).
const findings = forbiddenContent(file, newText(input), { wholeFile: isFullWrite(input) });
if (isEnvFile(file)) {
  findings.push(
    `${file}: .env-Dateien legt Sirat selbst an. Erlaubt ist nur .env.example mit Namen ohne Werte.`,
  );
}

if (findings.length) reject(`Änderung an ${file} blockiert`, findings);
