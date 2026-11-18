import { MAX_ORDER_TOTAL_CENTS, type Cents } from '@fluvo/schemas';

// Getippter Euro-Betrag → Cent. Nur Umwandlung, keine Preisrechnung: ob der Betrag gilt, entscheidet der
// Server (Regel 5). Komma oder Punkt trennen höchstens zwei Nachkommastellen ab; Tausenderpunkte,
// Vorzeichen, Exponenten und Text sind keine Eingabe. Gerechnet wird auf den Ziffern, nie mit
// Gleitkomma. `null`, wenn der Text kein Betrag bis zur Obergrenze ist.
const EURO_INPUT = /^(\d+)(?:[.,](\d{1,2}))?$/;

export function parseEuroInput(text: string): Cents | null {
  const match = EURO_INPUT.exec(text.trim());
  if (match === null) return null;
  const euros = match[1] ?? '';
  const cents = (match[2] ?? '').padEnd(2, '0');
  // Länger als die Obergrenze kann nicht gelten; so bleibt die Zahl sicher im Ganzzahlbereich.
  if (euros.replace(/^0+/, '').length > String(MAX_ORDER_TOTAL_CENTS).length) return null;
  const total = Number(euros) * 100 + Number(cents);
  return total > MAX_ORDER_TOTAL_CENTS ? null : total;
}

// Steht im Feld ein Betrag in der erlaubten Schreibweise? Dann scheitert `parseEuroInput` nur an der Obergrenze — das
// Formular kann „zu hoch“ statt „nicht lesbar“ sagen.
export function isEuroShaped(text: string): boolean {
  return EURO_INPUT.test(text.trim());
}

// Betrag als Vorbelegung des Feldes („14,00“): nur Darstellung der Ziffern, ohne Euro-Zeichen.
export function euroInputText(cents: Cents): string {
  const euros = Math.floor(cents / 100);
  return `${euros},${String(cents % 100).padStart(2, '0')}`;
}
