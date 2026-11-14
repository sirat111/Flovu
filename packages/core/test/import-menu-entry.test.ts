import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Der Speisekarten-Import ist ein Betreiber-Werkzeug (ADR 0057): Er schreibt mit Rolle `owner` und Akteur `system`
// und darf deshalb nie hinter einer Route der API liegen, die ein Inhaber oder ein Fremder aufrufen kann.

const API_SRC = fileURLToPath(new URL('../../../apps/api/src/', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx|mts|js|mjs)$/.test(entry.name) ? [path] : [];
  });
}

describe('menu import entry', () => {
  it('is not reachable from the API', () => {
    const files = sourceFiles(API_SRC);
    expect(files.length).toBeGreaterThan(0);
    const using = files.filter((file) => /\bimportMenu\b/.test(readFileSync(file, 'utf8')));
    expect(using).toEqual([]);
  });

  // Die Betreiber-Skripte schreiben mit fester Rolle (Karte, Adresse und Telefon); keine Route darf sie einbinden.
  it('keeps the operator scripts out of the API', () => {
    const using = sourceFiles(API_SRC).filter((file) =>
      /\bimportWithContact\b|(?:from|import)\s*\(?\s*['"][./]*\/ops\//.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(using).toEqual([]);
  });
});
