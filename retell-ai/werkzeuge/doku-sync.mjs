// Spiegelt die komplette Retell-Doku nach retell-ai/doku/ (nicht in Git, gehört Retell).
// Quelle ist das Verzeichnis https://docs.retellai.com/llms.txt; jede Seite gibt es als .md.
// Aufruf: node retell-ai/werkzeuge/doku-sync.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'doku');
const BASE = 'https://docs.retellai.com';

const index = await (await fetch(`${BASE}/llms.txt`)).text();
const urls = [
  ...new Set(
    [...index.matchAll(/\((https:\/\/docs\.retellai\.com\/[^)\s]+\.md)\)/g)].map((m) => m[1]),
  ),
];

mkdirSync(ROOT, { recursive: true });
writeFileSync(join(ROOT, 'INDEX.md'), index);

let ok = 0;
const failed = [];
const queue = [...urls];
async function worker() {
  while (queue.length) {
    const url = queue.shift();
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const file = join(ROOT, url.slice(BASE.length + 1));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `<!-- Quelle: ${url} -->\n` + (await res.text()));
      ok++;
    } catch (e) {
      failed.push(`${url} (${e.message})`);
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));

const stand = `Stand: ${new Date().toISOString()}\nSeiten: ${ok} von ${urls.length}\n${failed.length ? 'Fehlgeschlagen:\n' + failed.join('\n') + '\n' : ''}`;
writeFileSync(join(ROOT, '_stand.txt'), stand);
process.stdout.write(stand);
