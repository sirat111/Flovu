// Der Bondrucker druckt nur Codepage 1252. Freitexte (Kundenname, Notiz, Speisekarte) koennen alles enthalten, was
// Unicode kennt; was 1252 nicht hat, wird vor dem Messen der Zeile umgeschrieben (E6):
// - Lateinische Buchstaben ausserhalb 1252 werden zum Grundbuchstaben (ş → s, ł → l), was 1252 selbst hat, bleibt.
// - Fremde Schriften lassen sich nicht umschreiben: ein „?“ je Schriftzeichen (Graphem).
// - Emojis, unsichtbare Formatzeichen und Steuerzeichen fallen weg; ein Steuerbyte im Text waere ein Druckerbefehl.
// - Jede Art Leerzeichen wird ein normales Leerzeichen, der Drucker kennt kein geschuetztes.
// Jedes Graphem ergibt hoechstens ein Zeichen. Der Text wird dadurch nie laenger, und ein zweiter Durchlauf aendert
// nichts mehr; das Layout kann also auf dem umgeschriebenen Text messen und auffuellen.

// Die belegten Stellen 0x80-0x9F von 1252; 0x20-0x7E und 0xA1-0xFF sind dieselben Zeichen wie in Unicode.
const HIGH_CP1252: ReadonlyMap<string, number> = new Map([
  ['€', 0x80],
  ['‚', 0x82],
  ['ƒ', 0x83],
  ['„', 0x84],
  ['…', 0x85],
  ['†', 0x86],
  ['‡', 0x87],
  ['ˆ', 0x88],
  ['‰', 0x89],
  ['Š', 0x8a],
  ['‹', 0x8b],
  ['Œ', 0x8c],
  ['Ž', 0x8e],
  ['‘', 0x91],
  ['’', 0x92],
  ['“', 0x93],
  ['”', 0x94],
  ['•', 0x95],
  ['–', 0x96],
  ['—', 0x97],
  ['˜', 0x98],
  ['™', 0x99],
  ['š', 0x9a],
  ['›', 0x9b],
  ['œ', 0x9c],
  ['ž', 0x9e],
  ['Ÿ', 0x9f],
]);

const SOFT_HYPHEN = 0xad;
const QUESTION_MARK = '?';

// Lateinische Buchstaben ohne kanonische Zerlegung, die trotzdem einen offensichtlichen Grundbuchstaben haben.
const LATIN_BASE: ReadonlyMap<string, string> = new Map([
  ['ı', 'i'],
  ['ł', 'l'],
  ['Ł', 'L'],
  ['đ', 'd'],
  ['Đ', 'D'],
  ['ħ', 'h'],
  ['Ħ', 'H'],
  ['ŧ', 't'],
  ['Ŧ', 'T'],
  ['ȷ', 'j'],
]);

const SPACE = /^[\p{Zs}\p{Zl}\p{Zp}]$/u;
// Steuer- und Formatzeichen, kombinierende Zeichen (Akzente, Variantenwahl) und Hauttoene tragen fuer sich nichts
// Druckbares bei.
const INVISIBLE = /^[\p{Cc}\p{Cf}\p{M}\p{Emoji_Modifier}]$/u;
const EMOJI = /^[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}]$/u;
const LATIN_LETTER = /^(?=\p{Script=Latin})\p{L}$/u;
// Einzelne Surrogate sind kein Zeichen; ohne u-Flag, damit der Ausdruck einzelne UTF-16-Einheiten sieht.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const PLAIN_ASCII = /^[ -~]*$/;

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });

function cp1252Byte(character: string): number | undefined {
  const code = character.codePointAt(0);
  if (code === undefined || character.length !== 1) return undefined;
  if (code >= 0x20 && code <= 0x7e) return code;
  if (code >= 0xa1 && code <= 0xff && code !== SOFT_HYPHEN) return code;
  return HIGH_CP1252.get(character);
}

function isPrintable(character: string): boolean {
  return cp1252Byte(character) !== undefined;
}

// Grundbuchstabe eines lateinischen Buchstabens ausserhalb 1252, falls er einen druckbaren hat.
function latinBase(character: string): string | undefined {
  if (!LATIN_LETTER.test(character)) return undefined;
  const mapped = LATIN_BASE.get(character);
  if (mapped !== undefined) return mapped;
  const [base] = character.normalize('NFD');
  return base !== undefined && base !== character && isPrintable(base) ? base : undefined;
}

function printableGrapheme(grapheme: string): string {
  const characters = [...grapheme];
  if (characters.some((character) => EMOJI.test(character) && !isPrintable(character))) return '';
  let result = '';
  for (const character of characters) {
    if (isPrintable(character)) result += character;
    else if (SPACE.test(character)) result += ' ';
    else if (INVISIBLE.test(character)) continue;
    else result += latinBase(character) ?? QUESTION_MARK;
    // Ein Graphem ist ein Schriftzeichen; was danach noch kommt, haengt nur an ihm.
    if (result !== '') return result;
  }
  return result;
}

export function toPrintableText(text: string): string {
  if (PLAIN_ASCII.test(text)) return text;
  const composed = text.replace(LONE_SURROGATE, '').normalize('NFC');
  let result = '';
  for (const { segment } of graphemes.segment(composed)) result += printableGrapheme(segment);
  return result;
}

// Bytes in Codepage 1252 fuer genau den Text, den `toPrintableText` liefert.
export function toCp1252(text: string): Uint8Array {
  const printable = toPrintableText(text);
  const bytes = new Uint8Array(printable.length);
  let index = 0;
  for (const character of printable) {
    const byte = cp1252Byte(character);
    if (byte === undefined)
      throw new Error('toCp1252: unprintable character after transliteration');
    bytes[index] = byte;
    index += 1;
  }
  return bytes;
}
