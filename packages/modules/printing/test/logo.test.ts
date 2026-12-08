import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  composeLogo,
  LOGO_BITS,
  LOGO_HEIGHT_DOTS,
  LOGO_SOURCE_BITS,
  LOGO_WIDTH_DOTS,
} from '../src/logo.js';

// Das Bon-Logo zeigt die Wellenmarke und den Schriftzug „flovu“ (ADR 0063). Es entsteht aus dem am Drucker
// bestaetigten Bild mit „fluvo“: Welle unveraendert, die fuenf Buchstaben punktgleich ausgeschnitten und neu gesetzt.
// So bleibt jeder Buchstabe das, was am Geraet schon sauber gedruckt wurde; neu ist nur die Reihenfolge.
// Ausschnitte und Ziel-Lagen stehen hier und nicht im Code, damit der Test nicht den Code gegen sich selbst prueft.

const WIDTH_DOTS = 320;
const HEIGHT_DOTS = 55;
const BYTES_PER_ROW = WIDTH_DOTS / 8;
// Pruefsumme der 1-Bit-Daten des am Geraet bestaetigten Bildes mit „fluvo“.
const CONFIRMED_SOURCE_SHA256 = 'b1b6a204b3fa8ecfa575532bab0029cba8776dfe174f182f6ad385f3a26c584f';

interface Columns {
  readonly from: number;
  readonly to: number;
}

const WAVE: Columns = { from: 0, to: 128 };

// Spalten jeweils inklusiv, alle 55 Zeilen. Abstaende im neuen Schriftzug: f-l 5, l-o 6, o-v 3, v-u 5 Punkte.
const LETTERS: readonly {
  readonly letter: string;
  readonly source: Columns;
  readonly target: Columns;
}[] = [
  { letter: 'f', source: { from: 148, to: 173 }, target: { from: 148, to: 173 } },
  { letter: 'l', source: { from: 179, to: 189 }, target: { from: 179, to: 189 } },
  { letter: 'o', source: { from: 280, to: 317 }, target: { from: 196, to: 233 } },
  { letter: 'v', source: { from: 238, to: 276 }, target: { from: 237, to: 275 } },
  { letter: 'u', source: { from: 198, to: 232 }, target: { from: 281, to: 315 } },
];

function dot(bits: Uint8Array, x: number, y: number): 0 | 1 {
  const byte = bits[y * BYTES_PER_ROW + Math.floor(x / 8)] ?? 0;
  return (byte >> (7 - (x % 8))) & 1 ? 1 : 0;
}

// Eine Spalte als Zeichenkette von oben nach unten, damit ein Unterschied im Fehlerbild lesbar ist.
function column(bits: Uint8Array, x: number): string {
  return Array.from({ length: HEIGHT_DOTS }, (_, y) => (dot(bits, x, y) ? '#' : '.')).join('');
}

function columns(bits: Uint8Array, range: Columns): string[] {
  return Array.from({ length: range.to - range.from + 1 }, (_, offset) =>
    column(bits, range.from + offset),
  );
}

function isEmptyColumn(bits: Uint8Array, x: number): boolean {
  return !column(bits, x).includes('#');
}

function sha256(bits: Uint8Array): string {
  return createHash('sha256').update(bits).digest('hex');
}

// Alle Spalten, die zu keinem der Bereiche gehoeren.
function columnsOutside(ranges: readonly Columns[]): number[] {
  return Array.from({ length: WIDTH_DOTS }, (_, x) => x).filter(
    (x) => !ranges.some((range) => x >= range.from && x <= range.to),
  );
}

// Zusammenhaengende Spaltenbereiche mit mindestens einem gesetzten Punkt, von links nach rechts.
function inkedRuns(bits: Uint8Array, from: number): Columns[] {
  const runs: Columns[] = [];
  let start: number | undefined;
  for (let x = from; x <= WIDTH_DOTS; x += 1) {
    const inked = x < WIDTH_DOTS && !isEmptyColumn(bits, x);
    if (inked && start === undefined) start = x;
    if (!inked && start !== undefined) {
      runs.push({ from: start, to: x - 1 });
      start = undefined;
    }
  }
  return runs;
}

describe('logo source picture', () => {
  it('is the picture confirmed on the printer: wave mark and "fluvo", 320 x 55 dots', () => {
    expect(LOGO_SOURCE_BITS).toBeInstanceOf(Uint8Array);
    expect(LOGO_SOURCE_BITS.length).toBe(BYTES_PER_ROW * HEIGHT_DOTS);
    expect(sha256(LOGO_SOURCE_BITS)).toBe(CONFIRMED_SOURCE_SHA256);
  });

  it.each([{ letter: 'wave', source: WAVE }, ...LETTERS])(
    'cuts $letter out whole: the columns beside the cut are empty and the cut holds dots',
    ({ source }) => {
      if (source.from > 0) expect(isEmptyColumn(LOGO_SOURCE_BITS, source.from - 1)).toBe(true);
      if (source.to < WIDTH_DOTS - 1)
        expect(isEmptyColumn(LOGO_SOURCE_BITS, source.to + 1)).toBe(true);
      expect(columns(LOGO_SOURCE_BITS, source).join('')).toContain('#');
    },
  );
});

describe('logo on the receipt', () => {
  it('is 320 x 55 dots, one bit per dot', () => {
    expect(LOGO_WIDTH_DOTS).toBe(WIDTH_DOTS);
    expect(LOGO_HEIGHT_DOTS).toBe(HEIGHT_DOTS);
    expect(LOGO_BITS.length).toBe(BYTES_PER_ROW * HEIGHT_DOTS);
  });

  it('keeps the wave mark dot for dot from the confirmed picture', () => {
    expect(columns(LOGO_BITS, WAVE)).toEqual(columns(LOGO_SOURCE_BITS, WAVE));
  });

  it.each(LETTERS)(
    'sets $letter dot for dot from the confirmed picture at its new place',
    ({ source, target }) => {
      expect(columns(LOGO_BITS, target)).toEqual(columns(LOGO_SOURCE_BITS, source));
    },
  );

  it('spells "flovu" from left to right next to the wave mark', () => {
    const spelled = inkedRuns(LOGO_BITS, WAVE.to + 1).map((run) => {
      const match = LETTERS.find(
        ({ source }) =>
          columns(LOGO_BITS, run).join('|') === columns(LOGO_SOURCE_BITS, source).join('|'),
      );
      return match?.letter ?? '?';
    });
    expect(spelled.join('')).toBe('flovu');
  });

  it('sets no dot outside the wave mark and the letters', () => {
    const blank = columnsOutside([WAVE, ...LETTERS.map(({ target }) => target)]);
    expect(blank.filter((x) => !isEmptyColumn(LOGO_BITS, x))).toEqual([]);
  });
});

// Eine Anordnung, die ueber den Rand schreibt oder Teile uebereinanderlegt, liefe still in die naechste Zeile oder
// verschmoelze Buchstaben. Lieber gar kein Logo als ein falsch gedrucktes.
describe('composing the logo', () => {
  it('rejects a piece that would reach past the right edge', () => {
    expect(() => composeLogo(LOGO_SOURCE_BITS, [{ from: 280, to: 317, at: 300 }])).toThrow(
      /logo layout/,
    );
  });

  it('rejects a piece cut from outside the source picture', () => {
    expect(() => composeLogo(LOGO_SOURCE_BITS, [{ from: 300, to: 320, at: 0 }])).toThrow(
      /logo layout/,
    );
  });

  it('rejects a piece whose end lies before its start', () => {
    expect(() => composeLogo(LOGO_SOURCE_BITS, [{ from: 173, to: 148, at: 148 }])).toThrow(
      /logo layout/,
    );
  });

  it('rejects two pieces placed over each other', () => {
    expect(() =>
      composeLogo(LOGO_SOURCE_BITS, [
        { from: 148, to: 173, at: 148 },
        { from: 179, to: 189, at: 170 },
      ]),
    ).toThrow(/logo layout/);
  });
});
