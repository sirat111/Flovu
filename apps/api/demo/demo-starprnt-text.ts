// StarPRNT-Bytes zurück in Text: Codepage 1252, Druckerbefehle fallen weg, Logo und Schnitt als Platzhalter. Nur die
// Befehle, die `encodeStarPrnt` schreibt; ein anderer bricht die Vorführung ab, statt still etwas zu verschlucken.
const ESC = 0x1b;
const GS = 0x1d;
const RS = 0x1e;
const LF = 0x0a;
const LOGO_HEADER = 9;

function commandLength(bytes: Uint8Array, at: number): number {
  const second = bytes[at + 1];
  if (second === 0x40 || second === 0x45 || second === 0x46 || second === 0x34 || second === 0x35)
    return 2;
  if (second === 0x64) return 3;
  if (second === 0x69 || second === RS) return 4;
  if (second === GS) {
    const third = bytes[at + 2];
    if (third === 0x74 || third === 0x61) return 4;
    if (third === 0x53) {
      const width = (bytes[at + 4] ?? 0) + 256 * (bytes[at + 5] ?? 0);
      const height = (bytes[at + 6] ?? 0) + 256 * (bytes[at + 7] ?? 0);
      return LOGO_HEADER + width * height;
    }
  }
  throw new Error(`Vorführung: unbekannter Druckerbefehl an Stelle ${at}`);
}

export function starPrntLines(bytes: Uint8Array): string[] {
  const decoder = new TextDecoder('windows-1252');
  const lines: string[] = [];
  let current: number[] = [];
  let at = 0;
  while (at < bytes.length) {
    const byte = bytes[at] ?? 0;
    if (byte === LF) {
      lines.push(decoder.decode(Uint8Array.from(current)));
      current = [];
      at += 1;
    } else if (byte === ESC) {
      const length = commandLength(bytes, at);
      if (bytes[at + 1] === GS && bytes[at + 2] === 0x53) lines.push('[Logo]');
      if (bytes[at + 1] === 0x64) lines.push('- - - - - - - - - - Schnitt - - - - - - - - - -');
      at += length;
    } else {
      current.push(byte);
      at += 1;
    }
  }
  if (current.length > 0) lines.push(decoder.decode(Uint8Array.from(current)));
  return lines;
}
