import { describe, expect, it } from 'vitest';
import {
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogEntrySchema,
  OwnerLogEventTypeSchema,
  OwnerLogQuerySchema,
  OwnerLogResponseSchema,
  ownerLogTypesOf,
} from '@fluvo/schemas';

// Das Protokoll des Inhabers liest nur Pflege-Ereignisse. Bestellungen, Anmeldungen, Einladungen, Kasse und
// Einwilligungen gehoeren nicht hinein. Erfundene IDs.

const ID = 'aaaaaaaa-0000-4000-8000-000000000001';

describe('owner log areas', () => {
  it('maps every maintenance type to exactly one area', () => {
    for (const type of OwnerLogEventTypeSchema.options) {
      expect(OWNER_LOG_AREA[type]).toBeDefined();
    }
    const all = ['menu', 'hours_zones', 'ki_stop', 'people'] as const;
    const covered = all.flatMap((area) => ownerLogTypesOf(area));
    expect(new Set(covered).size).toBe(covered.length);
    expect([...covered].sort()).toEqual([...ownerLogTypesOf()].sort());
  });

  it('never reads order, sign-in, invitation, cash or consent events', () => {
    const outside = OrderEventTypeSchema.options.filter(
      (type) => !OwnerLogEventTypeSchema.safeParse(type).success,
    );
    for (const type of ownerLogTypesOf()) {
      expect(type.startsWith('order.')).toBe(false);
    }
    expect(outside).toEqual(
      expect.arrayContaining([
        'order.created',
        'order.cancelled',
        'staff.signed_in',
        'auth.failed',
        'auth.locked',
        'invitation.created',
        'invitation.redeemed',
        'counter.settlement_confirmed',
        'business_day.closed',
        'consent.recorded',
      ]),
    );
  });

  it('keeps the area for AI and stop empty until it has events', () => {
    expect(ownerLogTypesOf('ki_stop')).toEqual([]);
    expect(ownerLogTypesOf('menu')).toContain('menu_item.availability_changed');
    expect(ownerLogTypesOf('hours_zones')).toContain('closure.added');
    expect(ownerLogTypesOf('people')).toContain('device.revoked');
  });
});

describe('OwnerLogQuerySchema', () => {
  it('reads the page size from the query string and caps it', () => {
    expect(OwnerLogQuerySchema.parse({ limit: '3' })).toEqual({ limit: 3 });
    expect(OwnerLogQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(OwnerLogQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
  });

  it('takes the cursor only as a pair, with full database precision', () => {
    const at = '2026-10-16T17:12:03.123456Z';
    expect(OwnerLogQuerySchema.safeParse({ before_at: at, before_id: ID }).success).toBe(true);
    expect(OwnerLogQuerySchema.safeParse({ before_at: at }).success).toBe(false);
    expect(OwnerLogQuerySchema.safeParse({ before_id: ID }).success).toBe(false);
  });

  it('rejects an unknown area, role or parameter', () => {
    expect(OwnerLogQuerySchema.safeParse({ area: 'orders' }).success).toBe(false);
    expect(OwnerLogQuerySchema.safeParse({ role: 'driver' }).success).toBe(false);
    expect(OwnerLogQuerySchema.safeParse({ tenant_id: ID }).success).toBe(false);
  });
});

describe('OwnerLogEntrySchema', () => {
  const entry = {
    id: ID,
    at: '2026-10-16T17:12:00.000Z',
    area: 'menu',
    actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
    warning_confirmed: false,
    change: { type: 'menu_item.availability_changed', item: 'Cola 0,33 l', available: false },
  };

  it('accepts a row of the menu area', () => {
    expect(OwnerLogEntrySchema.safeParse(entry).success).toBe(true);
    expect(OwnerLogResponseSchema.safeParse({ entries: [entry], next: null }).success).toBe(true);
  });

  it('rejects a row whose area does not belong to its type', () => {
    expect(OwnerLogEntrySchema.safeParse({ ...entry, area: 'people' }).success).toBe(false);
  });

  it('rejects any extra field, so nothing slips into the answer', () => {
    expect(OwnerLogEntrySchema.safeParse({ ...entry, order_id: ID }).success).toBe(false);
    expect(
      OwnerLogEntrySchema.safeParse({
        ...entry,
        change: { ...entry.change, contact_phone: '+49 30 23125 001' },
      }).success,
    ).toBe(false);
  });
});
