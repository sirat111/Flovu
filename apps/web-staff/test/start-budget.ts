// Größengrenze der Tablet-App: Was der Browser holen muss, bevor sie bedienbar ist. Gemessen wird mit gzip, wie es
// auch der Bau anzeigt; der Server liefert Brotli aus und liegt noch etwas darunter. Ohne eigenen Bau: Den Ordner
// reicht der Bau-Test herein (`build-output.test.ts`).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

// Knapp über dem gemessenen Stand. Wird sie gerissen, gehört die neue Seite in einen eigenen Teil
// (`src/late/order-pages.ts`), nicht die Zahl nach oben; über 300.000 geht sie nie.
export const START_SCRIPT_LIMIT = 275_000;

const START_FILE =
  /<script\b[^>]*\bsrc="\/([^"]+)"|<link\b(?=[^>]*\brel="modulepreload")[^>]*\bhref="\/([^"]+)"/g;

const kilobytes = (bytes: number) => `${(bytes / 1000).toFixed(1).replace('.', ',')} kB`;

// Befunde zur Startdatei samt allem, was die Startseite gleich mitlädt; leer, wenn alles passt.
export function startScriptFindings(distDir: string, limit = START_SCRIPT_LIMIT): string[] {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  const files = [...html.matchAll(START_FILE)].flatMap((match) => match[1] ?? match[2] ?? []);
  if (files.length === 0) return ['Start der App: index.html nennt keine Startdatei'];
  const size = files.reduce(
    (sum, file) => sum + gzipSync(readFileSync(join(distDir, file))).length,
    0,
  );
  if (size <= limit) return [];
  return [
    `Start der App: ${kilobytes(size)} verdichtet, Grenze ${kilobytes(limit)} (${files.join(', ')}). ` +
      'Nicht die Grenze anheben: erst beim Öffnen Gebrauchtes nachladen.',
  ];
}
