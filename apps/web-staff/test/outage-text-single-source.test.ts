import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Die Störungstexte (Titel „Keine Verbindung.“/„Server gestört.“ mit dem Weg auf Papier) stehen nur in
// `src/connectivity/`. Übersicht, „Heute“ und die Bildschirme vor der Hülle nehmen sie von dort, statt den
// Wortlaut zu kopieren — sonst laufen die Seiten auseinander, sobald ein Satz geändert wird (ADR 0045).
// Geprüft wird der Quelltext ohne Tests.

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

describe('Störungstexte an einer Stelle', () => {
  const files = sourceFiles(srcDir);

  it('der Satz „Neue Bestellungen … auf Papier aufnehmen“ steht nur unter connectivity/', () => {
    const offenders = files
      .filter((path) => !rel(path).startsWith('connectivity/'))
      .filter((path) =>
        /Neue Bestellungen (solange )?auf Papier aufnehmen/.test(readFileSync(path, 'utf8')),
      )
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('die Seite „Heute“ schreibt keinen eigenen Satz zum Papier', () => {
    const offenders = files
      .filter((path) => rel(path).startsWith('today/'))
      .filter((path) => /auf Papier/.test(readFileSync(path, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });
});
