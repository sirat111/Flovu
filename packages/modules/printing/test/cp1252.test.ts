import { describe, expect, it } from 'vitest';
import { toCp1252, toPrintableText } from '../src/cp1252.js';
import { decodeCp1252 } from './starprnt-stream.js';

// Der Drucker kennt nur Codepage 1252 (ESC GS t 32, Star TSP143IV). Zeichen ausserhalb werden nach E6 umgeschrieben
// (ş → s, ł → l, İ → I), was sich nicht umschreiben laesst wird „?“, Emojis und unsichtbare Zeichen fallen weg.
// Freitexte (Kundenname, Notiz) duerfen dabei nie ein Steuerbyte zum Drucker bringen: ein ESC im Namen waere sonst
// ein Druckerbefehl.
// `toPrintableText` schreibt um, bevor das Layout misst, umbricht und auffuellt; `toCp1252` liefert genau die Bytes
// dieses Textes. Deshalb darf die Umschreibung einen Text nie verlaengern und muss beim zweiten Mal nichts mehr
// aendern.

function hex(bytes: Uint8Array): string[] {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0'));
}

// Text nach der Umschreibung; prueft nebenbei, dass die Bytes genau diesen Text darstellen.
function printed(text: string): string {
  const printable = toPrintableText(text);
  expect(decodeCp1252(toCp1252(text))).toBe(printable);
  return printable;
}

// Alle Bytes, die als druckbares Zeichen zum Drucker duerfen: ASCII ohne Steuerzeichen und die belegten Stellen von
// 1252 oberhalb 0x7F. 0x81, 0x8D, 0x8F, 0x90, 0x9D sind in 1252 leer; 0xA0 (geschuetztes Leerzeichen) und 0xAD
// (weiches Trennzeichen) kennt der Drucker nicht als eigenes Zeichen.
const PRINTABLE = new Set<number>([
  ...Array.from({ length: 0x7f - 0x20 }, (_, index) => 0x20 + index),
  0x80,
  ...[0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8c, 0x8e],
  ...[0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0x9b, 0x9c, 0x9e, 0x9f],
  ...Array.from({ length: 0x100 - 0xa1 }, (_, index) => 0xa1 + index).filter(
    (byte) => byte !== 0xad,
  ),
]);

const PRINTABLE_TEXT = new Set([...PRINTABLE].map((byte) => decodeCp1252(Uint8Array.of(byte))));

function* codePoints(from: number, to: number): Generator<string> {
  for (let code = from; code <= to; code += 1) {
    // Einzelne Surrogate sind keine Zeichen; sie behandelt ein eigener Test.
    if (code >= 0xd800 && code <= 0xdfff) continue;
    yield String.fromCodePoint(code);
  }
}

function codeOf(character: string): string {
  return `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

// Mischung aus allem, was die Umschreibung beruehrt: umzuschreibende Buchstaben, getrennte Akzente, fremde Schriften,
// Emojis, unsichtbare Zeichen, Steuerzeichen, Leerzeichenarten und ein einzelnes Surrogat.
const MIXED_SAMPLES = [
  'Şükrü Yılmaz, Teststraße 12',
  'e\u0301a\u0308\u0301o\u0302',
  'Иван 한국 東京 👨\u200d👩\u200d👧 🇩🇪 ❤\ufe0f',
  'Notiz:\u200b bitte\u00a0klingeln\u001b',
  'Pizza 🍕 Борщ\u0007, groß – 12,50\u202f€',
  'a\ud83cb\u{20000}\u0080\u009b\u00ad',
];

describe('toCp1252: characters the printer knows', () => {
  it('encodes German umlauts, sharp s and the euro sign as their code page 1252 bytes', () => {
    expect(hex(toCp1252('Größe 12,50 €'))).toEqual([
      '47',
      '72',
      'f6',
      'df',
      '65',
      '20',
      '31',
      '32',
      '2c',
      '35',
      '30',
      '20',
      '80',
    ]);
    expect(hex(toCp1252('ÄÖÜäöü'))).toEqual(['c4', 'd6', 'dc', 'e4', 'f6', 'fc']);
  });

  it('keeps accented Latin-1 letters as they are instead of stripping the accent', () => {
    expect(printed('Café Crème, Łódź, Señor')).toBe('Café Crème, Lódz, Señor');
    expect(hex(toCp1252('é'))).toEqual(['e9']);
  });

  it('composes a letter written with a separate accent into the single 1252 letter', () => {
    expect(hex(toCp1252('Cafe\u0301'))).toEqual(['43', '61', '66', 'e9']);
    expect(hex(toCp1252('Mu\u0308ller'))).toEqual(['4d', 'fc', '6c', '6c', '65', '72']);
    expect(toPrintableText('Cafe\u0301')).toBe('Café');
  });

  it('keeps the typographic characters of code page 1252 as their own bytes', () => {
    const typographic = '– — „ “ ” ‚ ‘ ’ … • ·';
    expect(hex(toCp1252(typographic)).filter((_, index) => index % 2 === 0)).toEqual([
      '96',
      '97',
      '84',
      '93',
      '94',
      '82',
      '91',
      '92',
      '85',
      '95',
      'b7',
    ]);
    expect(toPrintableText(typographic)).toBe(typographic);
  });

  it('keeps the letters with caron that code page 1252 has (š, ž, Š, Ž) and the ligatures œ, Œ', () => {
    expect(hex(toCp1252('šžŠŽœŒŸ'))).toEqual(['9a', '9e', '8a', '8e', '9c', '8c', '9f']);
    expect(toPrintableText('šžŠŽœŒŸ')).toBe('šžŠŽœŒŸ');
  });

  it('keeps © ® ™ although they count as emoji, because code page 1252 prints them', () => {
    expect(hex(toCp1252('© ® ™'))).toEqual(['a9', '20', 'ae', '20', '99']);
    expect(toPrintableText('© ® ™')).toBe('© ® ™');
  });

  it('keeps digits, # and * although Unicode marks them as possible emoji', () => {
    expect(printed('Tisch #1*2')).toBe('Tisch #1*2');
  });

  it('prints every Unicode space as a plain space, because the printer has no protected space', () => {
    expect(hex(toCp1252('12,50\u00a0€'))).toEqual(['31', '32', '2c', '35', '30', '20', '80']);
    expect(printed('a\u202fb\u2009c\u3000d')).toBe('a b c d');
  });

  it('leaves plain German text unchanged', () => {
    const text = '2x Pizza Salami, groß – Notiz: Bitte nicht klingeln, Baby schläft';
    expect(toPrintableText(text)).toBe(text);
  });
});

describe('toCp1252: transliteration of Latin letters outside code page 1252 (E6)', () => {
  it.each([
    ['ş', 's'],
    ['Ş', 'S'],
    ['ğ', 'g'],
    ['Ğ', 'G'],
    ['İ', 'I'],
    ['ı', 'i'],
    ['ł', 'l'],
    ['Ł', 'L'],
    ['ś', 's'],
    ['Ś', 'S'],
    ['ż', 'z'],
    ['ź', 'z'],
    ['ć', 'c'],
    ['ń', 'n'],
    ['ę', 'e'],
    ['ą', 'a'],
    ['č', 'c'],
    ['Č', 'C'],
    ['ř', 'r'],
    ['ő', 'o'],
    ['ű', 'u'],
    ['ș', 's'],
    ['ț', 't'],
    ['ā', 'a'],
    ['ů', 'u'],
  ])('writes %s as %s', (from, to) => {
    expect(printed(from)).toBe(to);
  });

  it('transliterates a whole name and keeps the letters 1252 already has', () => {
    expect(printed('Şükrü Yılmaz')).toBe('Sükrü Yilmaz');
    expect(printed('Wałęsa, Gdańsk')).toBe('Walesa, Gdansk');
    expect(printed('İstanbul Caddesi 3')).toBe('Istanbul Caddesi 3');
  });
});

describe('toCp1252: scripts that cannot be transliterated', () => {
  it('prints one question mark per character of Cyrillic, Greek, Arabic, Hebrew and CJK text', () => {
    expect(printed('Иван')).toBe('????');
    expect(printed('й')).toBe('?');
    expect(printed('Ωμέγα')).toBe('?????');
    expect(printed('علي')).toBe('???');
    expect(printed('שלום')).toBe('????');
    expect(printed('東京')).toBe('??');
  });

  it('prints one question mark for a Hangul syllable, although it decomposes into several letters', () => {
    expect(printed('한국')).toBe('??');
  });

  it('prints one question mark for a character outside the Basic Multilingual Plane', () => {
    expect(printed('\u{20000}x')).toBe('?x');
  });
});

describe('toCp1252: emojis and invisible characters', () => {
  it('drops emojis completely, including skin tones, joined sequences, variation selectors and flags', () => {
    expect(printed('Pizza 🍕 bitte')).toBe('Pizza  bitte');
    expect(printed('👍🏽')).toBe('');
    expect(printed('👨\u200d👩\u200d👧')).toBe('');
    expect(printed('❤\ufe0f')).toBe('');
    expect(printed('🇩🇪')).toBe('');
    expect(printed('Danke😀!')).toBe('Danke!');
  });

  it('drops invisible format characters such as zero-width space, joiners, direction marks and soft hyphen', () => {
    expect(printed('Max\u200bMuster\u00admann\u200d\u200c\u200e\u200f\u2060\ufeff\u202e')).toBe(
      'MaxMustermann',
    );
  });

  it('drops a lone surrogate instead of sending something the printer cannot show', () => {
    expect(printed('a\ud83cb')).toBe('ab');
    expect(printed('a\udf55b')).toBe('ab');
  });
});

describe('toCp1252: no control byte reaches the printer', () => {
  it('drops C0 controls, DEL and C1 controls from free text', () => {
    expect(printed('Max\u001b@\u0000Muster\tmann\r\n\u007f')).toBe('Max@Mustermann');
  });

  it('does not turn the C1 control U+0080 into the euro byte 0x80 or U+009B into 0x9B', () => {
    expect(hex(toCp1252('\u0080\u0085\u009b'))).toEqual([]);
    expect(toPrintableText('\u0080\u0085\u009b')).toBe('');
  });

  it('turns every single character into at most one printable byte, matching the printable text', () => {
    const ranges: readonly (readonly [number, number])[] = [
      [0x0000, 0xffff],
      [0x10000, 0x1ffff],
      [0x20000, 0x200ff],
      [0xe0000, 0xe007f],
    ];
    const offenders: string[] = [];
    for (const [from, to] of ranges) {
      for (const character of codePoints(from, to)) {
        const bytes = toCp1252(character);
        const printable = toPrintableText(character);
        if (
          bytes.length > 1 ||
          [...bytes].some((byte) => !PRINTABLE.has(byte)) ||
          printable !== decodeCp1252(bytes)
        ) {
          offenders.push(`${codeOf(character)} -> ${hex(bytes).join(' ')} / ${printable}`);
        }
      }
    }
    expect(offenders.slice(0, 20)).toEqual([]);
  });
});

describe('toPrintableText: safe to measure before the layout pads the line', () => {
  it.each(MIXED_SAMPLES)('never makes %j longer than it was', (sample) => {
    const printable = toPrintableText(sample);
    expect(printable.length).toBeLessThanOrEqual([...sample].length);
    expect(toCp1252(sample).length).toBe(printable.length);
  });

  it.each(MIXED_SAMPLES)('returns only characters the printer can print for %j', (sample) => {
    const outside = [...toPrintableText(sample)].filter(
      (character) => !PRINTABLE_TEXT.has(character),
    );
    expect(outside.map(codeOf)).toEqual([]);
  });

  it.each(MIXED_SAMPLES)('changes nothing more when applied a second time to %j', (sample) => {
    const once = toPrintableText(sample);
    expect(toPrintableText(once)).toBe(once);
  });
});
