import { describe, expect, expectTypeOf, it } from 'vitest';
// Lese-Datenform des Verlaufs einer Bestellung (Seite „Heute", Detailblatt). Ein Eintrag nennt nur die
// Art des Ereignisses, den Zeitpunkt und die ART des Akteurs (KI / Mitarbeiter / Geraet / System) — nie
// dessen ID, nie den Payload, nie Freitext. Beschaeftigtendaten bleiben so aus der Leseform heraus
// (Q10). Die Arten stehen auf einer Positivliste; Grund-Code nur bei Storno und „nicht bezahlt",
// Fassungsnummer nur bei der Aenderung, Kanal nur bei der Anlage.
import {
  HISTORY_EXCLUDED_EVENT_TYPES,
  OrderEventTypeSchema,
  OrderHistoryEntrySchema,
  OrderHistoryEventTypeSchema,
  OrderHistoryResponseSchema,
  type OrderHistoryEntry,
  type OrderHistoryEventType,
} from '@fluvo/schemas';

const AT = '2026-10-06T17:41:00.000Z';

const CREATED = {
  type: 'order.created',
  occurred_at: AT,
  actor_kind: 'voice',
  reason_code: null,
  channel: 'voice',
  manual_total: false,
} as const;
const ACKNOWLEDGED = {
  type: 'order.acknowledged',
  occurred_at: AT,
  actor_kind: 'staff',
  reason_code: null,
} as const;
const PRINTED_UNACKNOWLEDGED = {
  type: 'order.printed_unacknowledged',
  occurred_at: AT,
  actor_kind: 'system',
  reason_code: null,
} as const;
const AMENDED = {
  type: 'order.amended',
  occurred_at: AT,
  actor_kind: 'staff',
  reason_code: null,
  revision: 2,
  manual_total_cleared: false,
} as const;
const ADDRESS_COMPLETED = {
  type: 'order.delivery_address_completed',
  occurred_at: AT,
  actor_kind: 'staff',
  reason_code: null,
} as const;
const NOTE_CHANGED = {
  type: 'order.note_changed',
  occurred_at: AT,
  actor_kind: 'staff',
  reason_code: null,
} as const;
const DELIVERED = {
  type: 'order.delivered',
  occurred_at: AT,
  actor_kind: 'device',
  reason_code: null,
} as const;
const HANDED_OVER = {
  type: 'order.handed_over',
  occurred_at: AT,
  actor_kind: 'staff',
  reason_code: null,
} as const;
const ENDED_UNPAID = {
  type: 'order.ended_unpaid',
  occurred_at: AT,
  actor_kind: 'staff',
  reason_code: 'nicht_abgeholt',
} as const;
const CANCELLED = {
  type: 'order.cancelled',
  occurred_at: AT,
  actor_kind: 'system',
  reason_code: 'kunde_abgesagt',
} as const;

const ALL = [
  CREATED,
  PRINTED_UNACKNOWLEDGED,
  ACKNOWLEDGED,
  AMENDED,
  ADDRESS_COMPLETED,
  NOTE_CHANGED,
  DELIVERED,
  HANDED_OVER,
  ENDED_UNPAID,
  CANCELLED,
];

describe('OrderHistoryEntrySchema', () => {
  it.each(ALL.map((e) => [e.type, e] as const))('accepts a valid %s entry', (_type, entry) => {
    expect(OrderHistoryEntrySchema.safeParse(entry).success).toBe(true);
  });

  it('accepts a created entry without channel', () => {
    const { channel: _channel, ...withoutChannel } = CREATED;
    expect(OrderHistoryEntrySchema.safeParse(withoutChannel).success).toBe(true);
  });

  it('rejects order.reprint_decision, which is not on the positive list', () => {
    expect(
      OrderHistoryEntrySchema.safeParse({ ...ACKNOWLEDGED, type: 'order.reprint_decision' })
        .success,
    ).toBe(false);
  });

  it.each(['staff.signed_in', 'menu_item.created', 'order.unknown', ''])(
    'rejects the event type %j',
    (type) => {
      expect(OrderHistoryEntrySchema.safeParse({ ...ACKNOWLEDGED, type }).success).toBe(false);
    },
  );

  it.each([
    ['actor', 'user:22222222-2222-4222-8222-222222222222'],
    ['payload', { from: 'received', to: 'cancelled' }],
    ['end_reason_note', 'Kunde war sauer (erfunden)'],
    ['contact_phone', '+49 30 23125 074'],
    ['contact_name', 'Testkunde (erfunden)'],
    ['seq', 1],
  ])('rejects the additional field %s (strict)', (field, value) => {
    expect(OrderHistoryEntrySchema.safeParse({ ...CANCELLED, [field]: value }).success).toBe(false);
  });

  it('accepts exactly the four actor kinds', () => {
    for (const kind of ['voice', 'staff', 'device', 'system']) {
      expect(OrderHistoryEntrySchema.safeParse({ ...ACKNOWLEDGED, actor_kind: kind }).success).toBe(
        true,
      );
    }
    for (const kind of [
      'user',
      'owner',
      'annahme',
      'user:22222222-2222-4222-8222-222222222222',
      'device:33333333-3333-4333-8333-333333333333',
      '',
    ]) {
      expect(OrderHistoryEntrySchema.safeParse({ ...ACKNOWLEDGED, actor_kind: kind }).success).toBe(
        false,
      );
    }
  });

  it('cancelled carries a cancel reason code; free text instead of a code is rejected', () => {
    expect(OrderHistoryEntrySchema.safeParse(CANCELLED).success).toBe(true);
    expect(
      OrderHistoryEntrySchema.safeParse({ ...CANCELLED, reason_code: 'Kunde war sauer (erfunden)' })
        .success,
    ).toBe(false);
  });

  it('a reason code belongs to its kind of end: no unpaid reason on a cancel and vice versa', () => {
    expect(
      OrderHistoryEntrySchema.safeParse({ ...CANCELLED, reason_code: 'nicht_abgeholt' }).success,
    ).toBe(false);
    expect(
      OrderHistoryEntrySchema.safeParse({ ...ENDED_UNPAID, reason_code: 'kunde_abgesagt' }).success,
    ).toBe(false);
    // `sonstiges` steht in beiden Grundlisten.
    expect(
      OrderHistoryEntrySchema.safeParse({ ...CANCELLED, reason_code: 'sonstiges' }).success,
    ).toBe(true);
    expect(
      OrderHistoryEntrySchema.safeParse({ ...ENDED_UNPAID, reason_code: 'sonstiges' }).success,
    ).toBe(true);
  });

  it('a reason code is only allowed on cancelled and ended_unpaid', () => {
    for (const entry of [
      CREATED,
      PRINTED_UNACKNOWLEDGED,
      ACKNOWLEDGED,
      AMENDED,
      ADDRESS_COMPLETED,
      NOTE_CHANGED,
      DELIVERED,
      HANDED_OVER,
    ]) {
      expect(
        OrderHistoryEntrySchema.safeParse({ ...entry, reason_code: 'kunde_abgesagt' }).success,
      ).toBe(false);
    }
  });

  it('amended carries a positive integer revision and nothing about amounts', () => {
    expect(OrderHistoryEntrySchema.safeParse(AMENDED).success).toBe(true);
    for (const revision of [0, -1, 1.5, '2']) {
      expect(OrderHistoryEntrySchema.safeParse({ ...AMENDED, revision }).success).toBe(false);
    }
    const { revision: _revision, ...withoutRevision } = AMENDED;
    expect(OrderHistoryEntrySchema.safeParse(withoutRevision).success).toBe(false);
    for (const field of ['to_total_cents', 'from_total_cents', 'total_cents']) {
      expect(OrderHistoryEntrySchema.safeParse({ ...AMENDED, [field]: 2340 }).success).toBe(false);
    }
  });

  it('revision is only allowed on amended', () => {
    expect(OrderHistoryEntrySchema.safeParse({ ...CREATED, revision: 1 }).success).toBe(false);
    expect(OrderHistoryEntrySchema.safeParse({ ...CANCELLED, revision: 2 }).success).toBe(false);
  });

  it('channel is only allowed on created and only a known channel', () => {
    expect(OrderHistoryEntrySchema.safeParse({ ...CREATED, channel: 'manual' }).success).toBe(true);
    expect(OrderHistoryEntrySchema.safeParse({ ...CREATED, channel: 'telefon' }).success).toBe(
      false,
    );
    expect(OrderHistoryEntrySchema.safeParse({ ...CANCELLED, channel: 'voice' }).success).toBe(
      false,
    );
  });

  it('occurred_at is an ISO date-time', () => {
    expect(
      OrderHistoryEntrySchema.safeParse({ ...ACKNOWLEDGED, occurred_at: '06.10.2026 19:41' })
        .success,
    ).toBe(false);
  });
});

describe('OrderHistoryResponseSchema', () => {
  it('accepts a list of entries with the count of omitted ones, also empty', () => {
    expect(OrderHistoryResponseSchema.safeParse({ entries: ALL, omitted: 0 }).success).toBe(true);
    expect(OrderHistoryResponseSchema.safeParse({ entries: [], omitted: 2 }).success).toBe(true);
    // Gegenprobe: ohne Zahl der ausgelassenen Eintraege keine Antwort; nur ganze Zahlen ab 0.
    expect(OrderHistoryResponseSchema.safeParse({ entries: ALL }).success).toBe(false);
    for (const omitted of [-1, 1.5, '0']) {
      expect(OrderHistoryResponseSchema.safeParse({ entries: [], omitted }).success).toBe(false);
    }
  });

  it('rejects additional top-level fields (strict) and an invalid entry', () => {
    expect(
      OrderHistoryResponseSchema.safeParse({
        entries: ALL,
        omitted: 0,
        order_id: '44444444-4444-4444-8444-444444444444',
      }).success,
    ).toBe(false);
    expect(
      OrderHistoryResponseSchema.safeParse({
        entries: [{ ...CANCELLED, actor: 'system' }],
        omitted: 0,
      }).success,
    ).toBe(false);
  });
});

describe('positive list of history event types', () => {
  it('decides every order.* event type: either in the history or explicitly excluded', () => {
    const listed: readonly string[] = OrderHistoryEventTypeSchema.options;
    const excluded: readonly string[] = HISTORY_EXCLUDED_EVENT_TYPES;
    const orderTypes = OrderEventTypeSchema.options.filter((type) => type.startsWith('order.'));
    for (const type of orderTypes) {
      expect(listed.includes(type) !== excluded.includes(type), type).toBe(true);
    }
    // Beide Listen enthalten nur order.*-Arten.
    for (const type of [...listed, ...excluded]) expect(type.startsWith('order.')).toBe(true);
  });

  it('the entry variants cover exactly the positive list', () => {
    expectTypeOf<OrderHistoryEntry['type']>().toEqualTypeOf<OrderHistoryEventType>();
    const variantTypes = OrderHistoryEntrySchema.options.map((variant) => variant.shape.type.value);
    expect([...variantTypes].sort()).toEqual([...OrderHistoryEventTypeSchema.options].sort());
  });
});

// Positivliste der Felder: Ein neues Feld im Verlauf ist eine bewusste Entscheidung (Q10) — kein
// Betrag, keine Akteur-ID, kein Payload, keine Personendaten und kein Freitext.
const ALLOWED_ENTRY_FIELDS = [
  'type',
  'occurred_at',
  'actor_kind',
  'reason_code',
  'channel',
  'revision',
  'manual_total',
  'manual_total_cleared',
  // Namen aus der Karte, eingefroren je Fassung: keine Personendaten, kein Freitext, kein Betrag (ADR 0049).
  'removed_ingredients',
];
const FORBIDDEN_FIELD = /_cents$|actor_id|payload|name|phone|note/;

describe('positive list of history entry fields', () => {
  it.each(OrderHistoryEntrySchema.options.map((v) => [v.shape.type.value, v] as const))(
    '%s carries only fields from the positive list',
    (_type, variant) => {
      for (const field of Object.keys(variant.shape)) {
        expect(ALLOWED_ENTRY_FIELDS, field).toContain(field);
        expect(field).not.toMatch(FORBIDDEN_FIELD);
      }
    },
  );
});
