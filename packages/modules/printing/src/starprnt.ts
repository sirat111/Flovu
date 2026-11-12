import { toCp1252 } from './cp1252.js';
import { LOGO_BITS, LOGO_HEIGHT_DOTS, LOGO_WIDTH_DOTS } from './logo.js';
import type { ReceiptLine, ReceiptTextSize } from './receipt-layout.js';

// Bon-Zeilen als StarPRNT-Druckbefehle fuer den Star TSP143IV (80 mm, 48 Zeichen). Nur Befehle, die am Geraet mit
// einem Testdruck belegt sind (StarPRNT Command Specifications Rev. 4.20). Der Text kommt fertig ausgerichtet vom
// Layout; hier wird er nur in Codepage 1252 gesetzt. Jede Zeile setzt ihren Stil selbst und nimmt ihn nach dem
// Zeilenvorschub zurueck, damit keine Zeile den Stil der vorigen erbt.

const ESC = 0x1b;
const GS = 0x1d;
const RS = 0x1e;
const LF = 0x0a;

const RULE_WIDTH = 48;

const INITIALISE = [ESC, 0x40];
const CODE_PAGE_1252 = [ESC, GS, 0x74, 32];
const DENSITY_STANDARD = [ESC, RS, 0x64, 3];
const BOLD_ON = [ESC, 0x45];
const BOLD_OFF = [ESC, 0x46];
const INVERT_ON = [ESC, 0x34];
const INVERT_OFF = [ESC, 0x35];
const ALIGN_CENTRE = [ESC, GS, 0x61, 1];
const ALIGN_LEFT = [ESC, GS, 0x61, 0];
const FEED_AND_PARTIAL_CUT = [ESC, 0x64, 3];

// ESC i n1 n2: n1 = Hoehe - 1, n2 = Breite - 1.
const SIZE: Record<ReceiptTextSize, readonly number[]> = {
  normal: [ESC, 0x69, 0, 0],
  tall: [ESC, 0x69, 1, 0],
  wide_tall: [ESC, 0x69, 1, 1],
};

const LOGO_BYTES_PER_ROW = LOGO_WIDTH_DOTS / 8;

export function encodeStarPrnt(lines: readonly ReceiptLine[]): Uint8Array {
  const out: number[] = [...INITIALISE, ...CODE_PAGE_1252, ...DENSITY_STANDARD];
  for (const line of lines) {
    switch (line.kind) {
      case 'text':
        out.push(...textLine(line.text, line.size, line.bold, line.invert));
        break;
      case 'rule':
        out.push(...toCp1252(line.char.repeat(RULE_WIDTH)), LF);
        break;
      case 'logo':
        out.push(...logo());
        break;
      case 'cut':
        out.push(...FEED_AND_PARTIAL_CUT);
        break;
    }
  }
  return Uint8Array.from(out);
}

function textLine(text: string, size: ReceiptTextSize, bold: boolean, invert: boolean): number[] {
  const bytes: number[] = [];
  if (size !== 'normal') bytes.push(...SIZE[size]);
  if (bold) bytes.push(...BOLD_ON);
  if (invert) bytes.push(...INVERT_ON);
  bytes.push(...toCp1252(text));
  if (invert) bytes.push(...INVERT_OFF);
  if (bold) bytes.push(...BOLD_OFF);
  bytes.push(LF);
  if (size !== 'normal') bytes.push(...SIZE.normal);
  return bytes;
}

// ESC GS S m xL xH yL yH n: m = 1 (ein Bit je Punkt), n = 0 (ein Ton), danach die Daten zeilenweise.
function logo(): number[] {
  return [
    ...ALIGN_CENTRE,
    ESC,
    GS,
    0x53,
    1,
    LOGO_BYTES_PER_ROW % 256,
    Math.floor(LOGO_BYTES_PER_ROW / 256),
    LOGO_HEIGHT_DOTS % 256,
    Math.floor(LOGO_HEIGHT_DOTS / 256),
    0,
    ...LOGO_BITS,
    ...ALIGN_LEFT,
  ];
}
