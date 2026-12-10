import type { ReceiptTextSize } from '../src/receipt-layout.js';

// Liest einen StarPRNT-Datenstrom zurueck in Befehle, damit die Tests das Ergebnis pruefen koennen, ohne die Umsetzung
// nachzubauen. Bekannt sind nur die Befehle, die am Star TSP143IV belegt sind (StarPRNT Command Specifications
// Rev. 4.20); jedes andere Steuerbyte ist ein Fehler. So faellt ein eingeschleuster Befehl oder ein falsch langes Logo
// sofort auf.

export type StarPrntToken =
  | { readonly cmd: 'init' }
  | { readonly cmd: 'codepage'; readonly n: number }
  | { readonly cmd: 'density'; readonly n: number }
  | { readonly cmd: 'align'; readonly n: number }
  | { readonly cmd: 'size'; readonly height: number; readonly width: number }
  | { readonly cmd: 'bold'; readonly on: boolean }
  | { readonly cmd: 'invert'; readonly on: boolean }
  | {
      readonly cmd: 'raster';
      readonly bytesPerRow: number;
      readonly rows: number;
      readonly data: Uint8Array;
    }
  | { readonly cmd: 'cut'; readonly n: number }
  | { readonly cmd: 'text'; readonly bytes: Uint8Array }
  | { readonly cmd: 'lf' };

const ESC = 0x1b;
const GS = 0x1d;
const RS = 0x1e;
const LF = 0x0a;

export function parseStarPrnt(bytes: Uint8Array): StarPrntToken[] {
  const tokens: StarPrntToken[] = [];
  let i = 0;
  const at = (index: number): number => {
    const value = bytes[index];
    if (value === undefined) throw new Error(`stream ends inside a command at byte ${index}`);
    return value;
  };
  while (i < bytes.length) {
    const byte = at(i);
    if (byte === LF) {
      tokens.push({ cmd: 'lf' });
      i += 1;
      continue;
    }
    if (byte !== ESC) {
      if (byte < 0x20 || byte === 0x7f) {
        throw new Error(`control byte 0x${byte.toString(16)} at ${i} outside a command`);
      }
      const start = i;
      while (i < bytes.length && at(i) !== ESC && at(i) !== LF && at(i) >= 0x20 && at(i) !== 0x7f) {
        i += 1;
      }
      tokens.push({ cmd: 'text', bytes: bytes.slice(start, i) });
      continue;
    }
    const op = at(i + 1);
    if (op === 0x40) {
      tokens.push({ cmd: 'init' });
      i += 2;
    } else if (op === 0x45 || op === 0x46) {
      tokens.push({ cmd: 'bold', on: op === 0x45 });
      i += 2;
    } else if (op === 0x34 || op === 0x35) {
      tokens.push({ cmd: 'invert', on: op === 0x34 });
      i += 2;
    } else if (op === 0x69) {
      tokens.push({ cmd: 'size', height: at(i + 2) + 1, width: at(i + 3) + 1 });
      i += 4;
    } else if (op === 0x64) {
      tokens.push({ cmd: 'cut', n: at(i + 2) });
      i += 3;
    } else if (op === RS && at(i + 2) === 0x64) {
      tokens.push({ cmd: 'density', n: at(i + 3) });
      i += 4;
    } else if (op === GS && at(i + 2) === 0x74) {
      tokens.push({ cmd: 'codepage', n: at(i + 3) });
      i += 4;
    } else if (op === GS && at(i + 2) === 0x61) {
      tokens.push({ cmd: 'align', n: at(i + 3) });
      i += 4;
    } else if (op === GS && at(i + 2) === 0x53) {
      // ESC GS S m xL xH yL yH n d...: m = 1 (ein Bit je Punkt), n = 0 (Ton), danach xBytes * yZeilen Daten.
      if (at(i + 3) !== 1) throw new Error(`raster mode ${at(i + 3)} at ${i}`);
      const bytesPerRow = at(i + 4) + at(i + 5) * 256;
      const rows = at(i + 6) + at(i + 7) * 256;
      if (at(i + 8) !== 0) throw new Error(`raster tone ${at(i + 8)} at ${i}`);
      const start = i + 9;
      const end = start + bytesPerRow * rows;
      if (end > bytes.length) throw new Error(`raster at ${i} runs past the end of the stream`);
      tokens.push({ cmd: 'raster', bytesPerRow, rows, data: bytes.slice(start, end) });
      i = end;
    } else {
      throw new Error(`unknown command ESC 0x${op.toString(16)} at ${i}`);
    }
  }
  return tokens;
}

export interface PrintedLine {
  readonly text: string;
  readonly size: ReceiptTextSize;
  readonly bold: boolean;
  readonly invert: boolean;
}

const SIZES: Record<string, ReceiptTextSize> = {
  '1x1': 'normal',
  '2x1': 'tall',
  '2x2': 'wide_tall',
};

const cp1252 = new TextDecoder('windows-1252');

export function decodeCp1252(bytes: Uint8Array): string {
  return cp1252.decode(bytes);
}

// Spielt die Befehle nach und liefert jede gedruckte Zeile mit dem Stil, in dem ihr Text stand. Wechselt der Stil
// mitten im Text einer Zeile, ist das ein Fehler: das Zeilenmodell kennt nur einen Stil je Zeile.
export function printedLines(tokens: readonly StarPrntToken[]): PrintedLine[] {
  const lines: PrintedLine[] = [];
  let size: ReceiptTextSize = 'normal';
  let bold = false;
  let invert = false;
  let text: number[] = [];
  let style: Omit<PrintedLine, 'text'> | null = null;
  for (const token of tokens) {
    switch (token.cmd) {
      case 'size': {
        const next = SIZES[`${token.height}x${token.width}`];
        if (next === undefined) {
          throw new Error(
            // fluvo-pii-ok: `token` ist ein Befehl des Druckdatenstroms, kein Zugangs-Token
            `size ${token.height}x${token.width} is not used`,
          );
        }
        size = next;
        break;
      }
      case 'bold':
        bold = token.on;
        break;
      case 'invert':
        invert = token.on;
        break;
      case 'text': {
        const current = { size, bold, invert };
        if (style === null) style = current;
        else if (JSON.stringify(style) !== JSON.stringify(current)) {
          throw new Error('style changes inside a line');
        }
        text.push(...token.bytes);
        break;
      }
      case 'lf':
        lines.push({
          text: decodeCp1252(Uint8Array.from(text)),
          ...(style ?? { size, bold, invert }),
        });
        text = [];
        style = null;
        break;
      default:
        break;
    }
  }
  return lines;
}
