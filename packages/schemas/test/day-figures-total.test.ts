import { describe, expect, it } from 'vitest';
import { BusinessDayClosingResponseSchema, DaySummaryResponseSchema } from '@fluvo/schemas';

// Die Summe laut Bons gehört zu den Tageszahlen von Übersicht und Tagesabschluss (ADR 0033: nur Anzeige). Sie ist
// eine Ganzzahl in Cent und nie negativ; eine Antwort ohne sie ist unvollständig. Erfundene Testdaten.

const COUNTS = { orders: 3, open: 1, cancelled: 1, ended_unpaid: 0 };

const SUMMARY = {
  business_date: '2026-10-06',
  counts: COUNTS,
  completed_total_cents: 2450,
  opening: { open: true, open_until: '22:00' },
  unclosed_earlier: null,
  incomplete: { orders: [], truncated: false, unchecked: [] },
};

const CLOSING = {
  business_date: '2026-10-06',
  is_today: true,
  closed: null,
  open_until: '22:00',
  open_orders: [],
  open_orders_truncated: false,
  counts: COUNTS,
  completed_total_cents: 2450,
  by_person: [],
  unclosed_earlier: null,
  incomplete: { orders: [], truncated: false, unchecked: [] },
};

const RESPONSES = [
  ['DaySummaryResponseSchema', DaySummaryResponseSchema, SUMMARY],
  ['BusinessDayClosingResponseSchema', BusinessDayClosingResponseSchema, CLOSING],
] as const;

describe.each(RESPONSES)('%s: completed total', (_name, schema, valid) => {
  it('accepts a whole number of cents', () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it('accepts 0 for a day without completed orders', () => {
    expect(schema.safeParse({ ...valid, completed_total_cents: 0 }).success).toBe(true);
  });

  it('rejects a response without the total', () => {
    const { completed_total_cents: _omitted, ...rest } = valid;
    expect(schema.safeParse(rest).success).toBe(false);
  });

  it.each([-1, 12.5, '2450', null])('rejects %s as total', (value) => {
    expect(schema.safeParse({ ...valid, completed_total_cents: value }).success).toBe(false);
  });
});

describe('BusinessDayClosingResponseSchema: open until', () => {
  it('accepts a time of day, and null when not open', () => {
    for (const open_until of ['22:00', '02:00', null]) {
      expect(BusinessDayClosingResponseSchema.safeParse({ ...CLOSING, open_until }).success).toBe(
        true,
      );
    }
  });

  it('rejects anything else, also a response without it', () => {
    const { open_until: _omitted, ...rest } = CLOSING;
    expect(BusinessDayClosingResponseSchema.safeParse(rest).success).toBe(false);
    expect(
      BusinessDayClosingResponseSchema.safeParse({ ...CLOSING, open_until: '22 Uhr' }).success,
    ).toBe(false);
  });
});
