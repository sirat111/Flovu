// Kontrast zweier Farben nach WCAG 2 (relative Leuchtdichte), aus den Zeichenketten, die `getComputedStyle` im Browser
// liefert (`rgb(...)` oder `rgba(...)` mit Komma). Gemeinsame Mess-Hilfe für die Browser-Läufe, damit die Kontrast-Formel
// nur an einer Stelle steht. `zoom-kontrast.spec.ts` trägt dieselbe Formel noch als eigene `contrast`/`parseRgb`/
// `luminance` und könnte auf diese Hilfe umgestellt werden; geändert wird sie hier nicht.
//
// Eine halbdurchsichtige Farbe (Alpha unter 1) ließe sich nur gegen das berechnen, was dahinter liegt; statt falsch zu
// rechnen, bricht die Messung mit einer klaren Meldung ab. Unbekannte Schreibweisen (`color(srgb …)`) wirft die Formel
// ebenfalls, statt eine Zahl zu erfinden.

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export function parseRgb(text: string): Rgb {
  const match =
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*(?:,\s*(\d*\.?\d+)\s*)?\)$/.exec(
      text,
    );
  if (match === null) {
    throw new Error(`Farbe nicht lesbar: ${text}`);
  }
  const [, r, g, b, a] = match;
  if (r === undefined || g === undefined || b === undefined) {
    throw new Error(`Farbe nicht lesbar: ${text}`);
  }
  if (a !== undefined && Number(a) < 1) {
    throw new Error(`halbdurchsichtige Farbe, Kontrast nicht messbar: ${text}`);
  }
  return { r: Number(r), g: Number(g), b: Number(b) };
}

function luminance({ r, g, b }: Rgb): number {
  const channel = (value: number): number => {
    const part = value / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

// Die hellere Farbe steht im Zähler; welche davon Schrift ist, spielt keine Rolle.
export function contrast(first: string, second: string): number {
  const a = luminance(parseRgb(first));
  const b = luminance(parseRgb(second));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
