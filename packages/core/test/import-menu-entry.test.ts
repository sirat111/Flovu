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

// Ein Aufruf des Schreibwegs der Betreiber-Skripte oder ein Import aus ihrem Ordner, in jeder Schreibweise.
const OPERATOR_SCRIPT_USE = /\bimportWithContact\b|(?:from|import)\s*\(?\s*['"`][^'"`]*\bops\//;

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
      OPERATOR_SCRIPT_USE.test(readFileSync(file, 'utf8')),
    );
    expect(using).toEqual([]);
  });

  it('recognises every way of importing an operator script', () => {
    const tick = String.fromCharCode(96);
    for (const line of [
      "import { importWithContact } from '../ops/onboard-write.js';",
      "export * from '../../ops/run-onboard.js';",
      "import '../ops/onboard.js';",
      "const m = await import('../ops/onboard-write.js');",
      `const m = await import(${tick}../ops/${tick});`,
      'await importWithContact(tenantId, plan, deps, options, undefined);',
    ]) {
      expect(OPERATOR_SCRIPT_USE.test(line), line).toBe(true);
    }
    for (const line of [
      "import { withTenant } from '@fluvo/db';",
      "import { registerRoutes } from './routes/index.js';",
      "const topic = 'ops/ready';",
    ]) {
      expect(OPERATOR_SCRIPT_USE.test(line), line).toBe(false);
    }
  });
});
