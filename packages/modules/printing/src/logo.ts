// Logo auf dem Bon: Wellenmarke (apps/web-staff/src/icons.tsx) und Schriftzug „flovu“, 320 x 55 Punkte, 1 Bit je
// Punkt (gesetztes Bit = schwarzer Punkt), zeilenweise von oben, links das hoechstwertige Bit.
//
// Quelle ist das am Geraet bestaetigte Bild mit dem frueheren Schriftzug „fluvo“ (ADR 0063). Es enthaelt genau die
// Buchstaben von „flovu“; Welle und Buchstaben werden Punkt fuer Punkt uebernommen und nur neu angeordnet, damit
// Strichstaerke und Schaerfe die am Drucker erprobten bleiben. Nicht von Hand aendern: ein neues Quellbild oder eine
// neue Anordnung muss erst am Drucker abgenommen werden.

export const LOGO_WIDTH_DOTS = 320;
export const LOGO_HEIGHT_DOTS = 55;

const BYTES_PER_ROW = LOGO_WIDTH_DOTS / 8;

const LOGO_SOURCE_BITS_BASE64 = [
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAP/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAf/wf/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf/8H/wAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//B/8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAH//wf/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//8H/wAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB///B/8AAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAf//wf/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//8',
  'H/wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/+AB/8AAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAA//AAf/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAP/gAH/wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/4AB/8AAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/+AAf/AAAAAAAAAAAAAAAAAAAAAAAAAAA/0AAAAAA',
  'AAAAAAAAAAAAP/gAH/wAAAAAAAAAAAAAAAAAAAAAAAAAH79+AAAAAAAAAAAAAAAAAD/4AB/8AAAA',
  'AAAAAAAAAAAAAAAAAAAAAP///8AAAAAAAAAAAAAAAAA/+AAf/AAAAAAAAAAAAAAAAAAAAAAAAAP/',
  '///QAAAAAAAAAAAAAAAAP/gAH/wAAAAAAAAAAAAAAAAD/wAAAAAH////uAAAAAAAAAAAAAAAD///',
  '+B/8A/+AA/+D/8AAf/gAH//wAAAAL/////0AAAAAAAAAAAAAAA////gf/AP/gAP/gf/AAH/wAP//',
  '/AAAAH/////7gAAAAAAAAAAAAAAP///4H/wD/4AD/4H/4AB/8AH///8AAAH//////+AAAAAAAAAA',
  'AAAAD///+B/8A/+AA/+B/+AA//AD////gAHz///A///z4AAAAAAAB8AAAA////gf/AP/gAP/gP/g',
  'AP/gD////8AH///wAAP///gAAAAAAB/wAAAP///4H/wD/4AD/4D/8AD/4A/////gH///QAAAv//+',
  'AAAAAAB//AAAD///+B/8A/+AA/+A//AB/+Af////4D///wAAAD///wAAAAAA//4AAA////gf/AP/',
  'gAP/gH/wAf/AP/////A///wAAAAP//8AAAAAAP/+AAAAP/gAH/wD/4AD/4B/8AH/wD/+Af/4f//4',
  'AAAAB///gAAAAAH//wAAAD/4AB/8A/+AA/+AP/gB/4B//AB/+H//4AAAAAH//4AAAAAB//8AAAA/',
  '+AAf/AP/gAP/gD/4A/+Af/gAf/j//+AAAAAB///AAAAAA///gAAAP/gAH/wD/4AD/4A/+AP/gP/w',
  'AD/8///gAAAAAf//wAAAAAP//4AAAD/4AB/8A/+AA/+AH/wD/wD/8AA//P//4AAAAAH//8AAAAAD',
  '//+AAAA/+AAf/AP/gAP/gB/8B/8A/+AAH/z//+AAAAAB///AAAAAA///gAAAP/gAH/wD/4AD/4Af',
  '/Af/AP/gAB/8///gAAAAAf//wAAAAAP//4AAAD/4AB/8A/+AA/+AD/wH/gD/4AAf/H//wAAAAAD/',
  '/8AAAAAD//8AAAA/+AAf/AP/gAP/gA/+B/4A/+AAH/x//8AAAAAA///gAAAAB///AAAAP/gAH/wD',
  '/4AD/4AP/g/8AP/gAB/8P/+AAAAAAH//+AAAAB///gAAAD/4AB/8A/+AA/+AB/4P/AD/4AAf/D//',
  'gAAAAAB///wAAAA///4AAAA/+AAf/AP/gAP/gAf/D/wA/+AAH/wf/wAAAAAAP//+AAAAf//8AAAA',
  'P/gAH/wD/4AD/4AH/x/4AP/gAB/8B/wAAAAAAA///0AAAv//8AAAAD/4AB/8A/+AA/+AA/8f+AD/',
  '4AAf/AHwAAAAAAAD5/7wAAd/98AAAAA/+AAf/AP/gAP/gAP/H/gA/+AAH/wAAAAAAAAAAAP//0L/',
  '/8AAAAAAP/gAH/wD/4AH/4AD/5/wAP/wAD/8AAAAAAAAAAAB//9+//+AAAAAAD/4AB/8A//AB/+A',
  'Af+/8AD/8AA//AAAAAAAAAAAAH/////+AAAAAAA/+AAf/AP/wAf/gAH/v+AAf/gAf/gAAAAAAAAA',
  'AAAv////9AAAAAAAP/gAH/wB/+AP/4AA/7/gAH/8AH/4AAAAAAAAAAAAD/////AAAAAAAD/4AB/8',
  'Af/wH/+AAP//4AA//gH/8AAAAAAAAAAAAAP////AAAAAAAA/+AAf/AH/////gAD//8AAP/////AA',
  'AAAAAAAAAAAA////AAAAAAAAP/gAH/wB/////4AAf//AAB/////gAAAAAAAAAAAAAB//+AAAAAAA',
  'AD/4AB/8AP////+AAH//wAAf////wAAAAAAAAAAAAAAA/wAAAAAAAAA/+AAf/AD///v/gAB//4AA',
  'D////4AAAAAAAAAAAAAAAAAAAAAAAAAAP/gAH/wAf//z/4AAP/+AAAf///8AAAAAAAAAAAAAAAAA',
  'AAAAAAAAAD/4AB/8AD//4/+AAD//AAAB///+AAAAAAAAAAAAAAAAAAAAAAAAAAA/+AAf/AAf/8P/',
  'gAA//wAAAP///AAAAAAAAAAAAAAAAAAAAAAAAAAAP/gAH/wAD/+D/4AAH/8AAAA//+AAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAH8AAAAAAAAAAAAA/8AAA==',
].join('');

export const LOGO_SOURCE_BITS: Uint8Array = Uint8Array.from(
  Buffer.from(LOGO_SOURCE_BITS_BASE64, 'base64'),
);

// Spaltenbereich im Quellbild (einschliesslich) und die Spalte, an der er im Logo beginnt. Jeder Bereich hat im
// Quellbild leere Nachbarspalten, schneidet also keinen Buchstaben an. Abstaende zwischen den Buchstaben in Punkten:
// f-l 5 (wie im Quellbild), l-o 6, o-v 3, v-u 5; die Abstaende richten sich nach den Formen (Stamm, Rundung, Schraege).
export interface LogoPiece {
  readonly from: number;
  readonly to: number;
  readonly at: number;
}

const LOGO_PIECES: readonly LogoPiece[] = [
  { from: 0, to: 128, at: 0 }, // Welle, an ihrer Stelle
  { from: 148, to: 173, at: 148 }, // f
  { from: 179, to: 189, at: 179 }, // l
  { from: 280, to: 317, at: 196 }, // o
  { from: 238, to: 276, at: 237 }, // v
  { from: 198, to: 232, at: 281 }, // u
];

function hasDot(bits: Uint8Array, x: number, y: number): boolean {
  return (((bits[y * BYTES_PER_ROW + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1) === 1;
}

// Ein Teil ausserhalb des Bildes liefe still in die naechste Zeile, uebereinanderliegende Teile verschmoelzen
// Buchstaben. Lieber gar kein Logo als ein falsch gedrucktes.
function assertLayout(pieces: readonly LogoPiece[]): void {
  const taken = new Set<number>();
  for (const { from, to, at } of pieces) {
    const width = to - from + 1;
    const inside =
      Number.isInteger(from) &&
      Number.isInteger(to) &&
      Number.isInteger(at) &&
      from >= 0 &&
      at >= 0 &&
      width > 0 &&
      to < LOGO_WIDTH_DOTS &&
      at + width <= LOGO_WIDTH_DOTS;
    if (!inside) throw new Error('logo layout: piece lies outside the picture');
    for (let x = at; x < at + width; x += 1) {
      if (taken.has(x)) throw new Error('logo layout: pieces overlap');
      taken.add(x);
    }
  }
}

export function composeLogo(source: Uint8Array, pieces: readonly LogoPiece[]): Uint8Array {
  assertLayout(pieces);
  const logo = new Uint8Array(BYTES_PER_ROW * LOGO_HEIGHT_DOTS);
  for (const piece of pieces) {
    for (let y = 0; y < LOGO_HEIGHT_DOTS; y += 1) {
      for (let x = piece.from; x <= piece.to; x += 1) {
        if (!hasDot(source, x, y)) continue;
        const target = piece.at + (x - piece.from);
        const index = y * BYTES_PER_ROW + (target >> 3);
        logo[index] = (logo[index] ?? 0) | (0x80 >> (target & 7));
      }
    }
  }
  return logo;
}

// Passen Daten und Groesse nicht zusammen, liefe der Rest des Bons als Bilddaten in den Drucker. Lieber gar nicht
// laden als falsch drucken.
if (LOGO_SOURCE_BITS.length !== BYTES_PER_ROW * LOGO_HEIGHT_DOTS) {
  throw new Error('logo: source bit data does not match the logo size');
}

export const LOGO_BITS: Uint8Array = composeLogo(LOGO_SOURCE_BITS, LOGO_PIECES);
