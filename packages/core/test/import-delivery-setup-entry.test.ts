import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Die Einrichtung von Lieferzonen und Öffnungszeiten aus dem Kunden-Ordner ist ein Betreiber-Werkzeug wie der
// Speisekarten-Import (ADR 0057): Sie schreibt mit Rolle `owner` und Akteur `system` und darf deshalb nie hinter einer
// Route der API liegen, die ein Inhaber oder ein Fremder aufrufen kann. Der Name allein reicht als Schutz nicht: Über
// die Betreiber-Skripte in `apps/api/ops` oder über einen Namensraum-Import des Kerns käme der Aufruf ohne ihn aus.

const API_SRC = fileURLToPath(new URL('../../../apps/api/src/', import.meta.url));
const API_OPS = fileURLToPath(new URL('../../../apps/api/ops/', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx|mts|js|mjs)$/.test(entry.name) ? [path] : [];
  });
}

// Alle Modul-Angaben einer Datei: statische Importe, Re-Exporte und dynamische Importe.
function specifiersOf(text: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"]+)\1/g;
  return [...text.matchAll(pattern)].flatMap((match) => (match[2] === undefined ? [] : [match[2]]));
}

function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel));
}

describe('delivery setup import entry', () => {
  const files = sourceFiles(API_SRC);

  it('is not reachable from the API', () => {
    expect(files.length).toBeGreaterThan(0);
    const using = files.filter((file) =>
      /\bimportDeliverySetup\b/.test(readFileSync(file, 'utf8')),
    );
    expect(using).toEqual([]);
  });

  it('is not reachable from the API through the operator scripts', () => {
    const importing = files.filter((file) =>
      specifiersOf(readFileSync(file, 'utf8'))
        .filter((specifier) => specifier.startsWith('.'))
        .some((specifier) => isInside(resolve(dirname(file), specifier), API_OPS)),
    );
    expect(importing).toEqual([]);
  });

  it('is not reachable from the API through a namespace import of the core', () => {
    const importing = files.filter((file) =>
      /\bimport\s+(?:type\s+)?\*\s+as\s+\w+\s+from\s*['"]@fluvo\/core['"]/.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(importing).toEqual([]);
  });

  it('recognises the forms it guards against', () => {
    const sample = [
      "import { a } from '../ops/run-onboard.js';",
      "export { b } from '../../ops/onboard-write.js';",
      "const c = await import('../ops/onboard.js');",
      "import * as core from '@fluvo/core';",
    ].join('\n');
    const relativeOps = specifiersOf(sample)
      .filter((specifier) => specifier.startsWith('.'))
      .filter((specifier) => isInside(resolve(API_SRC, 'routes', specifier), API_OPS));
    expect(relativeOps).toEqual(['../../ops/onboard-write.js']);
    expect(
      specifiersOf(sample).filter((specifier) => isInside(resolve(API_SRC, specifier), API_OPS)),
    ).toEqual(['../ops/run-onboard.js', '../ops/onboard.js']);
    expect(/\bimport\s+(?:type\s+)?\*\s+as\s+\w+\s+from\s*['"]@fluvo\/core['"]/.test(sample)).toBe(
      true,
    );
  });
});
