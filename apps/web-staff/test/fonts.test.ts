import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Datenschutz (DSGVO, Design-System): die Markenschrift Nunito wird selbst gehostet, nie bei Google
// geladen. Vier Gewichte (500 bis 800) liegen lokal als woff2 mit Lizenz unter src/fonts/, und die
// @font-face-Regeln verweisen nur auf diese lokalen Dateien.
const srcDir = fileURLToPath(new URL('../src', import.meta.url));
const fontsDir = `${srcDir}/fonts`;
const indexHtml = fileURLToPath(new URL('../index.html', import.meta.url));
const weights = [500, 600, 700, 800] as const;

function filesUnder(dir: string, ext: string): readonly string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = `${dir}/${entry}`;
    if (statSync(full).isDirectory()) {
      out.push(...filesUnder(full, ext));
    } else if (entry.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

describe('Nunito self-hosted', () => {
  it('kein Abruf bei Google irgendwo in App-Quellen (CSS + index.html)', () => {
    const texts = [...filesUnder(srcDir, '.css').map((f) => readFileSync(f, 'utf8'))];
    if (existsSync(indexHtml)) texts.push(readFileSync(indexHtml, 'utf8'));
    for (const text of texts) {
      expect(text).not.toMatch(/fonts\.googleapis\.com/);
      expect(text).not.toMatch(/fonts\.gstatic\.com/);
    }
  });

  it('die vier Gewichte liegen als lokale woff2-Dateien unter src/fonts/', () => {
    for (const w of weights) {
      const file = `${fontsDir}/nunito-latin-${w}-normal.woff2`;
      expect(existsSync(file), `fehlt: ${file}`).toBe(true);
    }
  });

  it('fuer jedes Gewicht gibt es eine @font-face-Regel mit lokalem url() (kein http)', () => {
    const css = filesUnder(srcDir, '.css')
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    // @font-face-Bloecke herausloesen und je Gewicht genau einen finden.
    const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    for (const w of weights) {
      const face = faces.find(
        (b) =>
          /font-family:\s*['"]?Nunito/i.test(b) && new RegExp(`font-weight:\\s*${w}\\b`).test(b),
      );
      expect(face, `kein @font-face fuer Gewicht ${w}`).toBeDefined();
      expect(face).toMatch(/url\(\s*['"]?\.?\//); // relativer, lokaler Pfad
      expect(face).not.toMatch(/url\(\s*['"]?https?:/i); // nie ein externer Abruf
    }
  });

  it('die Schriftlizenz (OFL) liegt bei den Schriften', () => {
    expect(existsSync(`${fontsDir}/OFL.txt`)).toBe(true);
  });
});
