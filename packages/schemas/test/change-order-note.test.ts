import { describe, expect, it } from 'vitest';
import {
  ChangeOrderNoteBodySchema,
  ChangeOrderNoteErrorSchema,
  ChangeOrderNoteInputSchema,
  ChangeOrderNoteResultSchema,
  MAX_NOTE_LENGTH,
  OrderEventTypeSchema,
  OrderHistoryEntrySchema,
  OrderHistoryEventTypeSchema,
} from '@fluvo/schemas';

// Eingabe des Kern-Befehls `changeOrderNote`, sein Ergebnis, der Route-Body und die Ereignisart. Die Notiz
// ist Klasse a (ADR 0016): sie steht in Eingabe und Body, nie im Ergebnis und nie im Verlauf. Erfundene
// Testdaten.

const ORDER_ID = '44444444-4444-4444-8444-444444444444';
const ACTOR = 'user:22222222-2222-4222-8222-222222222222';
const NOTE = 'Bitte zweimal klingeln (erfunden)';

const BODY = { idempotency_key: 'note-1', note: NOTE } as const;
const INPUT = { ...BODY, order_id: ORDER_ID, role: 'annahme', actor: ACTOR } as const;

describe('ChangeOrderNoteInputSchema', () => {
  it('accepts a note and null for no note', () => {
    expect(ChangeOrderNoteInputSchema.safeParse(INPUT).success).toBe(true);
    expect(ChangeOrderNoteInputSchema.safeParse({ ...INPUT, note: null }).success).toBe(true);
  });

  it('trims the note and keeps line breaks inside it', () => {
    expect(ChangeOrderNoteInputSchema.parse({ ...INPUT, note: `  ${NOTE} ` }).note).toBe(NOTE);
    expect(ChangeOrderNoteInputSchema.parse({ ...INPUT, note: 'Hof\nlinks' }).note).toBe(
      'Hof\nlinks',
    );
  });

  it('keeps the limit of the note on an order', () => {
    expect(
      ChangeOrderNoteInputSchema.safeParse({ ...INPUT, note: 'Q'.repeat(MAX_NOTE_LENGTH) }).success,
    ).toBe(true);
    expect(
      ChangeOrderNoteInputSchema.safeParse({ ...INPUT, note: 'Q'.repeat(MAX_NOTE_LENGTH + 1) })
        .success,
    ).toBe(false);
  });

  it.each([
    ['an empty text', ''],
    ['blanks only', '   '],
    ['a null byte, which the database could not store', 'Hof\u0000'],
    ['a number', 7],
  ])('rejects %s', (_label, note) => {
    expect(ChangeOrderNoteInputSchema.safeParse({ ...INPUT, note }).success).toBe(false);
  });

  it.each(['order_id', 'role', 'actor', 'idempotency_key', 'note'] as const)(
    'requires %s',
    (field) => {
      const { [field]: _removed, ...rest } = INPUT;
      expect(ChangeOrderNoteInputSchema.safeParse(rest).success).toBe(false);
    },
  );

  it.each([
    ['tenant_id', ORDER_ID],
    ['total_cents', 1],
    ['surprise', 1],
  ])('rejects the additional field %s', (field, value) => {
    expect(ChangeOrderNoteInputSchema.safeParse({ ...INPUT, [field]: value }).success).toBe(false);
  });
});

describe('ChangeOrderNoteResultSchema', () => {
  it('knows success with or without a change, and exactly five errors', () => {
    for (const changed of [true, false]) {
      expect(ChangeOrderNoteResultSchema.safeParse({ ok: true, changed }).success).toBe(true);
    }
    expect([...ChangeOrderNoteErrorSchema.options].sort()).toEqual(
      [
        'idempotency_key_reused',
        'invalid_input',
        'not_amendable',
        'not_found',
        'replay_mismatch',
      ].sort(),
    );
  });

  it('carries no note back and no other error', () => {
    for (const result of [
      { ok: true, changed: true, note: NOTE },
      { ok: true },
      { ok: false, error: 'not_amendable', note: NOTE },
      { ok: false, error: 'forbidden' },
    ]) {
      expect(ChangeOrderNoteResultSchema.safeParse(result).success, JSON.stringify(result)).toBe(
        false,
      );
    }
  });
});

describe('ChangeOrderNoteBodySchema (POST /orders/:id/note)', () => {
  it('accepts the key and the note', () => {
    expect(ChangeOrderNoteBodySchema.safeParse(BODY).success).toBe(true);
    expect(ChangeOrderNoteBodySchema.safeParse({ ...BODY, note: null }).success).toBe(true);
  });

  it.each([
    ['order_id', ORDER_ID],
    ['role', 'owner'],
    ['actor', ACTOR],
    ['tenant_id', ORDER_ID],
    ['surprise', 1],
  ])('rejects %s, the server or nobody sets it', (field, value) => {
    expect(ChangeOrderNoteBodySchema.safeParse({ ...BODY, [field]: value }).success).toBe(false);
  });
});

describe('order.note_changed', () => {
  const ENTRY = {
    type: 'order.note_changed',
    occurred_at: '2026-10-06T17:41:00.000Z',
    actor_kind: 'staff',
    reason_code: null,
  } as const;

  it('is an event type of the log and stands on the positive list of the history', () => {
    expect(OrderEventTypeSchema.safeParse(ENTRY.type).success).toBe(true);
    expect(OrderHistoryEventTypeSchema.safeParse(ENTRY.type).success).toBe(true);
  });

  it('its history entry has type, time and kind of actor, never the note', () => {
    expect(OrderHistoryEntrySchema.safeParse(ENTRY).success).toBe(true);
    for (const [field, value] of [
      ['note', NOTE],
      ['payload', {}],
      ['actor', ACTOR],
      ['revision', 2],
    ] as const) {
      expect(OrderHistoryEntrySchema.safeParse({ ...ENTRY, [field]: value }).success, field).toBe(
        false,
      );
    }
  });
});

// Die Zeichenregel der Eingabe prueft free-text-notes.test.ts; hier nur, dass der Route-Body sie teilt.
describe('ChangeOrderNoteBodySchema — characters', () => {
  it.each([
    ['U+0000 null byte', '\u0000'],
    ['U+0007 bell', '\u0007'],
    ['U+200B zero width space', '\u200B'],
    ['U+202E bidi override', '\u202E'],
  ] as const)('rejects %s alone, inside and at the edge', (_label, char) => {
    for (const note of [char, `a${char}b`, `${char}ab`, `ab${char}`]) {
      expect(
        ChangeOrderNoteBodySchema.safeParse({ ...BODY, note }).success,
        JSON.stringify(note),
      ).toBe(false);
    }
  });
});
