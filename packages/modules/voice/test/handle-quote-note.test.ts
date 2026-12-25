import { expectsContactName } from '@fluvo/core';
import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  MAX_SPOKEN_NOTE_LENGTH,
  QuoteOrderArgsSchema,
  type OrderCheckAnswer,
  type QuoteOrderArgs,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { draftOfCall } from './helpers/quote-draft.js';

// Ein Sonderwunsch, der nichts kostet, geht als Notiz mit: Der Gast hört ihn in der Zusammenfassung, die Küche liest ihn
// auf dem Bon. Eine Wunschzeit nimmt das Angebot nicht an. Erfundene Werte.

const POSITION = {
  item_id: '11111111-1111-4111-8111-111111111111',
  variant_id: '22222222-2222-4222-8222-222222222222',
  quantity: 1,
} as const;
const PICKUP = { order_type: 'pickup', items: [POSITION], contact_name: 'Testkund' } as const;
const NOTE = 'bitte in Stücke schneiden';

const SAVED: SavedOrderQuoteCheck = {
  outcome: 'ok',
  next_step: 'proceed',
  order_type: 'pickup',
  quote_id: '33333333-3333-4333-8333-333333333333',
  lines: [
    {
      item_index: 0,
      item_name: 'Pizza Probe (erfunden)',
      variant_name: null,
      quantity: 1,
      line_total_cents: 900,
      choice_names: [],
      option_names: [],
      removed_names: [],
    },
  ],
  subtotal_cents: 900,
  delivery_fee_cents: null,
  total_cents: 900,
  promised_minutes: 20,
};

function unused(): never {
  throw new Error('not expected here');
}

async function quote(
  args: unknown,
): Promise<{ readonly answer: OrderCheckAnswer; readonly saved: readonly QuoteOrderArgs[] }> {
  const saved: QuoteOrderArgs[] = [];
  const checks: OrderCheckPort = {
    checkMenuItem: async () => unused(),
    checkDeliveryAddress: async () => unused(),
    checkOpeningState: async () => unused(),
    findKnownCustomer: async () => unused(),
    isRestaurantPhone: async () => false,
    expectsContactName: async (orderType) => expectsContactName(orderType, false),
    saveQuote: async (given, _ctx, seal) => {
      saved.push(given);
      if (SAVED.outcome !== 'ok') return unused();
      return seal(SAVED, draftOfCall(given)) ? SAVED : { unavailable: 'not_sealed' };
    },
    supersedeQuotes: async () => undefined,
    createOrder: async () => unused(),
    openCallbackTicket: async () => unused(),
  };
  const answer = await handleFunctionCall(
    { name: 'quote_order', args },
    {
      callId: 'call',
      now: new Date('2026-10-06T10:00:00.000Z'),
      callerPhone: '+49 30 23125 431',
    },
    {
      checks,
      report: () => undefined,
      elapsedMs: () => 0,
      startedMs: 0,
      checkAnswer: checkAnswerBySchema,
      expired: () => false,
      repeats: createCallRepeats().of('tenant', 'call'),
    },
  );
  if ('unavailable' in answer) return unused();
  return { answer, saved };
}

describe('a wish of the guest as a note', () => {
  it('reaches the quote and is read back before the yes', async () => {
    const { answer, saved } = await quote({ ...PICKUP, note: NOTE });
    expect(saved).toMatchObject([{ note: NOTE }]);
    expect(answer).toMatchObject({ ok: true });
    expect('summary' in answer ? answer.summary : '').toContain(`Notiz: ${NOTE}`);
  });

  it.each(['', '   ', null])('%j counts as no note', async (note) => {
    const { answer, saved } = await quote({ ...PICKUP, note });
    expect(saved).toHaveLength(1);
    expect(saved[0]).not.toHaveProperty('note');
    expect('summary' in answer ? answer.summary : '').not.toContain('Notiz');
  });

  it('comes back for correction when it is too long, never cut', async () => {
    const { answer, saved } = await quote({
      ...PICKUP,
      note: 'x'.repeat(MAX_SPOKEN_NOTE_LENGTH + 1),
    });
    expect(saved).toEqual([]);
    expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
  });

  it('exists once per order, not per dish', () => {
    const perDish = { ...PICKUP, items: [{ ...POSITION, note: NOTE }] };
    expect(QuoteOrderArgsSchema.safeParse(perDish).success).toBe(false);
  });
});

describe('a desired time', () => {
  it('is no argument of the quote', async () => {
    const { answer } = await quote({ ...PICKUP, requested_time: '19:00' });
    expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
  });
});
