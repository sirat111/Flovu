import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Sichtbar heißt das Produkt „flovu“ (ADR 0063). Der alte Name „fluvo“ bleibt nur dort, wo ihn niemand
// liest: Paketnamen, Speicher-Schlüssel und Verlaufs-Einträge (eine Umbenennung würde jedes Tablet
// abmelden und Ausfall-Daten verwaisen lassen) und eine Platzhalter-Adresse ohne Netz. Kommentare
// zählen nicht. Geprüft wird der Quelltext der App ohne Tests und Testhilfen, dazu `index.html`.

const INTERNAL_LITERALS: ReadonlySet<string> = new Set([
  'fluvo.device-code',
  'fluvo.theme',
  'fluvo-outage',
  'fluvo.outage-snapshot.removal-owed',
  'fluvo.outage-snapshot.probe',
  'fluvoSheet',
  'fluvoOwnerArea',
  'http://fluvo.invalid',
]);
const PACKAGE_NAME = /@fluvo(?:\/|-ds)/gi;
const OLD_NAME = /fluvo/gi;

const appDir = fileURLToPath(new URL('..', import.meta.url));
const srcDir = join(appDir, 'src');
const indexHtml = join(appDir, 'index.html');

interface Finding {
  readonly line: number;
  readonly text: string;
}

function blankOut(match: string): string {
  return match.replace(/[^\n]/g, ' ');
}

function lineAt(text: string, line: number): string {
  return (text.split('\n')[line - 1] ?? '').trim();
}

// Der Parser von TypeScript trennt Kommentare sicher von Text: ein „//“ in einer URL oder im JSX-Text
// bleibt Text. Durchsucht werden nur die Blätter des Syntaxbaums (Zeichenketten, JSX-Text, Bezeichner);
// Kommentare sind keine Blätter, sondern hängen als Leerraum davor.
function findingsInSource(fileName: string, text: string): Finding[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const findings: Finding[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJSDoc(node)) return;
    const children = node.getChildren(sourceFile);
    if (children.length > 0) {
      children.forEach(visit);
      return;
    }
    const isLiteral = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
    if (isLiteral && INTERNAL_LITERALS.has(node.text)) return;
    const start = node.getStart(sourceFile);
    const leaf = text.slice(start, node.end).replace(PACKAGE_NAME, blankOut);
    for (const match of leaf.matchAll(OLD_NAME)) {
      const line = sourceFile.getLineAndCharacterOfPosition(start + match.index).line + 1;
      findings.push({ line, text: lineAt(text, line) });
    }
  };
  visit(sourceFile);
  return findings;
}

function findingsInHtml(text: string): Finding[] {
  const lines = text.replace(/<!--[\s\S]*?-->/g, blankOut).split('\n');
  return lines.flatMap((content, index) =>
    /fluvo/i.test(content) ? [{ line: index + 1, text: lineAt(text, index + 1) }] : [],
  );
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name) && !/\.test(-support)?\.tsx?$/.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

function report(path: string, findings: readonly Finding[]): string[] {
  const name = relative(appDir, path).split('\\').join('/');
  return findings.map((finding) => `${name}:${finding.line}  ${finding.text}`);
}

describe('Produktname in den sichtbaren Texten der Annahme-App', () => {
  it('zeigt nirgends mehr den alten Namen fluvo', () => {
    const offenders = [
      ...sourceFiles(srcDir).flatMap((path) =>
        report(path, findingsInSource(path, readFileSync(path, 'utf8'))),
      ),
      ...report(indexHtml, findingsInHtml(readFileSync(indexHtml, 'utf8'))),
    ];
    expect(offenders).toEqual([]);
  });

  it('erkennt den alten Namen in Text und JSX, nicht aber in Kommentaren, Paketnamen und internen Schlüsseln', () => {
    const sample = [
      "import { orderSchema } from '@fluvo/schemas';",
      '// fluvo im Zeilenkommentar',
      '/* fluvo im Blockkommentar */',
      "const key = 'fluvo.theme';",
      "const url = 'https://example.invalid//fluvo';",
      'const hint = <p>Fluvo kassiert nicht {/* fluvo */}</p>;',
      'const title = `Heute · ${day} · fluvo`;',
    ].join('\n');
    expect(findingsInSource('sample.tsx', sample).map((finding) => finding.line)).toEqual([
      5, 6, 7,
    ]);
  });

  it('erkennt den alten Namen in index.html, nicht aber in HTML-Kommentaren', () => {
    const sample = ['<!-- fluvo im Kommentar -->', '<title>fluvo</title>'].join('\n');
    expect(findingsInHtml(sample).map((finding) => finding.line)).toEqual([2]);
  });
});
