// Aufruf: node load-check.mjs <datei.mjs> … — nennt als JSON je Datei, warum sie sich nicht laden lässt.
//
// Die Dateien werden dabei nicht ausgeführt: Node löst erst alle Importe auf und führt dann der Reihe nach aus. Der erste
// Import bricht ab, also kommt der zweite nie an die Reihe; Tippfehler, fehlende Dateien und fehlende Namen fallen
// vorher auf.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const STOP = 'loaded';
/** @param {string} code */
const module = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const stopFirst = module(`throw ${JSON.stringify(STOP)};`);

/** @param {Partial<NodeJS.ErrnoException> | undefined} error */
function reasonOf(error) {
  // Bei einem Syntaxfehler steht der Ort nur in der ersten Zeile des Stapels.
  const [, place] = /([^/\\]+\.mjs:\d+)$/.exec(String(error?.stack).split(/\r?\n/)[0]) ?? [];
  return `${String(error?.message ?? error).split(/\r?\n/)[0]}${place ? ` (${place})` : ''}`.slice(
    0,
    300,
  );
}

/** @type {Record<string, string>} */
const reasons = {};
for (const file of process.argv.slice(2)) {
  const url = pathToFileURL(resolve(file)).href;
  try {
    await import(module(`import ${JSON.stringify(stopFirst)}; import ${JSON.stringify(url)};`));
  } catch (error) {
    if (error !== STOP) reasons[file] = reasonOf(error);
  }
}
process.stdout.write(JSON.stringify(reasons));
