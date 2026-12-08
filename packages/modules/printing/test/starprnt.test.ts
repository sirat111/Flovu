import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderReceipt, type ReceiptLine, type ReceiptTextSize } from '../src/receipt-layout.js';
import { encodeStarPrnt } from '../src/starprnt.js';
import {
  deliveryNow,
  pickupPreorder,
  restaurant,
  takeawayWithoutTime,
} from './receipt-fixtures.js';
import { parseStarPrnt, printedLines, type StarPrntToken } from './starprnt-stream.js';

// Bon-Zeilen als StarPRNT-Druckbefehle fuer den Star TSP143IV (80 mm, 576 Punkte, 48 Zeichen). Die Befehle sind am
// Geraet mit einem Testdruck belegt (StarPRNT Command Specifications Rev. 4.20): Initialisieren, Codepage 1252,
// Druckdichte Standard, Groesse ueber ESC i, fett ESC E/F, weiss auf schwarz ESC 4/5, Logo als Rastergrafik
// ESC GS S, Vorschub und Teilschnitt ESC d 3. Der Text kommt vom Layout fertig ausgerichtet und gepolstert; die
// Kodierung setzt ihn nur in Befehle um.

const PREAMBLE = [0x1b, 0x40, 0x1b, 0x1d, 0x74, 0x20, 0x1b, 0x1e, 0x64, 0x03];
const CUT = [0x1b, 0x64, 0x03];
const LF = 0x0a;
const RECEIPT_WIDTH_DOTS = 576;
// Pruefsumme der 1-Bit-Daten des Logos „flovu“, am Geraet bestaetigt am 2026-12-08; aendert sich das Bild, muss es neu
// am Drucker abgenommen werden.
const CONFIRMED_LOGO_SHA256 = '29946784dfbafe40bf6130210e6161d5f15f5307072c3b209ac3a5e08e9e9bfa';
// Grenze, die der Testserver je Druckauftrag annimmt.
const MAX_JOB_BYTES = 64 * 1024;

// Erwartete Bytes aus Zahlen und reinem ASCII-Text, damit die Goldwerte lesbar bleiben.
function bytes(...parts: readonly (readonly number[] | string)[]): number[] {
  return parts.flatMap((part) =>
    typeof part === 'string' ? [...part].map((character) => character.charCodeAt(0)) : [...part],
  );
}

function text(
  value: string,
  size: ReceiptTextSize = 'normal',
  bold = false,
  invert = false,
): ReceiptLine {
  return { kind: 'text', text: value, size, bold, invert };
}

function encoded(lines: readonly ReceiptLine[]): number[] {
  return [...encodeStarPrnt(lines)];
}

function rasters(tokens: readonly StarPrntToken[]) {
  return tokens.flatMap((token) => (token.cmd === 'raster' ? [token] : []));
}

describe('encodeStarPrnt: frame of a print job', () => {
  it('starts with initialise, code page 1252 and standard print density', () => {
    expect(encoded([{ kind: 'cut' }]).slice(0, PREAMBLE.length)).toEqual(PREAMBLE);
  });

  it('turns the cut line into feed and partial cut', () => {
    expect(encoded([{ kind: 'cut' }])).toEqual(bytes(PREAMBLE, CUT));
  });

  it('returns bytes', () => {
    expect(encodeStarPrnt([])).toBeInstanceOf(Uint8Array);
  });
});

describe('encodeStarPrnt: text lines', () => {
  it('sends a normal line as plain text and a line feed, without any style command', () => {
    expect(encoded([text('Eingang   Mi 11.11.2026')])).toEqual(
      bytes(PREAMBLE, 'Eingang   Mi 11.11.2026', [LF]),
    );
  });

  it('sends an empty line as a bare line feed', () => {
    expect(encoded([text('')])).toEqual(bytes(PREAMBLE, [LF]));
  });

  it('sets the size before a tall line and returns to normal after its line feed', () => {
    expect(encoded([text('2x Tiramisu', 'tall')])).toEqual(
      bytes(PREAMBLE, [0x1b, 0x69, 0x01, 0x00], '2x Tiramisu', [LF], [0x1b, 0x69, 0x00, 0x00]),
    );
  });

  it('sets double height and width for a wide line and returns to normal after it', () => {
    expect(encoded([text('Nr. 412', 'wide_tall')])).toEqual(
      bytes(PREAMBLE, [0x1b, 0x69, 0x01, 0x01], 'Nr. 412', [LF], [0x1b, 0x69, 0x00, 0x00]),
    );
  });

  it('switches bold on before the text and off before the line feed', () => {
    expect(encoded([text('Pizzeria Beispiel', 'normal', true)])).toEqual(
      bytes(PREAMBLE, [0x1b, 0x45], 'Pizzeria Beispiel', [0x1b, 0x46], [LF]),
    );
  });

  it('switches white on black on before the text and off before the line feed', () => {
    expect(encoded([text('HINWEIS', 'normal', false, true)])).toEqual(
      bytes(PREAMBLE, [0x1b, 0x34], 'HINWEIS', [0x1b, 0x35], [LF]),
    );
  });

  it('encodes a short receipt byte for byte: sizes, bold, white on black, rules and cut', () => {
    const lines: ReceiptLine[] = [
      text('     Nr. 418', 'wide_tall', true),
      text('     VORBESTELLUNG      ', 'wide_tall', true, true),
      text('Eingang', 'normal'),
      { kind: 'rule', char: '-' },
      text('1x Tiramisu    4,50', 'tall', true),
      { kind: 'rule', char: '=' },
      text('   Pizzeria Beispiel', 'normal', true),
      { kind: 'cut' },
    ];
    expect(encoded(lines)).toEqual(
      bytes(
        PREAMBLE,
        [0x1b, 0x69, 0x01, 0x01, 0x1b, 0x45],
        '     Nr. 418',
        [0x1b, 0x46, LF, 0x1b, 0x69, 0x00, 0x00],
        [0x1b, 0x69, 0x01, 0x01, 0x1b, 0x45, 0x1b, 0x34],
        '     VORBESTELLUNG      ',
        [0x1b, 0x35, 0x1b, 0x46, LF, 0x1b, 0x69, 0x00, 0x00],
        'Eingang',
        [LF],
        '-'.repeat(48),
        [LF],
        [0x1b, 0x69, 0x01, 0x00, 0x1b, 0x45],
        '1x Tiramisu    4,50',
        [0x1b, 0x46, LF, 0x1b, 0x69, 0x00, 0x00],
        '='.repeat(48),
        [LF],
        [0x1b, 0x45],
        '   Pizzeria Beispiel',
        [0x1b, 0x46, LF],
        CUT,
      ),
    );
  });

  it('keeps the trailing spaces of a line, so a white-on-black bar keeps its full width', () => {
    const bar = '     VORBESTELLUNG      ';
    const [line] = printedLines(
      parseStarPrnt(encodeStarPrnt([text(bar, 'wide_tall', true, true)])),
    );
    expect(line?.text).toBe(bar);
  });

  it('prints a rule as 48 dashes or 48 equals signs in normal size', () => {
    const lines = printedLines(
      parseStarPrnt(
        encodeStarPrnt([
          text('GESAMT', 'wide_tall', true),
          { kind: 'rule', char: '-' },
          { kind: 'rule', char: '=' },
        ]),
      ),
    );
    expect(lines.slice(1)).toEqual([
      { text: '-'.repeat(48), size: 'normal', bold: false, invert: false },
      { text: '='.repeat(48), size: 'normal', bold: false, invert: false },
    ]);
  });

  it('encodes the text in code page 1252', () => {
    expect(encoded([text('Größe 12,50 €')])).toEqual(
      bytes(
        PREAMBLE,
        [0x47, 0x72, 0xf6, 0xdf, 0x65, 0x20, 0x31, 0x32, 0x2c, 0x35, 0x30, 0x20, 0x80],
        [LF],
      ),
    );
  });

  it('transliterates names outside code page 1252 on the way to the printer', () => {
    const [line] = printedLines(
      parseStarPrnt(encodeStarPrnt([text('Şükrü Yılmaz', 'normal', true)])),
    );
    expect(line?.text).toBe('Sükrü Yilmaz');
  });
});

describe('encodeStarPrnt: no command smuggled in through free text', () => {
  it('drops an escape sequence in a customer name instead of sending it as a command', () => {
    expect(encoded([text('Max\u001bd\u0003Mann')])).toEqual(bytes(PREAMBLE, 'MaxdMann', [LF]));
  });

  it('does not let a line feed, carriage return or C1 control inside a text start a new command', () => {
    const lines = [text('Notiz: \u001b@\n\u001bi\u0001\u0001\r\u009bklingeln', 'normal')];
    const tokens = parseStarPrnt(encodeStarPrnt(lines));
    expect(tokens.filter((token) => token.cmd !== 'text')).toEqual([
      { cmd: 'init' },
      { cmd: 'codepage', n: 32 },
      { cmd: 'density', n: 3 },
      { cmd: 'lf' },
    ]);
  });
});

describe('encodeStarPrnt: logo', () => {
  function logoTokens(): StarPrntToken[] {
    return parseStarPrnt(encodeStarPrnt([{ kind: 'logo' }])).slice(3);
  }

  it('prints the logo centred: alignment centre, raster graphic, alignment left again', () => {
    expect(logoTokens().map((token) => token.cmd)).toEqual(['align', 'raster', 'align']);
    const [before, , after] = logoTokens();
    expect(before).toEqual({ cmd: 'align', n: 1 });
    expect(after).toEqual({ cmd: 'align', n: 0 });
  });

  it('sends the logo as a one-bit raster with matching size header and data length', () => {
    const encodedLogo = encoded([{ kind: 'logo' }]);
    expect(encodedLogo.slice(PREAMBLE.length, PREAMBLE.length + 8)).toEqual([
      0x1b, 0x1d, 0x61, 0x01, 0x1b, 0x1d, 0x53, 0x01,
    ]);
    const [raster] = rasters(logoTokens());
    expect(raster).toBeDefined();
    if (raster === undefined) return;
    expect(raster.data.length).toBe(raster.bytesPerRow * raster.rows);
    // Header, Daten und das Zuruecksetzen der Ausrichtung fuellen den Rest genau aus.
    expect(encodedLogo.length).toBe(PREAMBLE.length + 4 + 9 + raster.data.length + 4);
  });

  it('fits the logo on the 80 mm paper and keeps it a visible picture', () => {
    const [raster] = rasters(logoTokens());
    expect(raster).toBeDefined();
    if (raster === undefined) return;
    expect(raster.bytesPerRow).toBeGreaterThan(0);
    expect(raster.bytesPerRow * 8).toBeLessThanOrEqual(RECEIPT_WIDTH_DOTS);
    expect(raster.rows).toBeGreaterThan(0);
    expect(raster.data.some((byte) => byte !== 0)).toBe(true);
    expect(raster.data.some((byte) => byte !== 0xff)).toBe(true);
  });

  it('sends the same logo every time', () => {
    expect(encoded([{ kind: 'logo' }])).toEqual(encoded([{ kind: 'logo' }]));
  });

  it('prints the logo confirmed on the printer: wave mark and "flovu", 320 x 55 dots', () => {
    const encodedLogo = encoded([{ kind: 'logo' }]);
    // xL xH yL yH: 40 Bytes je Zeile (320 Punkte), 55 Zeilen.
    expect(encodedLogo.slice(PREAMBLE.length + 8, PREAMBLE.length + 13)).toEqual([40, 0, 55, 0, 0]);
    const [raster] = rasters(logoTokens());
    expect(raster?.data.length).toBe(2200);
    expect(
      createHash('sha256')
        .update(raster?.data ?? new Uint8Array())
        .digest('hex'),
    ).toBe(CONFIRMED_LOGO_SHA256);
  });
});

describe('encodeStarPrnt: whole receipts from the layout', () => {
  const receipts = [
    ['immediate delivery, station copy', deliveryNow, 'station'],
    ['immediate delivery, driver/customer copy', deliveryNow, 'fahrer_kunde'],
    ['pickup preorder', pickupPreorder, 'single'],
    ['takeaway without time', takeawayWithoutTime, 'single'],
  ] as const;

  it.each(receipts)(
    'prints every line of the %s in its style and nothing else',
    (_, order, copy) => {
      const lines = renderReceipt({ order, restaurant, bon_type: 'initial', copy });
      const tokens = parseStarPrnt(encodeStarPrnt(lines));
      const expected = lines.flatMap((line) => {
        if (line.kind === 'text') {
          return [{ text: line.text, size: line.size, bold: line.bold, invert: line.invert }];
        }
        if (line.kind === 'rule') {
          return [{ text: line.char.repeat(48), size: 'normal', bold: false, invert: false }];
        }
        return [];
      });
      expect(printedLines(tokens)).toEqual(expected);
      expect(rasters(tokens)).toHaveLength(1);
      expect(tokens.at(-1)).toEqual({ cmd: 'cut', n: 3 });
    },
  );

  it.each(receipts)(
    'leaves bold and white on black off at every line feed of the %s',
    (_, order, copy) => {
      const tokens = parseStarPrnt(
        encodeStarPrnt(renderReceipt({ order, restaurant, bon_type: 'initial', copy })),
      );
      let bold = false;
      let invert = false;
      let size = '1x1';
      for (const token of tokens) {
        if (token.cmd === 'bold') bold = token.on;
        if (token.cmd === 'invert') invert = token.on;
        if (token.cmd === 'size') size = `${token.height}x${token.width}`;
        if (token.cmd === 'lf') expect({ bold, invert }).toEqual({ bold: false, invert: false });
      }
      expect(size).toBe('1x1');
    },
  );

  it.each(receipts)('keeps the %s below the 64 KiB a print job may have', (_, order, copy) => {
    const job = encodeStarPrnt(renderReceipt({ order, restaurant, bon_type: 'initial', copy }));
    expect(job.length).toBeLessThan(MAX_JOB_BYTES);
    expect([...job.slice(0, PREAMBLE.length)]).toEqual(PREAMBLE);
    expect([...job.slice(-CUT.length)]).toEqual(CUT);
  });
});
