import { describe, expect, it } from 'vitest';
import {
  AddClosureBodySchema,
  AddClosureInputSchema,
  ClosureEventPayloadSchema,
  InvalidWindowsResponseSchema,
  MAX_CLOSURE_DAYS,
  MAX_OPENING_WINDOWS_PER_DAY,
  OpeningHoursChangedPayloadSchema,
  OpeningHoursResponseSchema,
  OrderEventInputSchema,
  OrderEventTypeSchema,
  PreordersAffectedResponseSchema,
  RemoveClosureBodySchema,
  RemoveClosureInputSchema,
  SetOpeningDayBodySchema,
  SetOpeningDayInputSchema,
} from '@fluvo/schemas';

// Pflege der Oeffnungszeiten an der Grenze (FA-18, Q47). Rolle und Akteur stehen nur in der Kern-Eingabe; der
// HTTP-Body kennt sie nicht. Zeiten nur als HH:MM, Ganztags-Ausnahmen ohne Zeiten, die Sonderzeit mit beiden.
// Erfundene Testdaten.

const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000104';
const ORDER_ID = '55555555-5555-4555-8555-555555555551';
const CLOSURE_ID = '66666666-6666-4666-8666-666666666661';
const WINDOW_ID = '77777777-7777-4777-8777-777777777771';
const owner = { role: 'owner', actor: ACTOR } as const;

describe('SetOpeningDayInputSchema', () => {
  it('accepts several windows on one day, one over midnight', () => {
    const result = SetOpeningDayInputSchema.safeParse({
      ...owner,
      weekday: 6,
      windows: [
        { open: '11:30', close: '14:00' },
        { open: '17:00', close: '01:00' },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('accepts an empty day as rest day', () => {
    expect(SetOpeningDayInputSchema.safeParse({ ...owner, weekday: 1, windows: [] }).success).toBe(
      true,
    );
  });

  it.each(['7:00', '24:00', '12:60', '12:00:00', ''])('rejects the time %s', (time) => {
    const result = SetOpeningDayInputSchema.safeParse({
      ...owner,
      weekday: 2,
      windows: [{ open: time, close: '22:00' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a weekday outside 0..6 and too many windows', () => {
    expect(SetOpeningDayInputSchema.safeParse({ ...owner, weekday: 7, windows: [] }).success).toBe(
      false,
    );
    const many = Array.from({ length: MAX_OPENING_WINDOWS_PER_DAY + 1 }, () => ({
      open: '10:00',
      close: '11:00',
    }));
    expect(
      SetOpeningDayInputSchema.safeParse({ ...owner, weekday: 2, windows: many }).success,
    ).toBe(false);
  });

  it('takes the confirmed preorders as ids only', () => {
    expect(
      SetOpeningDayInputSchema.safeParse({
        ...owner,
        weekday: 2,
        windows: [],
        confirmed_order_ids: [ORDER_ID],
      }).success,
    ).toBe(true);
    expect(
      SetOpeningDayInputSchema.safeParse({
        ...owner,
        weekday: 2,
        windows: [],
        confirmed_order_ids: ['0422'],
      }).success,
    ).toBe(false);
  });

  it('keeps role, actor and weekday out of the route body', () => {
    expect(SetOpeningDayBodySchema.safeParse({ windows: [] }).success).toBe(true);
    for (const extra of [{ role: 'owner' }, { actor: ACTOR }, { weekday: 2 }]) {
      expect(SetOpeningDayBodySchema.safeParse({ windows: [], ...extra }).success).toBe(false);
    }
  });
});

describe('AddClosureInputSchema', () => {
  it('accepts a holiday without times', () => {
    const result = AddClosureInputSchema.safeParse({
      ...owner,
      kind: 'feiertag',
      date_from: '2026-12-24',
      date_to: '2026-12-24',
    });
    expect(result.success).toBe(true);
  });

  it('accepts other hours with both times', () => {
    const result = AddClosureInputSchema.safeParse({
      ...owner,
      kind: 'sonderzeit',
      date_from: '2026-12-31',
      date_to: '2026-12-31',
      special_open: '17:00',
      special_close: '20:00',
    });
    expect(result.success).toBe(true);
  });

  it('rejects times on a full closure and missing times on other hours', () => {
    expect(
      AddClosureInputSchema.safeParse({
        ...owner,
        kind: 'urlaub',
        date_from: '2027-01-11',
        date_to: '2027-01-24',
        special_open: '17:00',
        special_close: '20:00',
      }).success,
    ).toBe(false);
    expect(
      AddClosureInputSchema.safeParse({
        ...owner,
        kind: 'sonderzeit',
        date_from: '2026-12-31',
        date_to: '2026-12-31',
      }).success,
    ).toBe(false);
  });

  it('rejects an end before the start and a closure longer than allowed', () => {
    expect(
      AddClosureInputSchema.safeParse({
        ...owner,
        kind: 'urlaub',
        date_from: '2027-01-24',
        date_to: '2027-01-11',
      }).success,
    ).toBe(false);
    expect(MAX_CLOSURE_DAYS).toBe(366);
    expect(
      AddClosureInputSchema.safeParse({
        ...owner,
        kind: 'urlaub',
        date_from: '2027-01-01',
        date_to: '2028-01-02',
      }).success,
    ).toBe(false);
  });

  it('keeps role and actor out of the route body', () => {
    const body = { kind: 'ruhetag', date_from: '2026-11-16', date_to: '2026-11-16' };
    expect(AddClosureBodySchema.safeParse(body).success).toBe(true);
    expect(AddClosureBodySchema.safeParse({ ...body, role: 'owner' }).success).toBe(false);
    expect(AddClosureBodySchema.safeParse({ ...body, actor: ACTOR }).success).toBe(false);
  });
});

describe('RemoveClosureInputSchema', () => {
  it('needs the id; the body carries only the confirmation', () => {
    expect(RemoveClosureInputSchema.safeParse({ ...owner, closure_id: CLOSURE_ID }).success).toBe(
      true,
    );
    expect(RemoveClosureBodySchema.safeParse({}).success).toBe(true);
    expect(RemoveClosureBodySchema.safeParse({ confirmed_order_ids: [ORDER_ID] }).success).toBe(
      true,
    );
    expect(RemoveClosureBodySchema.safeParse({ closure_id: CLOSURE_ID }).success).toBe(false);
  });
});

describe('answers', () => {
  it('lists affected preorders without a phone number', () => {
    const answer = {
      ok: false,
      error: 'preorders_affected',
      orders: [
        {
          id: ORDER_ID,
          order_number: '422',
          requested_time: '2026-10-20T16:30:00.000Z',
          order_type: 'delivery',
          total_cents: 3450,
          contact_name: 'Marta Beispiel (erfunden)',
        },
      ],
    };
    expect(PreordersAffectedResponseSchema.safeParse(answer).success).toBe(true);
    const withPhone = {
      ...answer,
      orders: [{ ...answer.orders[0], contact_phone: '+49 30 23125 017' }],
    };
    expect(PreordersAffectedResponseSchema.safeParse(withPhone).success).toBe(false);
  });

  it('names the problem per window', () => {
    expect(
      InvalidWindowsResponseSchema.safeParse({
        ok: false,
        error: 'invalid_windows',
        windows: [{ index: 0, problem: 'cutoff_inside' }],
      }).success,
    ).toBe(true);
  });

  it('reads the week with seven days and the closures with who entered them', () => {
    const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, windows: [] }));
    const read = {
      business_day_cutoff: '04:00',
      week: [
        ...week.slice(0, 2),
        { weekday: 2, windows: [{ id: WINDOW_ID, open: '11:30', close: '14:00' }] },
        ...week.slice(3),
      ],
      closures: [
        {
          id: CLOSURE_ID,
          kind: 'feiertag',
          date_from: '2026-12-24',
          date_to: '2026-12-24',
          special_open: null,
          special_close: null,
          created_by_name: 'Sven (erfunden)',
        },
      ],
    };
    expect(OpeningHoursResponseSchema.safeParse(read).success).toBe(true);
    expect(OpeningHoursResponseSchema.safeParse({ ...read, week: week.slice(1) }).success).toBe(
      false,
    );
  });
});

describe('opening hour events', () => {
  it.each(['opening_hours.changed', 'closure.added', 'closure.removed'])(
    'knows the event type %s',
    (type) => {
      expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
    },
  );

  it('logs a weekday change without an order', () => {
    const payload = {
      weekday: 6,
      from: [{ open: '17:00', close: '23:00' }],
      to: [{ open: '17:00', close: '01:00' }],
      confirmed_order_ids: [],
    };
    expect(OpeningHoursChangedPayloadSchema.safeParse(payload).success).toBe(true);
    expect(
      OrderEventInputSchema.safeParse({ type: 'opening_hours.changed', actor: ACTOR, payload })
        .success,
    ).toBe(true);
  });

  it('logs a closure with kind, dates and the confirmed preorders', () => {
    expect(
      ClosureEventPayloadSchema.safeParse({
        closure_id: CLOSURE_ID,
        kind: 'urlaub',
        date_from: '2027-01-11',
        date_to: '2027-01-24',
        special_open: null,
        special_close: null,
        confirmed_order_ids: [ORDER_ID],
      }).success,
    ).toBe(true);
  });
});
