import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  CreateOrderInputSchema,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_NOTE_LENGTH,
} from '@fluvo/schemas';

// Kundenangaben beim Anlegen (Name, Rufnummer, Notiz): Rand-Leerraum wird abgeschnitten, nur Leerraum
// ist keine Angabe und wird abgelehnt — wie bei der Positionsnotiz. Die Grenzen sind über das Paket
// erreichbar, damit Oberflächen dieselben Zahlen nutzen. Die Rufnummer wird nicht normalisiert (Q70).
// Erfundene Testdaten.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';

const valid = {
  order_type: 'pickup',
  channel: 'manual',
  actor: 'user:0a11ce00-0000-4000-8000-000000000001',
  idempotency_key: 'tablet-abholung-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
} as const;

const body = {
  order_type: 'takeaway',
  idempotency_key: 'tablet-mitnehmen-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
} as const;

describe('CreateOrderInputSchema — Kundenangaben', () => {
  it('exportiert die Grenzen 100, 50 und 500', () => {
    expect(MAX_CONTACT_NAME_LENGTH).toBe(100);
    expect(MAX_CONTACT_PHONE_LENGTH).toBe(50);
    expect(MAX_NOTE_LENGTH).toBe(500);
  });

  it('schneidet Rand-Leerraum ab', () => {
    const parsed = CreateOrderInputSchema.parse({
      ...valid,
      contact_name: '  Testkunde (erfunden)  ',
      contact_phone: ' +49 30 23125 111\t',
      note: '\nKlingel defekt (erfunden)\n',
    });
    expect(parsed.contact_name).toBe('Testkunde (erfunden)');
    expect(parsed.contact_phone).toBe('+49 30 23125 111');
    expect(parsed.note).toBe('Klingel defekt (erfunden)');
  });

  for (const field of ['contact_name', 'contact_phone', 'note'] as const) {
    it(`lehnt ${field} aus reinem Leerraum ab`, () => {
      expect(CreateOrderInputSchema.safeParse({ ...valid, [field]: '   ' }).success).toBe(false);
      expect(CreateOrderBodySchema.safeParse({ ...body, [field]: ' \n ' }).success).toBe(false);
    });
  }

  it('misst die Grenze nach dem Abschneiden', () => {
    const padded = ` ${'a'.repeat(100)} `;
    expect(CreateOrderInputSchema.safeParse({ ...valid, contact_name: padded }).success).toBe(true);
  });

  it('normalisiert die Rufnummer nicht', () => {
    const parsed = CreateOrderBodySchema.parse({ ...body, contact_phone: '030 23125-112' });
    expect(parsed.contact_phone).toBe('030 23125-112');
  });
});

// Dieselbe Zeichenregel wie an der Lieferadresse: Steuer- und unsichtbare Zeichen verfälschen Anzeige und
// Bon, ohne sichtbar zu sein, und ein Nullbyte scheiterte erst in der Datenbank. Die Notiz behält als
// Einzige den Zeilenumbruch.
const UNSICHTBAR = [
  ['U+0000 Nullbyte', '\u0000'],
  ['U+0007 Klingelzeichen', '\u0007'],
  ['U+200B Nullbreite-Leerzeichen', '\u200B'],
  ['U+202E Bidi-Umkehr', '\u202E'],
] as const;

const KONTAKT_FELDER = ['contact_name', 'contact_phone', 'note'] as const;

describe('CreateOrderInputSchema — Zeichen in Kundenangaben', () => {
  describe.each(KONTAKT_FELDER)('%s', (field) => {
    it.each(UNSICHTBAR)('lehnt %s allein, mittendrin und am Rand ab', (_label, char) => {
      for (const value of [char, `a${char}b`, `${char}ab`, `ab${char}`]) {
        const result = CreateOrderInputSchema.safeParse({ ...valid, [field]: value });
        expect(result.success, JSON.stringify(value)).toBe(false);
        expect(
          result.error?.issues.map((issue) => ({ code: issue.code, path: issue.path })),
          JSON.stringify(value),
        ).toContainEqual({ code: 'invalid_format', path: [field] });
      }
    });

    it('lehnt ein Nullbyte auch im Route-Body ab', () => {
      expect(CreateOrderBodySchema.safeParse({ ...body, [field]: 'a\u0000b' }).success).toBe(false);
    });
  });

  it.each(['contact_name', 'contact_phone'] as const)(
    'lehnt einen Zeilenumbruch in %s ab, wie an der Adresse',
    (field) => {
      expect(CreateOrderInputSchema.safeParse({ ...valid, [field]: 'a\nb' }).success).toBe(false);
      expect(CreateOrderInputSchema.safeParse({ ...valid, [field]: 'a\r\nb' }).success).toBe(false);
    },
  );

  // Ein Tab lässt sich im Feld nicht tippen (die Taste wechselt das Feld), er kommt nur über Einfügen.
  it('lehnt einen Tab mitten in der Notiz ab', () => {
    expect(CreateOrderInputSchema.safeParse({ ...valid, note: 'Hof\tlinks' }).success).toBe(false);
  });

  it('lehnt einen einzelnen Wagenrücklauf mitten in der Notiz ab', () => {
    expect(CreateOrderInputSchema.safeParse({ ...valid, note: 'Hof\rlinks' }).success).toBe(false);
  });

  // Zusammengesetzte Emoji brauchen Variantenselektor und Verbinder; in der Notiz sind sie gewollt, in
  // Name und Rufnummer bleiben die beiden Zeichen wie an der Adresse verboten.
  it.each([
    ['U+200D Verbinder', '\u200D'],
    ['U+FE0F Variantenselektor', '\uFE0F'],
  ] as const)('lehnt %s in Name und Rufnummer ab', (_label, char) => {
    for (const field of ['contact_name', 'contact_phone'] as const) {
      const result = CreateOrderInputSchema.safeParse({ ...valid, [field]: `Test${char}kunde` });
      expect(result.success, field).toBe(false);
      expect(
        result.error?.issues.map((issue) => ({ code: issue.code, path: issue.path })),
        field,
      ).toContainEqual({ code: 'invalid_format', path: [field] });
    }
  });

  it('behält Zeilenumbrüche, Umlaute und Emoji in der Notiz', () => {
    for (const note of [
      'Hof links\nzweite Tür (erfunden)',
      'Hof links\r\nzweite Tür (erfunden)',
      'Bitte nicht klingeln, Baby schläft 🍕 (erfunden)',
      'Größe beachten: „Außentreppe“ (erfunden)',
      'Danke \u2764\uFE0F (erfunden)',
      'Grüße an die Küche \u{1F468}\u200D\u{1F373} (erfunden)',
    ]) {
      expect(CreateOrderInputSchema.parse({ ...valid, note }).note).toBe(note);
    }
  });

  it('behält gewöhnliche Namen und Rufnummern', () => {
    const parsed = CreateOrderInputSchema.parse({
      ...valid,
      contact_name: 'Jördis Müller-Testfall (erfunden)',
      contact_phone: '+49 30 23125 131',
    });
    expect(parsed.contact_name).toBe('Jördis Müller-Testfall (erfunden)');
    expect(parsed.contact_phone).toBe('+49 30 23125 131');
    expect(
      CreateOrderInputSchema.parse({ ...valid, contact_phone: '(030) 23125-132' }).contact_phone,
    ).toBe('(030) 23125-132');
  });
});
