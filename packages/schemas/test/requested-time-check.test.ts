import {
  CreateOrderCheckSchema,
  NextStepSchema,
  QuotedTermsSchema,
  QuoteOrderArgsSchema,
  RequestedDaySchema,
  RequestedTimeCheckSchema,
  SavedOrderQuoteCheckSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Wunschzeit am Telefon: Das Sprachmodell nennt nur ein Wort fuer den Tag und die Uhrzeit, wie der Gast sie sagt;
// ein Datum rechnet es nie. Was fehlt oder nicht geht, ist eine Rueckfrage nach der Zeit; weiter als eine Woche geht an
// einen Menschen. Erfundene Werte.

const PICKUP = {
  order_type: 'pickup',
  items: [
    {
      item_id: '11111111-1111-4111-8111-111111111111',
      variant_id: '22222222-2222-4222-8222-222222222222',
      quantity: 1,
    },
  ],
} as const;
const accepts = (extra: object): boolean =>
  QuoteOrderArgsSchema.safeParse({ ...PICKUP, ...extra }).success;

describe('the requested time in the arguments of quote_order', () => {
  it('takes a day from the closed list and a time as said, each on its own', () => {
    for (const requested_day of RequestedDaySchema.options) {
      expect(accepts({ requested_day, requested_time: '19:00' }), requested_day).toBe(true);
    }
    expect(accepts({ requested_day: 'freitag' })).toBe(true);
    expect(accepts({ requested_time: '19 Uhr' })).toBe(true);
    expect(accepts({})).toBe(true);
  });

  it('takes it for a delivery as well', () => {
    expect(
      QuoteOrderArgsSchema.safeParse({
        ...PICKUP,
        order_type: 'delivery',
        requested_day: 'today',
        requested_time: '19:00',
      }).success,
    ).toBe(true);
  });

  // „Uebermorgen“ hat ein eigenes Kennwort, damit die KI kein Datum und keinen Wochentag ausrechnen muss.
  it('takes the day after tomorrow by its key only, never as said or in another case', () => {
    expect(RequestedDaySchema.safeParse('day_after_tomorrow').success).toBe(true);
    expect(accepts({ requested_day: 'day_after_tomorrow', requested_time: '19:00' })).toBe(true);
    for (const requested_day of ['übermorgen', 'Day_After_Tomorrow']) {
      expect(accepts({ requested_day }), requested_day).toBe(false);
    }
  });

  it('rejects any other word for the day and every date', () => {
    for (const requested_day of ['Freitag in drei Wochen', '2026-12-02', 'friday', 5, '']) {
      expect(accepts({ requested_day }), String(requested_day)).toBe(false);
    }
    expect(accepts({ requested_date: '2026-12-02' })).toBe(false);
  });

  it('rejects a time that is no short line of text', () => {
    for (const requested_time of [
      19,
      { date: '2026-12-02', time: '19:00' },
      '1'.repeat(21),
      '19:00\u0007',
    ]) {
      expect(accepts({ requested_time }), JSON.stringify(requested_time)).toBe(false);
    }
  });
});

describe('the answers about a requested time', () => {
  const HOURS = [{ open: '17:00', close: '22:00' }];
  const QUESTIONS = [
    { outcome: 'day_missing', next_step: 'ask_time' },
    { outcome: 'time_missing', next_step: 'ask_time' },
    { outcome: 'time_past', next_step: 'ask_time' },
    { outcome: 'rest_day', next_step: 'ask_time', date: '2026-10-12', reason: 'urlaub' },
    { outcome: 'closed_at_time', next_step: 'ask_time', date: '2026-10-06', hours: HOURS },
  ] as const;

  it('are questions about the time, both for the check and for the quote', () => {
    expect(NextStepSchema.options).toContain('ask_time');
    for (const question of QUESTIONS) {
      expect(RequestedTimeCheckSchema.safeParse(question).success, question.outcome).toBe(true);
      expect(SavedOrderQuoteCheckSchema.safeParse(question).success, question.outcome).toBe(true);
      expect(
        SavedOrderQuoteCheckSchema.safeParse({ ...question, next_step: 'hand_to_human' }).success,
        question.outcome,
      ).toBe(false);
    }
    expect(
      SavedOrderQuoteCheckSchema.safeParse({ outcome: 'time_too_soon', next_step: 'ask_time' })
        .success,
    ).toBe(true);
  });

  it('names at least one opening window when the time lies outside of them', () => {
    expect(RequestedTimeCheckSchema.safeParse({ ...QUESTIONS[4], hours: [] }).success).toBe(false);
  });

  it('hands over what lies too far ahead, never as a question', () => {
    for (const schema of [RequestedTimeCheckSchema, SavedOrderQuoteCheckSchema]) {
      const tooFar = { outcome: 'preorder_too_far', next_step: 'hand_to_human' };
      expect(schema.safeParse(tooFar).success).toBe(true);
      expect(schema.safeParse({ ...tooFar, next_step: 'ask_time' }).success).toBe(false);
    }
  });
});

describe('the requested time after the order', () => {
  const ORDERED = { outcome: 'ordered', next_step: 'proceed', order_type: 'pickup' } as const;

  it('stands in the result next to the minutes, and is missing without one', () => {
    expect(
      CreateOrderCheckSchema.safeParse({
        ...ORDERED,
        quoted_minutes: null,
        requested_time: { date: '2026-10-13', time: '19:00' },
      }).success,
    ).toBe(true);
    expect(CreateOrderCheckSchema.safeParse({ ...ORDERED, quoted_minutes: 20 }).success).toBe(true);
    expect(
      CreateOrderCheckSchema.safeParse({ ...ORDERED, quoted_minutes: null, requested_time: null })
        .success,
    ).toBe(false);
  });

  it('never promises minutes and a requested time at once', () => {
    const both = {
      order_type: 'pickup',
      quoted_minutes: 20,
      requested_time: { date: '2026-10-13', time: '19:00' },
    };
    expect(CreateOrderCheckSchema.safeParse({ ...ORDERED, ...both }).success).toBe(false);
    expect(QuotedTermsSchema.safeParse(both).success).toBe(false);
    expect(QuotedTermsSchema.safeParse({ ...both, quoted_minutes: null }).success).toBe(true);
  });

  it('knows the refusal at short notice as a reason of its own', () => {
    expect(
      CreateOrderCheckSchema.safeParse({
        outcome: 'order_rejected',
        next_step: 'hand_to_human',
        reason: 'requested_time_too_soon',
      }).success,
    ).toBe(true);
  });
});
