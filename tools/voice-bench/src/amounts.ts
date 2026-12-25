// Beträge in gesprochenem Text, in Cent. Erkannt wird, was mit Ziffern dasteht; Beträge in Worten („zehn Euro“) nicht, für
// sie bleibt der Bewerter des Anbieters.

const EURO = String.raw`\s*(?:€|euros?(?!\p{L})|eur(?!\p{L}))`;
const START = String.raw`(?<![\d.,:])`;
const pattern = (source: string): RegExp => new RegExp(source, 'giu');

// Der Reihe nach, je Fundstelle einmal: Was eine Schreibweise verbraucht hat, sieht die nächste nicht mehr.
const EUROS_AND_CENTS: readonly RegExp[] = [
  // „9 Euro und 45 Cent“, „9 Euro 45“; „10 Euro 20 Minuten“ ist keins.
  pattern(`${START}(\\d{1,4})${EURO}\\s*(?:und\\s+)?(\\d{1,2})\\s*cent`),
  pattern(
    `${START}(\\d{1,4})${EURO}\\s+(\\d{2})(?![\\d.,:]*\\d)(?!\\s*(?:min|uhr|stück|mal|mm|cm|prozent|%))`,
  ),
  // „9,45 €“, „9 Euro“
  pattern(`${START}(\\d{1,4})(?:[.,](\\d{2}))?${EURO}`),
  // „€ 9,45“
  pattern(String.raw`€\s*(\d{1,4})(?:[.,](\d{2}))?`),
  // „9,45“ ohne Währung, aber keine Uhrzeit und kein Maß
  pattern(
    `${START}(\\d{1,4}),(\\d{2})(?!\\d)(?!\\s*(?:uhr|l(?!\\p{L})|liter|cl|ml|kg|cm|%|prozent))`,
  ),
];
const CENTS_ONLY = pattern(`${START}(\\d{1,2})\\s*cent`);

export function amountsIn(text: string): number[] {
  const found: number[] = [];
  let rest = text;
  for (const spelling of EUROS_AND_CENTS) {
    rest = rest.replace(spelling, (_match, euros: string, cents: string | undefined) => {
      found.push(Number(euros) * 100 + Number(cents ?? 0));
      return ' | ';
    });
  }
  for (const [, cents = ''] of rest.matchAll(CENTS_ONLY)) found.push(Number(cents));
  return found;
}

// Alle Beträge einer Antwort des Servers: in seinen Sätzen und in den Feldern `…_cents`.
export function amountsOf(answer: unknown): number[] {
  if (typeof answer === 'string') return amountsIn(answer);
  if (typeof answer !== 'object' || answer === null) return [];
  return Object.entries(answer).flatMap(([key, value]: [string, unknown]) =>
    typeof value === 'number' ? (key.endsWith('_cents') ? [value] : []) : amountsOf(value),
  );
}
