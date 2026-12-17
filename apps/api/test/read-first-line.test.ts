import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readFirstLine } from '../ops/read-first-line.js';

// Eine Zeile von stdin fuer Betreiber-Befehle, die einen Wert nicht als Schalter nehmen sollen (er stuende sonst im
// Shell-Verlauf und in der Prozessliste). Gelesen wird nur die erste Zeile; das Ende der Eingabe ohne Zeile heisst „keine
// Angabe". Die Aufforderung erscheint nur an einem Terminal. Erfundene Rufnummer aus dem Bereich +49 30 23125 xxx.

function prompts(): { readonly lines: string[]; write(text: string): void } {
  const lines: string[] = [];
  return { lines, write: (text) => void lines.push(text) };
}

describe('readFirstLine', () => {
  it('returns the first line without its line end, also over several chunks', async () => {
    const input = Readable.from(['+49 30 23125', ' 711\r\n', 'zweite Zeile\n']);
    expect(await readFirstLine(input, prompts(), 'Nummer: ')).toBe('+49 30 23125 711');
  });

  it('returns a last line without a line end', async () => {
    expect(await readFirstLine(Readable.from(['+49 30 23125 711']), prompts(), 'x')).toBe(
      '+49 30 23125 711',
    );
  });

  it('returns undefined for an input that ends without any text', async () => {
    expect(await readFirstLine(Readable.from([]), prompts(), 'x')).toBeUndefined();
  });

  it('prompts only at a terminal', async () => {
    const quiet = prompts();
    await readFirstLine(Readable.from(['1\n']), quiet, 'Nummer: ');
    expect(quiet.lines).toEqual([]);

    const terminal = Object.assign(Readable.from(['1\n']), { isTTY: true });
    const asked = prompts();
    await readFirstLine(terminal, asked, 'Nummer: ');
    expect(asked.lines).toEqual(['Nummer: ']);
  });

  it('gives up on an input without a line end within the limit', async () => {
    const endless = Readable.from(['1'.repeat(200), '2'.repeat(200), '\n']);
    await expect(readFirstLine(endless, prompts(), 'x')).rejects.toThrow('zu lang');
  });

  it('accepts a line right at the limit', async () => {
    const line = '3'.repeat(256);
    expect(await readFirstLine(Readable.from([`${line}\n`]), prompts(), 'x')).toBe(line);
  });

  // In Git Bash meldet stdin kein Terminal, die Ausgabe der Aufforderung aber schon.
  it('prompts when only the prompt output is a terminal', async () => {
    const asked = Object.assign(prompts(), { isTTY: true });
    await readFirstLine(Readable.from(['1\n']), asked, 'Nummer: ');
    expect(asked.lines).toEqual(['Nummer: ']);
  });
});
