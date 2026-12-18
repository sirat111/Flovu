import { describe, expect, it } from 'vitest';
import { LIVE_STATE_CALLBACK_LIMIT, LiveStateSchema } from '../src/index.js';

// Antwort von `GET /api/live/state` (ADR 0076): nur Kennungen, Zahlen und die Uhr des Servers. Das strikte Schema ist
// die Wand gegen Personendaten: Ein Feld zu viel macht die Antwort ungueltig.

const VALID = {
  orders_revision: 'd41d8cd98f00b204e9800998ecf8427e',
  callbacks_revision: 'd41d8cd98f00b204e9800998ecf8427e',
  ringing_count: 1,
  open_callback_ids: ['7e57e57e-0000-4000-8000-0000000000c1'],
  open_callback_count: 1,
  checked_at: '2026-12-16T10:00:00.000Z',
};

const ids = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => `7e57e57e-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
  );

describe('LiveStateSchema', () => {
  it('accepts a full and an empty state', () => {
    expect(LiveStateSchema.parse(VALID)).toEqual(VALID);
    const empty = { ...VALID, ringing_count: 0, open_callback_ids: [], open_callback_count: 0 };
    expect(LiveStateSchema.parse(empty)).toEqual(empty);
  });

  it.each(['callback_phone', 'contact_name', 'order_number', 'tenant_id'])(
    'rejects the extra field %s',
    (field) => {
      expect(LiveStateSchema.safeParse({ ...VALID, [field]: 'x' }).success).toBe(false);
    },
  );

  it.each([
    ['an empty orders revision', { orders_revision: '' }],
    ['an empty callbacks revision', { callbacks_revision: '' }],
    ['a negative count', { ringing_count: -1 }],
    ['a broken count', { open_callback_count: 1.5 }],
    ['a callback that is not an id', { open_callback_ids: ['+49 30 23125 781'] }],
    ['a time without zone', { checked_at: '2026-12-16 10:00' }],
  ])('rejects %s', (_label, change) => {
    expect(LiveStateSchema.safeParse({ ...VALID, ...change }).success).toBe(false);
  });

  it('caps the ids but not the count', () => {
    const full = {
      ...VALID,
      open_callback_ids: ids(LIVE_STATE_CALLBACK_LIMIT),
      open_callback_count: 5_000,
    };
    expect(LIVE_STATE_CALLBACK_LIMIT).toBe(200);
    expect(LiveStateSchema.safeParse(full).success).toBe(true);
    const tooMany = { ...full, open_callback_ids: ids(LIVE_STATE_CALLBACK_LIMIT + 1) };
    expect(LiveStateSchema.safeParse(tooMany).success).toBe(false);
  });
});
