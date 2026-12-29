import { describe, expect, it } from 'vitest';
import {
  ClosingClosedSchema,
  OrderEventInputSchema,
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogAreaSchema,
  OwnerLogEntrySchema,
  OwnerLogQuerySchema,
  ownerLogTypesOf,
  ReopenBusinessDayBodySchema,
  ReopenBusinessDayInputSchema,
  ReopenBusinessDayResultSchema,
  ReopenReasonSchema,
} from '@fluvo/schemas';

// Einen Tagesabschluss wieder öffnen (ADR 0082): Geöffnet wird ein bestimmter Abschluss, nur mit einem Grund aus einer
// festen Liste. Freitext gibt es nicht, er könnte Personendaten tragen, und das Protokoll lässt sich nicht bereinigen.
// Rolle, Akteur und Person kommen nie aus dem Body. Abschluss und Öffnen stehen im Inhaber-Protokoll, nur mit Tag und
// Grund. Erfundene IDs.

const CLOSING_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccc307';
const REOPENING_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccc308';
const OWNER_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccc309';
const OWNER = `user:${OWNER_ID}`;

const input = {
  closing_id: CLOSING_ID,
  reason: 'closed_by_mistake',
  role: 'owner',
  actor: OWNER,
  reopened_by: OWNER_ID,
} as const;

describe('ReopenReasonSchema', () => {
  it('offers exactly the fixed reasons', () => {
    expect([...ReopenReasonSchema.options].sort()).toEqual([
      'closed_by_mistake',
      'correction',
      'more_orders',
      'other',
    ]);
  });

  it('takes no free text', () => {
    for (const reason of ['', 'Kunde hat nochmal angerufen (erfunden)', 'sonstiges']) {
      expect(ReopenReasonSchema.safeParse(reason).success, reason).toBe(false);
    }
  });
});

describe('ReopenBusinessDayInputSchema', () => {
  it('accepts the owner naming one closing and a reason', () => {
    expect(ReopenBusinessDayInputSchema.parse(input)).toEqual(input);
  });

  it('needs the closing as a uuid', () => {
    const { closing_id: _closing, ...withoutClosing } = input;
    expect(ReopenBusinessDayInputSchema.safeParse(withoutClosing).success).toBe(false);
    expect(
      ReopenBusinessDayInputSchema.safeParse({ ...input, closing_id: '2026-11-07' }).success,
    ).toBe(false);
  });

  it('rejects an unknown field, a business date instead of the closing and a note', () => {
    for (const extra of [
      { business_date: '2026-11-07' },
      { note: 'aus Versehen (erfunden)' },
      { tenant_id: CLOSING_ID },
    ]) {
      expect(ReopenBusinessDayInputSchema.safeParse({ ...input, ...extra }).success).toBe(false);
    }
  });

  it('rejects a reason outside the list and an unknown role', () => {
    expect(ReopenBusinessDayInputSchema.safeParse({ ...input, reason: 'vergessen' }).success).toBe(
      false,
    );
    expect(ReopenBusinessDayInputSchema.safeParse({ ...input, role: 'driver' }).success).toBe(
      false,
    );
  });
});

describe('ReopenBusinessDayResultSchema', () => {
  const ok = {
    ok: true,
    business_date: '2026-11-07',
    closing_id: CLOSING_ID,
    reopening_id: REOPENING_ID,
    changed: true,
    day_open: true,
  } as const;

  it('carries the day, the closing, the reopening and whether something changed', () => {
    expect(ReopenBusinessDayResultSchema.safeParse(ok).success).toBe(true);
    expect(ReopenBusinessDayResultSchema.safeParse({ ...ok, changed: false }).success).toBe(true);
  });

  it('always says whether the day is open now: a late repeat can meet a day closed again', () => {
    const repeat = { ...ok, changed: false, day_open: false };
    expect(ReopenBusinessDayResultSchema.safeParse(repeat).success).toBe(true);
    const { day_open: _open, ...withoutOpen } = ok;
    expect(ReopenBusinessDayResultSchema.safeParse(withoutOpen).success).toBe(false);
  });

  it('needs the reopening and carries nothing else', () => {
    const { reopening_id: _reopening, ...withoutReopening } = ok;
    expect(ReopenBusinessDayResultSchema.safeParse(withoutReopening).success).toBe(false);
    expect(ReopenBusinessDayResultSchema.safeParse({ ...ok, reason: 'other' }).success).toBe(false);
  });

  it('knows exactly the four refusals, each with its code only', () => {
    for (const error of ['forbidden', 'invalid_input', 'not_found', 'not_current_day']) {
      expect(ReopenBusinessDayResultSchema.safeParse({ ok: false, error }).success, error).toBe(
        true,
      );
    }
    for (const error of ['day_closed', 'future_day', 'day_not_closable']) {
      expect(ReopenBusinessDayResultSchema.safeParse({ ok: false, error }).success, error).toBe(
        false,
      );
    }
    expect(
      ReopenBusinessDayResultSchema.safeParse({
        ok: false,
        error: 'not_current_day',
        business_date: '2026-11-06',
      }).success,
    ).toBe(false);
  });
});

describe('ReopenBusinessDayBodySchema', () => {
  it('takes only the closing and the reason', () => {
    const body = { closing_id: CLOSING_ID, reason: 'more_orders' };
    expect(ReopenBusinessDayBodySchema.parse(body)).toEqual(body);
  });

  it('takes nothing that belongs to the session or to the day', () => {
    const body = { closing_id: CLOSING_ID, reason: 'more_orders' };
    for (const extra of [
      { role: 'owner' },
      { actor: OWNER },
      { reopened_by: OWNER_ID },
      { business_date: '2026-11-07' },
      { note: 'Freitext (erfunden)' },
    ]) {
      expect(ReopenBusinessDayBodySchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
  });
});

describe('the event business_day.reopened', () => {
  it('is an event kind of the log, written without an order', () => {
    expect(OrderEventTypeSchema.safeParse('business_day.reopened').success).toBe(true);
    expect(
      OrderEventInputSchema.safeParse({
        type: 'business_day.reopened',
        actor: OWNER,
        payload: {
          business_date: '2026-11-07',
          closing_id: CLOSING_ID,
          reopening_id: REOPENING_ID,
          reason_code: 'closed_by_mistake',
        },
      }).success,
    ).toBe(true);
  });
});

describe('closing and reopening in the owner log', () => {
  const row = (change: Record<string, unknown>, area = 'business_day') => ({
    id: REOPENING_ID,
    at: '2026-11-07T21:05:00.000Z',
    area,
    actor: { kind: 'staff', name: 'Inhaberin Test (erfunden)', role: 'owner' },
    warning_confirmed: false,
    change,
  });

  it('is an area of its own that holds exactly both kinds', () => {
    expect(OwnerLogAreaSchema.safeParse('business_day').success).toBe(true);
    expect(OwnerLogQuerySchema.parse({ area: 'business_day' })).toEqual({ area: 'business_day' });
    expect(OWNER_LOG_AREA['business_day.closed']).toBe('business_day');
    expect(OWNER_LOG_AREA['business_day.reopened']).toBe('business_day');
    expect([...ownerLogTypesOf('business_day')].sort()).toEqual([
      'business_day.closed',
      'business_day.reopened',
    ]);
  });

  it('names the day of a closing and nothing else', () => {
    const closed = { type: 'business_day.closed', business_date: '2026-11-07' };
    expect(OwnerLogEntrySchema.safeParse(row(closed)).success).toBe(true);
    for (const extra of [{ closing_id: CLOSING_ID }, { closed_by_name: 'Inhaberin (erfunden)' }]) {
      expect(OwnerLogEntrySchema.safeParse(row({ ...closed, ...extra })).success).toBe(false);
    }
  });

  it('names the day and the reason of a reopening and nothing else', () => {
    const reopened = {
      type: 'business_day.reopened',
      business_date: '2026-11-07',
      reason: 'closed_by_mistake',
    };
    expect(OwnerLogEntrySchema.safeParse(row(reopened)).success).toBe(true);
    expect(
      OwnerLogEntrySchema.safeParse(row({ ...reopened, reason: 'Freitext (erfunden)' })).success,
    ).toBe(false);
    for (const extra of [
      { closing_id: CLOSING_ID },
      { reopening_id: REOPENING_ID },
      { note: 'aus Versehen (erfunden)' },
    ]) {
      expect(OwnerLogEntrySchema.safeParse(row({ ...reopened, ...extra })).success).toBe(false);
    }
  });

  it('keeps both kinds in their area', () => {
    const closed = { type: 'business_day.closed', business_date: '2026-11-07' };
    expect(OwnerLogEntrySchema.safeParse(row(closed, 'hours_zones')).success).toBe(false);
    expect(OwnerLogEntrySchema.safeParse(row(closed, 'orders')).success).toBe(false);
  });
});

describe('ClosingClosedSchema', () => {
  const closed = { closed_at: '2026-11-07T21:00:00.000Z', closed_by_name: 'Inhaberin (erfunden)' };

  it('names the closing in effect, so the page can reopen exactly that one', () => {
    expect(ClosingClosedSchema.safeParse({ ...closed, closing_id: CLOSING_ID }).success).toBe(true);
    expect(ClosingClosedSchema.safeParse(closed).success).toBe(false);
    expect(ClosingClosedSchema.safeParse({ ...closed, closing_id: 'erster' }).success).toBe(false);
  });
});
