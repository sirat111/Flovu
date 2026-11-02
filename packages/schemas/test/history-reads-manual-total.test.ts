import { describe, expect, it } from 'vitest';
// Gesamtpreis von Hand im Verlauf (ADR 0048 §7, Q10): Der Verlauf sagt nur, DASS ein Preis gesetzt
// oder beim Aendern verworfen wurde — nie einen Betrag. `order.created` traegt `manual_total`,
// `order.amended` traegt `manual_total_cleared`, beide als Pflicht-Boolean; jede andere Art kennt
// keines der Felder. Fuer `order.amended` gibt es ein Lese-Schema des Payloads: aeltere Ereignisse
// ohne das Feld gelten als „nicht verworfen".
import { ManualTotalClearedSchema, OrderHistoryEntrySchema } from '@fluvo/schemas';

const AT = '2026-10-06T17:41:00.000Z';

const CREATED = {
  type: 'order.created',
  occurred_at: AT,
  actor_kind: 'staff',
  reason_code: null,
  channel: 'manual',
} as const;
const AMENDED = {
  type: 'order.amended',
  occurred_at: AT,
  actor_kind: 'staff',
  reason_code: null,
  revision: 2,
} as const;
const OTHERS = [
  { type: 'order.acknowledged', occurred_at: AT, actor_kind: 'staff', reason_code: null },
  { type: 'order.delivered', occurred_at: AT, actor_kind: 'device', reason_code: null },
  { type: 'order.handed_over', occurred_at: AT, actor_kind: 'staff', reason_code: null },
  {
    type: 'order.ended_unpaid',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: 'nicht_abgeholt',
  },
  { type: 'order.cancelled', occurred_at: AT, actor_kind: 'staff', reason_code: 'kunde_abgesagt' },
] as const;

const accepts = (entry: unknown): boolean => OrderHistoryEntrySchema.safeParse(entry).success;

describe('OrderHistoryEntrySchema — order.created with the manual total marker', () => {
  it('accepts the marker true and false', () => {
    expect(accepts({ ...CREATED, manual_total: true })).toBe(true);
    expect(accepts({ ...CREATED, manual_total: false })).toBe(true);
  });

  it('accepts the marker also without a channel', () => {
    const { channel: _channel, ...withoutChannel } = CREATED;
    expect(accepts({ ...withoutChannel, manual_total: true })).toBe(true);
  });

  it('requires the marker', () => {
    expect(accepts(CREATED)).toBe(false);
  });

  it.each([
    ['null', null],
    ['a string', 'true'],
    ['an amount', 2000],
    ['an object with the amounts', { total_cents: 2000, computed_total_cents: 2650 }],
  ])('rejects %s as marker', (_label, value) => {
    expect(accepts({ ...CREATED, manual_total: value })).toBe(false);
  });

  it.each([
    ['total_cents', 2000],
    ['computed_total_cents', 2650],
    ['subtotal_cents', 2400],
  ])('never carries an amount: %s is a foreign field', (field, value) => {
    expect(accepts({ ...CREATED, manual_total: true, [field]: value })).toBe(false);
  });
});

describe('OrderHistoryEntrySchema — order.amended with the cleared marker', () => {
  it('accepts the marker true and false', () => {
    expect(accepts({ ...AMENDED, manual_total_cleared: true })).toBe(true);
    expect(accepts({ ...AMENDED, manual_total_cleared: false })).toBe(true);
  });

  it('requires the marker', () => {
    expect(accepts(AMENDED)).toBe(false);
  });

  it.each([
    ['null', null],
    ['a string', 'false'],
  ])('rejects %s as marker', (_label, value) => {
    expect(accepts({ ...AMENDED, manual_total_cleared: value })).toBe(false);
  });

  it.each([
    ['from_total_cents', 2000],
    ['to_total_cents', 2650],
  ])('never carries an amount: %s is a foreign field', (field, value) => {
    expect(accepts({ ...AMENDED, manual_total_cleared: true, [field]: value })).toBe(false);
  });

  it('does not take the marker of order.created', () => {
    expect(accepts({ ...AMENDED, manual_total_cleared: false, manual_total: true })).toBe(false);
  });
});

describe('OrderHistoryEntrySchema — other entries carry neither marker', () => {
  it.each(OTHERS.map((e) => [e.type, e] as const))('%s rejects both markers', (_type, entry) => {
    expect(accepts(entry)).toBe(true);
    expect(accepts({ ...entry, manual_total: false })).toBe(false);
    expect(accepts({ ...entry, manual_total_cleared: false })).toBe(false);
  });

  it('order.created does not take the cleared marker', () => {
    expect(accepts({ ...CREATED, manual_total: false, manual_total_cleared: false })).toBe(false);
  });
});

describe('ManualTotalClearedSchema — read form of the order.amended payload', () => {
  it('reads an older payload without the field as not cleared', () => {
    expect(ManualTotalClearedSchema.parse({})).toEqual({ manual_total_cleared: false });
    expect(
      ManualTotalClearedSchema.parse({ from_revision: 1, to_revision: 2, to_total_cents: 2650 }),
    ).toMatchObject({ manual_total_cleared: false });
  });

  it('reads true and false as written', () => {
    expect(ManualTotalClearedSchema.parse({ manual_total_cleared: true })).toEqual({
      manual_total_cleared: true,
    });
    expect(ManualTotalClearedSchema.parse({ manual_total_cleared: false })).toEqual({
      manual_total_cleared: false,
    });
  });

  it('ignores the other payload fields', () => {
    const parsed = ManualTotalClearedSchema.safeParse({
      manual_total_cleared: true,
      from_total_cents: 2000,
      to_total_cents: 2650,
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    ['null', null],
    ['a string', 'true'],
    ['a number', 1],
  ])('rejects %s as value', (_label, value) => {
    expect(ManualTotalClearedSchema.safeParse({ manual_total_cleared: value }).success).toBe(false);
  });
});
