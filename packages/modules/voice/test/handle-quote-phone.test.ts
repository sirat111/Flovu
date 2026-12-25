import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import type {
  OrderCheckAnswer,
  OrderCheckReport,
  QuoteOrderArgs,
  SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { draftOfCall } from './helpers/quote-draft.js';

// Ruft jemand mit unterdrückter Nummer an und will geliefert haben, fragt der Server nach einer Rufnummer: sonst steht
// der Fahrer vor der falschen Tür und niemand kann anrufen. Ohne Angabe geht die Bestellung trotzdem hinaus, und der
// Gast hört das. Die übermittelte Nummer geht immer vor und wird nie vorgelesen. Erfundene Werte.

const TRANSMITTED = '+49 30 23125 441';
const RESTAURANT = '+49 30 23125 440';
const NAMED = '030 23125 442';
const NAMED_SPOKEN = 'Rufnummer 0 3 0 2 3 1 2 5 4 4 2';

const POSITION = {
  item_id: '11111111-1111-4111-8111-111111111111',
  variant_id: '22222222-2222-4222-8222-222222222222',
  quantity: 1,
} as const;
const DELIVERY = {
  order_type: 'delivery',
  items: [POSITION],
  contact_name: 'Testkund',
  delivery_address: { street: 'Erfundene Gasse', house_number: '12', postal_code: '99901' },
} as const;
const PICKUP = { order_type: 'pickup', items: [POSITION], contact_name: 'Testkund' } as const;

const LINES = [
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
];
const savedOf = (args: QuoteOrderArgs): Extract<SavedOrderQuoteCheck, { outcome: 'ok' }> => {
  const base = {
    outcome: 'ok',
    next_step: 'proceed',
    quote_id: '33333333-3333-4333-8333-333333333333',
    lines: LINES,
    subtotal_cents: 900,
    promised_minutes: 20,
  } as const;
  return args.order_type === 'delivery'
    ? { ...base, order_type: 'delivery', delivery_fee_cents: 0, total_cents: 900 }
    : { ...base, order_type: args.order_type, delivery_fee_cents: null, total_cents: 900 };
};

function unused(): never {
  throw new Error('not expected here');
}

// Ein Gespräch: Der Server merkt sich, wonach er schon gefragt hat.
function conversation(callerPhone: string | null) {
  const saved: QuoteOrderArgs[] = [];
  let savedPhone: string | null = null;
  const reports: OrderCheckReport[] = [];
  const repeats = createCallRepeats().of('tenant', 'call');
  const checks: OrderCheckPort = {
    checkMenuItem: async () => unused(),
    checkDeliveryAddress: async () => unused(),
    checkOpeningState: async () => unused(),
    findKnownCustomer: async () => unused(),
    expectsContactName: async () => true,
    isRestaurantPhone: async (phone) => phone === RESTAURANT,
    saveQuote: async (args, ctx, seal) => {
      saved.push(args);
      savedPhone = ctx.callerPhone;
      const check = savedOf(args);
      return seal(check, draftOfCall(args, ctx.callerPhone)) ? check : unused();
    },
    supersedeQuotes: async () => undefined,
    createOrder: async (_quoteId, _ctx, seal) => {
      const [args] = saved;
      if (args === undefined) return unused();
      const { quote_id, total_cents } = savedOf(args);
      const check = {
        outcome: 'total_changed',
        next_step: 'requote',
        quote_id,
        total_cents,
      } as const;
      // Der abgelegte Entwurf, mit der Nummer, mit der er abgelegt wurde.
      seal({ check, saved: savedOf(args), draft: draftOfCall(args, savedPhone) });
      return check;
    },
    openCallbackTicket: async () => unused(),
  };
  const call = async (name: string, args: unknown): Promise<OrderCheckAnswer> => {
    const answer = await handleFunctionCall(
      { name, args },
      { callId: 'call', now: new Date('2026-10-06T10:00:00.000Z'), callerPhone },
      {
        checks,
        report: (entry) => reports.push(entry),
        elapsedMs: () => 0,
        startedMs: 0,
        checkAnswer: checkAnswerBySchema,
        expired: () => false,
        repeats,
      },
    );
    return 'unavailable' in answer ? unused() : answer;
  };
  return { saved, reports, quote: (args: unknown) => call('quote_order', args), call };
}

const summaryOf = (answer: OrderCheckAnswer): string =>
  'summary' in answer && typeof answer.summary === 'string' ? answer.summary : unused();

const ASKED = { ok: true, result: { outcome: 'phone_missing', next_step: 'ask_phone' } };

describe('a delivery without a transmitted number', () => {
  it('asks for a number, before any quote is saved', async () => {
    const { quote, saved } = conversation(null);
    const answer = await quote(DELIVERY);
    expect(answer).toMatchObject(ASKED);
    expect(answer.say).toMatch(/Rufnummer.*\?$/);
    expect(saved).toEqual([]);
  });

  it('takes the number and reads it back digit by digit', async () => {
    const { quote, saved } = conversation(null);
    await quote(DELIVERY);
    const answer = await quote({ ...DELIVERY, contact_phone: NAMED });
    expect(saved).toMatchObject([{ contact_phone: NAMED }]);
    expect(summaryOf(answer)).toContain(NAMED_SPOKEN);
  });

  it('does not ask when the guest has named it unasked', async () => {
    const { quote } = conversation(null);
    expect(summaryOf(await quote({ ...DELIVERY, contact_phone: NAMED }))).toContain(NAMED_SPOKEN);
  });

  it.each([{}, { contact_phone: '' }, { contact_phone: '   ' }, { contact_phone: null }])(
    'goes on without a number after one question and says so (%j)',
    async (unspoken) => {
      const { quote, saved } = conversation(null);
      await quote(DELIVERY);
      const answer = await quote({ ...DELIVERY, ...unspoken });
      expect(saved).toHaveLength(1);
      expect(saved[0]).not.toHaveProperty('contact_phone');
      expect(summaryOf(answer)).toContain('ohne Rufnummer');
    },
  );

  it('asks once more after a number nobody can dial, then goes on without it', async () => {
    const { quote, saved } = conversation(null);
    const unusable = { ...DELIVERY, contact_phone: 'null drei null' };
    const first = await quote(DELIVERY);
    const second = await quote(unusable);
    expect(second).toMatchObject(ASKED);
    expect(second.say).not.toBe(first.say);
    expect(summaryOf(await quote(unusable))).toContain('ohne Rufnummer');
    expect(saved[0]).not.toHaveProperty('contact_phone');
  });

  it('asks for the name and the address first', async () => {
    const { quote } = conversation(null);
    expect(await quote({ ...DELIVERY, contact_name: '' })).toMatchObject({
      result: { outcome: 'name_missing' },
    });
    expect(await quote({ ...DELIVERY, delivery_address: { postal_code: '99901' } })).toMatchObject({
      result: { outcome: 'street_missing' },
    });
  });

  it('keeps saying it when the price has changed before the yes', async () => {
    const { quote, call } = conversation(null);
    await quote(DELIVERY);
    const { quote_id } = savedOf(DELIVERY);
    await quote(DELIVERY);
    expect(summaryOf(await call('create_order', { quote_id }))).toContain('ohne Rufnummer');
  });

  it('never reports the number', async () => {
    const { quote, reports } = conversation(null);
    await quote({ ...DELIVERY, contact_phone: NAMED });
    await quote({ ...DELIVERY, contact_phone: `${NAMED}\u0000` });
    expect(JSON.stringify(reports)).not.toContain('23125');
  });
});

// Ueber eine Rufumleitung kann statt der Nummer des Gastes die des Restaurants ankommen (Q104).
describe('a call that transmits the number of the restaurant itself', () => {
  it('counts as one without a number: asks, takes the named one and reads it back', async () => {
    const { quote, saved } = conversation(RESTAURANT);
    expect(await quote(DELIVERY)).toMatchObject(ASKED);
    const answer = await quote({ ...DELIVERY, contact_phone: NAMED });
    expect(saved).toMatchObject([{ contact_phone: NAMED }]);
    expect(summaryOf(answer)).toContain(NAMED_SPOKEN);
  });

  it('keeps saying it when the price has changed before the yes', async () => {
    const { quote, call } = conversation(RESTAURANT);
    await quote(DELIVERY);
    const { quote_id } = savedOf(DELIVERY);
    await quote(DELIVERY);
    expect(summaryOf(await call('create_order', { quote_id }))).toContain('ohne Rufnummer');
  });
});

describe('an order that needs no question for a number', () => {
  it('a pickup is not asked, and nothing is said about a number', async () => {
    const { quote, saved } = conversation(null);
    const answer = await quote(PICKUP);
    expect(saved).toHaveLength(1);
    expect(summaryOf(answer)).not.toContain('Rufnummer');
  });

  it('a pickup keeps the number the guest names unasked and reads it back', async () => {
    const { quote, saved } = conversation(null);
    const answer = await quote({ ...PICKUP, contact_phone: NAMED });
    expect(saved).toMatchObject([{ contact_phone: NAMED }]);
    expect(summaryOf(answer)).toContain(NAMED_SPOKEN);
  });

  it('a pickup asks once more after a number nobody can dial, then goes on without it', async () => {
    const { quote, saved } = conversation(null);
    const unusable = { ...PICKUP, contact_phone: 'null drei null' };
    expect(await quote(unusable)).toMatchObject(ASKED);
    expect(await quote(unusable)).toMatchObject(ASKED);
    expect(summaryOf(await quote(unusable))).toContain('ohne Rufnummer');
    expect(saved[0]).not.toHaveProperty('contact_phone');
  });

  it('a transmitted number is taken without a question and never read out', async () => {
    const { quote } = conversation(TRANSMITTED);
    for (const args of [DELIVERY, PICKUP, { ...DELIVERY, contact_phone: '030 23125 441' }]) {
      const answer = await quote(args);
      expect(summaryOf(answer)).not.toContain('Rufnummer');
      expect(JSON.stringify(answer).replace(/\D/g, '')).not.toContain('23125');
    }
  });

  it.each([DELIVERY, PICKUP])(
    'says that the transmitted number counts when the guest names another one (%j)',
    async (args) => {
      const { quote, saved } = conversation(TRANSMITTED);
      const answer = await quote({ ...args, contact_phone: NAMED });
      expect(saved[0]).not.toHaveProperty('contact_phone');
      expect(summaryOf(answer)).toContain('Rufnummer die, von der Sie anrufen');
      expect(JSON.stringify(answer).replace(/\D/g, '')).not.toContain('23125');
    },
  );
});
