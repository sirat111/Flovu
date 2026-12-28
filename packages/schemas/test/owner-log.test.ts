import { describe, expect, it } from 'vitest';
import {
  MenuImportedPayloadSchema,
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogEntrySchema,
  OwnerLogEventTypeSchema,
  OwnerLogOperatorStepSchema,
  OwnerLogQuerySchema,
  OwnerLogResponseSchema,
  ownerLogTypesOf,
  OwnerOrderViewSchema,
} from '@fluvo/schemas';

// Das Protokoll des Inhabers liest Pflege-Ereignisse und von Bestellungen nur Storno, Aenderung, „nicht abgeholt“ und
// den Preis von Hand; die uebrigen Schritte nur, wenn der Betreiber sie tat (`owner-log-operator-actions.test.ts`).
// Anmeldungen, Einladungen und Kasse gehoeren nicht hinein; Abschluss und Oeffnen des Tages schon. Erfundene IDs.

const ID = 'aaaaaaaa-0000-4000-8000-000000000001';

describe('owner log areas', () => {
  it('maps every maintenance type to exactly one area', () => {
    for (const type of OwnerLogEventTypeSchema.options) {
      expect(OWNER_LOG_AREA[type]).toBeDefined();
    }
    const all = [
      'orders',
      'menu',
      'hours_zones',
      'ki_stop',
      'people',
      'operator_access',
      'business_day',
    ] as const;
    const covered = all.flatMap((area) => ownerLogTypesOf(area));
    expect(new Set(covered).size).toBe(covered.length);
    expect([...covered].sort()).toEqual([...ownerLogTypesOf()].sort());
  });

  it('never reads sign-in, invitation or cash events', () => {
    const outside = OrderEventTypeSchema.options.filter(
      (type) => !OwnerLogEventTypeSchema.safeParse(type).success,
    );
    expect(outside).toEqual(
      expect.arrayContaining([
        'staff.signed_in',
        'auth.failed',
        'auth.locked',
        'invitation.created',
        'invitation.redeemed',
        'counter.settlement_confirmed',
      ]),
    );
  });

  // Abschluss und Öffnen des Tages tragen kein Geld (ADR 0033) und stehen beide im Protokoll (ADR 0082 Punkt 9).
  it('reads closing and reopening the business day', () => {
    expect(OwnerLogEventTypeSchema.safeParse('business_day.closed').success).toBe(true);
    expect(OwnerLogEventTypeSchema.safeParse('business_day.reopened').success).toBe(true);
  });

  it('reads of an order done by the staff only cancellation, change, not collected, the price set by hand and an incomplete one seen', () => {
    const steps = new Set<string>(OwnerLogOperatorStepSchema.options);
    const byStaff = ownerLogTypesOf('orders').filter((type) => !steps.has(type));
    expect([...byStaff].sort()).toEqual([
      'order.amended',
      'order.cancelled',
      'order.created',
      'order.ended_unpaid',
      'order.incomplete_reviewed',
    ]);
    const orderTypes = ownerLogTypesOf().filter((type) => type.startsWith('order.'));
    expect(ownerLogTypesOf('orders')).toEqual(expect.arrayContaining(orderTypes));
  });

  it('reads switching the AI intake under AI and stop', () => {
    expect(ownerLogTypesOf('ki_stop')).toEqual(['voice_intake.switched']);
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

  it('filters on the operator and on no other actor', () => {
    expect(OwnerLogQuerySchema.parse({ actor: 'operator' })).toEqual({ actor: 'operator' });
    for (const actor of ['staff', 'voice', `operator:${ID}`]) {
      expect(OwnerLogQuerySchema.safeParse({ actor }).success, actor).toBe(false);
    }
  });

  it('rejects an unknown area, role or parameter', () => {
    expect(OwnerLogQuerySchema.safeParse({ area: 'kasse' }).success).toBe(false);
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

describe('OwnerLogEntrySchema for switching the AI intake', () => {
  const entry = {
    id: ID,
    at: '2026-12-15T11:00:00.000Z',
    area: 'ki_stop',
    actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
    warning_confirmed: false,
    change: { type: 'voice_intake.switched', from: false, to: true },
  };

  it('accepts the switch with old and new value under AI and stop', () => {
    expect(OwnerLogEntrySchema.safeParse(entry).success).toBe(true);
  });

  it('rejects it in another area, with a value as text or with an extra field', () => {
    expect(OwnerLogEntrySchema.safeParse({ ...entry, area: 'hours_zones' }).success).toBe(false);
    expect(
      OwnerLogEntrySchema.safeParse({ ...entry, change: { ...entry.change, to: 'an' } }).success,
    ).toBe(false);
    expect(
      OwnerLogEntrySchema.safeParse({
        ...entry,
        change: { ...entry.change, contact_phone: '+49 30 23125 001' },
      }).success,
    ).toBe(false);
  });
});

describe('OwnerLogEntrySchema for an order', () => {
  const ORDER = { id: 'bbbbbbbb-0000-4000-8000-000000000002', number: '0412' };
  const row = (change: Record<string, unknown>) => ({
    id: ID,
    at: '2026-10-16T17:34:00.000Z',
    area: 'orders',
    actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
    warning_confirmed: false,
    change,
  });

  it('accepts cancellation with reason, change, not collected and the price set by hand', () => {
    for (const change of [
      { type: 'order.cancelled', order: ORDER, reason: 'kunde_abgesagt' },
      {
        type: 'order.amended',
        order: ORDER,
        revision: 2,
        manual_total_cleared: false,
        combos: [],
      },
      { type: 'order.ended_unpaid', order: ORDER, reason: 'nicht_abgeholt' },
      { type: 'order.created', order: ORDER, combos: [] },
    ]) {
      expect(OwnerLogEntrySchema.safeParse(row(change)).success).toBe(true);
    }
  });

  it('names a reason only from the fixed lists and keeps an order row in its area', () => {
    expect(
      OwnerLogEntrySchema.safeParse(
        row({ type: 'order.cancelled', order: ORDER, reason: 'nicht_abgeholt' }),
      ).success,
    ).toBe(false);
    expect(
      OwnerLogEntrySchema.safeParse({
        ...row({ type: 'order.created', order: ORDER, combos: [] }),
        area: 'menu',
      }).success,
    ).toBe(false);
  });

  it('carries no customer data, no amount and no free text', () => {
    for (const extra of [
      { contact_name: 'Erika Beispiel (erfunden)' },
      { total_cents: 4000 },
      { note: 'Kunde wollte doch nicht' },
    ]) {
      expect(
        OwnerLogEntrySchema.safeParse(
          row({ type: 'order.cancelled', order: ORDER, reason: 'sonstiges', ...extra }),
        ).success,
      ).toBe(false);
    }
    expect(
      OwnerLogEntrySchema.safeParse(
        row({ type: 'order.created', order: { ...ORDER, contact_phone: '+49 30 23125 001' } }),
      ).success,
    ).toBe(false);
  });
});

describe('OwnerOrderViewSchema', () => {
  const order = {
    id: 'bbbbbbbb-0000-4000-8000-000000000002',
    order_number: '0412',
    order_type: 'pickup',
    status: 'cancelled',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    current_revision: 1,
    business_date: '2026-10-16',
    received_at: '2026-10-16T17:02:00.000Z',
    due_at: null,
    confirmed_minutes: null,
    quoted_minutes: null,
    subtotal_cents: 2550,
    total_cents: 2550,
    manual_total: null,
    positions: [],
    combo_groups: [],
    customer: null,
    delivery: null,
    delivery_address_pending: false,
    ended_at: '2026-10-16T17:34:00.000Z',
    reason_code: 'kunde_abgesagt',
  };
  const jana = { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' };
  const view = {
    order,
    history: {
      entries: [
        {
          step: {
            type: 'order.created',
            occurred_at: '2026-10-16T17:02:00.000Z',
            actor_kind: 'staff',
            reason_code: null,
            channel: 'manual',
            manual_total: false,
          },
          actor: { kind: 'staff', name: null, role: 'annahme' },
        },
        {
          step: {
            type: 'order.cancelled',
            occurred_at: '2026-10-16T17:34:00.000Z',
            actor_kind: 'staff',
            reason_code: 'kunde_abgesagt',
          },
          actor: jana,
        },
      ],
      omitted: 0,
    },
  };

  it('carries the detail of the order and its history with the person of each step', () => {
    expect(OwnerOrderViewSchema.safeParse(view).success).toBe(true);
  });

  it('names a person only at a step that also stands in the log', () => {
    const created = view.history.entries[0];
    if (created === undefined) throw new Error('fixture');
    const withName = (step: Record<string, unknown>) =>
      OwnerOrderViewSchema.safeParse({
        ...view,
        history: { entries: [{ step, actor: jana }], omitted: 0 },
      }).success;
    expect(withName({ ...created.step, manual_total: false })).toBe(false);
    expect(withName({ ...created.step, manual_total: true })).toBe(true);
    expect(
      withName({
        type: 'order.acknowledged',
        occurred_at: '2026-10-16T17:03:00.000Z',
        actor_kind: 'staff',
        reason_code: null,
      }),
    ).toBe(false);
    expect(
      withName({
        type: 'order.ended_unpaid',
        occurred_at: '2026-10-16T17:40:00.000Z',
        actor_kind: 'staff',
        reason_code: 'nicht_abgeholt',
      }),
    ).toBe(true);
  });

  it('rejects a person whose kind differs from the step', () => {
    const entries = view.history.entries.map((entry) => ({
      ...entry,
      actor: { kind: 'voice', name: null, role: null },
    }));
    expect(
      OwnerOrderViewSchema.safeParse({ ...view, history: { ...view.history, entries } }).success,
    ).toBe(false);
  });

  it('rejects any extra field', () => {
    expect(OwnerOrderViewSchema.safeParse({ ...view, actor_id: ID }).success).toBe(false);
  });
});

describe('menu.imported', () => {
  const counts = {
    categories: 3,
    sizes: 4,
    items: 6,
    ingredients: 4,
    extras: 7,
    choice_groups: 2,
    choices: 5,
  };

  it('is an event of the log and carries only counts', () => {
    expect(OrderEventTypeSchema.safeParse('menu.imported').success).toBe(true);
    expect(MenuImportedPayloadSchema.parse(counts)).toEqual(counts);
    expect(MenuImportedPayloadSchema.safeParse({ ...counts, name: 'Testpizzeria' }).success).toBe(
      false,
    );
    expect(MenuImportedPayloadSchema.safeParse({ ...counts, items: -1 }).success).toBe(false);
  });

  it('appears in the menu area of the owner log, by fluvo', () => {
    expect(OWNER_LOG_AREA['menu.imported']).toBe('menu');
    const entry = {
      id: ID,
      at: '2026-11-11T10:00:00.000Z',
      area: 'menu',
      actor: { kind: 'system', name: null, role: null },
      warning_confirmed: false,
      change: { type: 'menu.imported', ...counts },
    };
    expect(OwnerLogEntrySchema.safeParse(entry).success).toBe(true);
    expect(
      OwnerLogEntrySchema.safeParse({ ...entry, change: { ...entry.change, menu: 'Testkarte' } })
        .success,
    ).toBe(false);
  });
});
