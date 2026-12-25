// Text, den der Anbieter oder ein Sprachmodell geschrieben hat, für Bildschirm und Bericht: eine Zeile, ohne
// Steuerzeichen, gekürzt. Sonst könnte eine Begründung den Schirm löschen oder ein bestandenes Ergebnis vortäuschen.
export function plainText(text: string, maxChars: number): string {
  return text
    .replace(/[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .trim()
    .slice(0, maxChars);
}
