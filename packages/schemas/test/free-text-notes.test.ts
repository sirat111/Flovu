import { describe, expect, it } from 'vitest';
import {
  AdvanceOrderInputSchema,
  AmendOrderInputSchema,
  CancelOrderInputSchema,
  ChangeOrderNoteInputSchema,
  CreateOrderInputSchema,
} from '@fluvo/schemas';

// Alle Freitext-Notizen folgen einer Regel: Rand-Leerraum wird abgeschnitten, nur Leerraum ist keine
// Angabe, Steuer- und unsichtbare Zeichen sind gesperrt wie an der Adresse. Erlaubt bleiben
// Zeilenumbrueche (\n, \r\n) und die Bausteine zusammengesetzter Emoji (U+FE0F, U+200D mitten im Emoji).
// Alle Notizfelder sind mehrzeilige Textfelder. Erfundene Testdaten.

const USER = 'user:0a11ce00-0000-4000-8000-000000000071';
const ORDER_ID = '77777777-7777-4777-8777-777777777777';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const LINE = { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 } as const;

interface NoteField {
  readonly parse: (note: string) => Parsed;
  readonly path: readonly (string | number)[];
  readonly read: (data: unknown) => unknown;
}

interface Parsed {
  readonly success: boolean;
  readonly data?: unknown;
  readonly error?: { readonly issues: readonly { code: string; path: PropertyKey[] }[] };
}

function at(data: unknown, path: readonly (string | number)[]): unknown {
  let current: unknown = data;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
}

const ORDER = {
  order_type: 'pickup',
  channel: 'manual',
  actor: USER,
  idempotency_key: 'notes-0001',
} as const;

// Die Positionsnotiz steht an der zweiten Position, damit der Pfad die Nummer traegt.
const FIELDS: Readonly<Record<string, NoteField>> = {
  'note of a new order': {
    parse: (note) => CreateOrderInputSchema.safeParse({ ...ORDER, items: [LINE], note }),
    path: ['note'],
    read: (data) => at(data, ['note']),
  },
  'changed note of an order': {
    parse: (note) =>
      ChangeOrderNoteInputSchema.safeParse({
        order_id: ORDER_ID,
        role: 'annahme',
        actor: USER,
        idempotency_key: 'note-0001',
        note,
      }),
    path: ['note'],
    read: (data) => at(data, ['note']),
  },
  'position note of a new order': {
    parse: (note) =>
      CreateOrderInputSchema.safeParse({ ...ORDER, items: [LINE, { ...LINE, note }] }),
    path: ['items', 1, 'note'],
    read: (data) => at(data, ['items', 1, 'note']),
  },
  'note of a cancellation': {
    parse: (note) =>
      CancelOrderInputSchema.safeParse({
        order_id: ORDER_ID,
        role: 'owner',
        actor: USER,
        reason: 'sonstiges',
        note,
      }),
    path: ['note'],
    read: (data) => at(data, ['note']),
  },
  'note of an unpaid end': {
    parse: (note) =>
      AdvanceOrderInputSchema.safeParse({
        order_id: ORDER_ID,
        role: 'annahme',
        actor: USER,
        to: 'ended_unpaid',
        reason: 'sonstiges',
        note,
      }),
    path: ['note'],
    read: (data) => at(data, ['note']),
  },
};

const REJECTED = [
  ['U+0000 null byte', '\u0000'],
  ['U+0007 bell', '\u0007'],
  ['U+200B zero width space', '\u200B'],
  ['U+202E bidi override', '\u202E'],
] as const;

describe.each(Object.entries(FIELDS))('%s', (_name, field) => {
  function issuesOf(note: string): { code: string; path: PropertyKey[] }[] {
    const result = field.parse(note);
    return (result.error?.issues ?? []).map((issue) => ({ code: issue.code, path: issue.path }));
  }

  it.each(REJECTED)('rejects %s alone, inside and at the edge', (_label, char) => {
    for (const note of [char, `a${char}b`, `${char}ab`, `ab${char}`]) {
      expect(field.parse(note).success, JSON.stringify(note)).toBe(false);
      expect(issuesOf(note), JSON.stringify(note)).toContainEqual({
        code: 'invalid_format',
        path: [...field.path],
      });
    }
  });

  it('rejects a joiner at the start, also a note of joiners only', () => {
    for (const note of ['\u200D', '\u200D\u200D', '\u200Dab', '\u200D\u{1F468}\u200D\u{1F373}']) {
      expect(issuesOf(note), JSON.stringify(note)).toContainEqual({
        code: 'invalid_format',
        path: [...field.path],
      });
    }
  });

  it('rejects a tab and a lone carriage return inside', () => {
    for (const note of ['Hof\tlinks', 'Hof\rlinks']) {
      expect(field.parse(note).success, JSON.stringify(note)).toBe(false);
    }
  });

  it('rejects blanks only', () => {
    for (const note of ['', '   ', ' \n ']) {
      expect(field.parse(note).success, JSON.stringify(note)).toBe(false);
    }
  });

  it('trims the edges', () => {
    const result = field.parse('  ohne Zwiebeln (erfunden)\n');
    expect(result.success).toBe(true);
    expect(field.read(result.data)).toBe('ohne Zwiebeln (erfunden)');
  });

  it('keeps line breaks, umlauts and emoji, composed ones included', () => {
    for (const note of [
      'Hof links\nzweite Tür',
      'Hof links\r\nzweite Tür',
      'Größe „Außentreppe“',
      'Danke \u2764\uFE0F',
      'Gruß an die Küche \u{1F468}\u200D\u{1F373}',
      '\u{1F355} extra scharf',
    ]) {
      const result = field.parse(note);
      expect(result.success, JSON.stringify(note)).toBe(true);
      expect(field.read(result.data)).toBe(note);
    }
  });
});

// Aendern nimmt dieselbe Positionsform wie Anlegen.
describe('position note of an amendment', () => {
  const AMEND = { order_id: ORDER_ID, role: 'annahme', actor: USER, idempotency_key: 'amend-0001' };

  it.each([
    ...REJECTED.map(([label, char]) => [label, `a${char}b`] as const),
    ['U+200D at the start', '\u200Dab'],
  ] as const)('rejects %s', (_label, note) => {
    expect(
      AmendOrderInputSchema.safeParse({ ...AMEND, items: [LINE, { ...LINE, note }] }).success,
      JSON.stringify(note),
    ).toBe(false);
  });

  it('keeps a composed emoji', () => {
    const note = 'Danke \u2764\uFE0F';
    expect(
      AmendOrderInputSchema.safeParse({ ...AMEND, items: [LINE, { ...LINE, note }] }).success,
    ).toBe(true);
  });
});
