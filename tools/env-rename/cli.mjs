// `pnpm env:rename <datei>` — stellt eine Umgebungsdatei auf die neuen Einstellungsnamen um (ADR 0063).
// Gibt nur Namen und Anzahl aus, nie Werte. Beispiel: `pnpm env:rename .env`.
import { resolve } from 'node:path';
import { renameEnvFile } from './env-rename.mjs';

const [file] = process.argv.slice(2);
/** @param {string} line */
const out = (line) => process.stdout.write(`${line}\n`);
if (file === undefined) {
  out('Aufruf: pnpm env:rename <datei>   (z. B. pnpm env:rename .env)');
  process.exitCode = 1;
} else {
  process.exitCode = renameEnvFile(resolve(process.env.INIT_CWD ?? process.cwd(), file), { out });
}
