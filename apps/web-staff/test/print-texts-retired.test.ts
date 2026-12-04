import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Seit der Bon-Druck läuft, nennt die App den echten Druckstand. Die festen Sätze aus der Zeit ohne Druck dürfen
// nirgends mehr stehen — weder in Bestätigung, Detailblatt noch nach einer Änderung. Geprüft wird der Quelltext ohne
// Tests.

const srcDir = fileURLToPath(new URL('../src', import.meta.url));

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

function rel(path: string): string {
  return relative(srcDir, path).split('\\').join('/');
}

describe('keine Sätze aus der Zeit ohne Bon-Druck', () => {
  const files = sourceFiles(srcDir);

  it.each([
    ['Bon-Druck ist noch nicht eingerichtet'],
    ['Der Bon-Druck ist noch nicht eingerichtet'],
    ['Bon noch nicht gedruckt'],
  ])('„%s“ steht in keiner Quelldatei', (phrase) => {
    const offenders = files.filter((path) => readFileSync(path, 'utf8').includes(phrase)).map(rel);

    expect(offenders).toEqual([]);
  });
});
