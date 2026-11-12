import type { ReceiptLine } from '../src/receipt-layout.js';

// Text-Darstellung des Zeilenmodells fuer lesbare Vergleiche, angelehnt an das Bon-Muster: doppelt breite Schrift
// steht als Buchstaben mit Leerzeichen, so dass jede Zeile 48 Spalten zeigt wie auf dem Papier. Vor jeder Textzeile
// stehen drei Zeichen fuer den Stil:
//   1. Groesse: `.` normal, `H` doppelt hoch, `W` doppelt breit und hoch
//   2. `B` fett, sonst `.`
//   3. `I` weiss auf schwarz, sonst `.`
// Leerzeichen am Zeilenende fallen weg; die volle Breite eines Balkens prueft ein eigener Test.

export function receiptToText(lines: readonly ReceiptLine[]): string[] {
  return lines.map((line) => {
    switch (line.kind) {
      case 'logo':
        return '[logo]';
      case 'cut':
        return '[cut]';
      case 'rule':
        return `    ${line.char.repeat(48)}`;
      case 'text': {
        const size = line.size === 'normal' ? '.' : line.size === 'tall' ? 'H' : 'W';
        const style = `${size}${line.bold ? 'B' : '.'}${line.invert ? 'I' : '.'}`;
        const body = line.size === 'wide_tall' ? [...line.text].join(' ') : line.text;
        return `${style} ${body}`.trimEnd();
      }
    }
  });
}
