import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Die Regel „muss quittiert werden" steht an genau einer Stelle (src/orders/needs-ack.ts). Jetzt-
// Leiste, Spalten und Blatt fragen sie dort ab, statt das Merkmal selbst zu lesen; sonst laufen die
// Stellen wieder auseinander (früher stand eine Kanal-Regel dreimal in der App). Geprüft wird der
// Quelltext ohne Tests.

const srcDir = fileURLToPath(new URL('../src', import.meta.url));
const RULE_FILE = 'orders/needs-ack.ts';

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

describe('Regel „muss quittiert werden" an einer Stelle', () => {
  const files = sourceFiles(srcDir);

  it('die Regel-Datei existiert', () => {
    expect(files.map(rel)).toContain(RULE_FILE);
  });

  it('außer der Regel-Datei liest kein Quelltext das Merkmal acknowledged selbst', () => {
    const offenders = files
      .filter((path) => rel(path) !== RULE_FILE)
      // Zugriff auf das Merkmal (`.acknowledged`, `['acknowledged']`), nicht die Ereignisart
      // 'order.acknowledged' in einem String.
      .filter((path) => {
        const text = readFileSync(path, 'utf8');
        return /\.acknowledged\b(?!['"`])/.test(text) || /\[['"]acknowledged['"]\]/.test(text);
      })
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('kein Quelltext macht das Quittieren vom Kanal abhängig', () => {
    const offenders = files
      .filter((path) => /channel\s*===?\s*'voice'/.test(readFileSync(path, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('Jetzt-Leiste, Spalten und Blatt fragen die Regel-Datei', () => {
    for (const name of [
      'orders/NowBar.tsx',
      'orders/OrderColumns.tsx',
      'orders/OrderDetailSheet.tsx',
    ]) {
      const text = readFileSync(join(srcDir, name), 'utf8');
      expect(text, name).toMatch(/from '\.\/needs-ack'/);
    }
  });
});
