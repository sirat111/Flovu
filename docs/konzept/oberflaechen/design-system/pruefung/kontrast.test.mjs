import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Die Kontrastprüfung liest tokens.css und bausteine.css neben ihrem eigenen Ordner. Der Test legt eine
// Kopie von Skript und beiden Dateien in einen leeren Ordner, ändert dort nur bausteine.css und prüft
// den Ausgang des Skripts (0 = alle Paare erfüllt, 1 = Befund).

const here = fileURLToPath(new URL('.', import.meta.url));
const designSystem = join(here, '..');
const realBausteine = readFileSync(join(designSystem, 'bausteine.css'), 'utf8');

const dirs = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runWith(bausteine) {
  const root = mkdtempSync(join(tmpdir(), 'kontrast-'));
  dirs.push(root);
  mkdirSync(join(root, 'pruefung'));
  copyFileSync(join(here, 'kontrast.mjs'), join(root, 'pruefung', 'kontrast.mjs'));
  copyFileSync(join(designSystem, 'tokens.css'), join(root, 'tokens.css'));
  writeFileSync(join(root, 'bausteine.css'), bausteine);
  try {
    execFileSync(process.execPath, [join(root, 'pruefung', 'kontrast.mjs')], { stdio: 'pipe' });
    return 0;
  } catch (error) {
    return typeof error === 'object' && error !== null && 'status' in error ? error.status : -1;
  }
}

// --color-accent erreicht als Markierung der aktiven Vorschlagszeile im hellen Thema keine 3:1.
const COMMENTED_ACCENT = `
.sug__opt[aria-selected='true'] {
  /* outline: 3px solid var(--color-accent); */
  outline-color: /* var(--color-accent) */ var(--color-info);
}
`;

const REAL_ACCENT = `
.sug__opt[aria-selected='true'] {
  outline-color: var(--color-accent);
}
`;

describe('Kontrastprüfung: Markierung der aktiven Vorschlagszeile', () => {
  it('besteht mit den eingecheckten Bausteinen', () => {
    expect(runWith(realBausteine)).toBe(0);
  });

  it('prüft auskommentierte Werte in Deklarationen nicht mit, echte weiterhin', () => {
    expect(runWith(realBausteine + COMMENTED_ACCENT)).toBe(0);
    expect(runWith(realBausteine + REAL_ACCENT)).toBe(1);
  });
});
