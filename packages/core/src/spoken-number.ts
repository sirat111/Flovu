// Zahlwoerter, wie Gaeste sie sagen und die Spracherkennung sie schreibt.

const SMALL: Readonly<Record<string, number>> = {
  null: 0,
  ein: 1,
  eins: 1,
  eine: 1,
  einen: 1,
  einem: 1,
  einer: 1,
  zwei: 2,
  zwo: 2,
  drei: 3,
  vier: 4,
  fünf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
  zehn: 10,
  elf: 11,
  zwölf: 12,
  dreizehn: 13,
  vierzehn: 14,
  fünfzehn: 15,
  sechzehn: 16,
  siebzehn: 17,
  achtzehn: 18,
  neunzehn: 19,
};
const TENS: Readonly<Record<string, number>> = {
  zwanzig: 20,
  dreissig: 30,
  vierzig: 40,
  fünfzig: 50,
  sechzig: 60,
  siebzig: 70,
  achtzig: 80,
  neunzig: 90,
};

// Nur eigene Eintraege: `toString` ist kein Zahlwort.
export const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

// Ein Zahlwort von 0 bis 999 („zweiunddreissig“, „dreihundertdreissig“).
export function wordNumber(word: string): number | undefined {
  const hundred = word.indexOf('hundert');
  if (hundred >= 0) {
    const head = word.slice(0, hundred);
    const tail = word.slice(hundred + 'hundert'.length);
    const hundreds = head === '' ? 1 : own(SMALL, head);
    const rest = tail === '' ? 0 : belowHundred(tail);
    if (hundreds === undefined || hundreds < 1 || hundreds > 9 || rest === undefined) {
      return undefined;
    }
    return hundreds * 100 + rest;
  }
  return belowHundred(word);
}

function belowHundred(word: string): number | undefined {
  const direct = own(SMALL, word) ?? own(TENS, word);
  if (direct !== undefined) return direct;
  const and = word.indexOf('und');
  if (and <= 0) return undefined;
  const ones = own(SMALL, word.slice(0, and));
  const tens = own(TENS, word.slice(and + 'und'.length));
  return ones === undefined || ones < 1 || ones > 9 || tens === undefined ? undefined : tens + ones;
}
