// Kontrast zweier Farben nach WCAG 2 (relative Leuchtdichte). Gerechnet wird ohne Rundung: Die Grenzen 4,5:1 und 3:1
// gelten genau, 4,48:1 ist zu wenig.

const HEX_COLOUR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

// Anteil eines Farbkanals (0 bis 255) an der Leuchtdichte, nach der sRGB-Kennlinie aus WCAG.
function linear(channel: number): number {
  const share = channel / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const match = HEX_COLOUR.exec(hex);
  if (match === null) throw new RangeError('colour must be a six-digit hex value');
  const [red, green, blue] = match.slice(1).map((pair) => linear(Number.parseInt(pair, 16)));
  if (red === undefined || green === undefined || blue === undefined) {
    throw new RangeError('colour must be a six-digit hex value');
  }
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

// Gleich, welche der beiden Farben die Schrift ist: Die hellere steht im Zähler.
export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
