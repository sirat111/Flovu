import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  MAX_SPOKEN_LENGTH,
  type OrderCheckAnswer,
  type OrderCheckReport,
  type QuoteOrderArgs,
  SavedOrderQuoteCheckSchema,
  type RequestedTime,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { draftOfCall } from './helpers/quote-draft.js';

// Die Wunschzeit im Gespraech: Tag und Uhrzeit gehen, wie der Gast sie sagt, an den Port; was fehlt oder nicht geht, ist
// eine Rueckfrage, die nennt, was stattdessen geht. Vor dem Ja und nach dem Anlegen hoert der Gast Tag, Datum und
// Uhrzeit, nie eine Dauer in Minuten. Erfundene Werte. 2026-10-06 ist ein Dienstag.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const PICKUP = {
  order_type: 'pickup',
  items: [
    {
      item_id: '11111111-1111-4111-8111-111111111111',
      variant_id: '22222222-2222-4222-8222-222222222222',
      quantity: 1,
    },
  ],
  contact_name: 'Testkund',
} as const;
const DELIVERY = {
  ...PICKUP,
  order_type: 'delivery',
  delivery_address: { street: 'Erfundene Gasse', house_number: '12', postal_code: '99901' },
} as const;
const FRIDAY: RequestedTime = { date: '2026-10-09', time: '19:00' };
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';

function savedOf(args: QuoteOrderArgs): Extract<SavedOrderQuoteCheck, { outcome: 'ok' }> {
  const base = {
    outcome: 'ok',
    next_step: 'proceed',
    quote_id: QUOTE_ID,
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
    total_cents: 900,
    promised_minutes: null,
  } as const;
  return args.order_type === 'delivery'
    ? { ...base, order_type: 'delivery', delivery_fee_cents: 0 }
    : { ...base, order_type: args.order_type, delivery_fee_cents: null };
}

function unused(): never {
  throw new Error('not expected here');
}

// `reply`: was der Server zur Wunschzeit sagt, statt ein Angebot abzulegen; sonst das Angebot auf `FRIDAY`.
function conversation(reply?: SavedOrderQuoteCheck) {
  const seen: QuoteOrderArgs[] = [];
  const reports: OrderCheckReport[] = [];
  const repeats = createCallRepeats().of('tenant', 'call');
  const checks: OrderCheckPort = {
    checkMenuItem: async () => unused(),
    checkDeliveryAddress: async () => unused(),
    checkOpeningState: async () => unused(),
    findKnownCustomer: async () => unused(),
    expectsContactName: async () => true,
    isRestaurantPhone: async () => false,
    saveQuote: async (args, ctx, seal) => {
      seen.push(args);
      if (reply !== undefined) return reply;
      const check = savedOf(args);
      const draft = { ...draftOfCall(args, ctx.callerPhone), requested_time: FRIDAY };
      return seal(check, draft) ? check : unused();
    },
    supersedeQuotes: async () => undefined,
    createOrder: async (_quoteId, _ctx, seal) => {
      const order_type = seen[0]?.order_type ?? unused();
      const check = {
        outcome: 'ordered',
        next_step: 'proceed',
        order_type,
        quoted_minutes: null,
        requested_time: FRIDAY,
      } as const;
      seal({ check });
      return check;
    },
    openCallbackTicket: async () => unused(),
  };
  const call = async (name: string, args: unknown): Promise<OrderCheckAnswer> => {
    const answer = await handleFunctionCall(
      { name, args },
      { callId: 'call', now: NOW, callerPhone: '+49 30 23125 451' },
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
  return { seen, reports, call, quote: (args: unknown) => call('quote_order', args) };
}

const summaryOf = (answer: OrderCheckAnswer): string =>
  'summary' in answer && typeof answer.summary === 'string' ? answer.summary : unused();

describe('a requested time in quote_order', () => {
  it('reaches the server as the guest said it', async () => {
    const { quote, seen } = conversation();
    await quote({ ...PICKUP, requested_day: 'freitag', requested_time: '19 Uhr' });
    expect(seen).toMatchObject([{ requested_day: 'freitag', requested_time: '19 Uhr' }]);
  });

  it.each(['', '   ', null])('counts %j as not said', async (empty) => {
    const { quote, seen } = conversation();
    const answer = await quote({ ...PICKUP, requested_day: empty, requested_time: empty });
    expect(answer.ok).toBe(true);
    expect(seen[0]).not.toHaveProperty('requested_day');
    expect(seen[0]).not.toHaveProperty('requested_time');
  });

  it('comes back for correction when the day is no word of the list', async () => {
    const { quote, seen } = conversation();
    const answer = await quote({ ...PICKUP, requested_day: '2026-10-09', requested_time: '19:00' });
    expect(answer).toMatchObject({ ok: false, error: 'invalid_arguments' });
    expect(seen).toEqual([]);
  });

  it('asks for the name before anything about the time', async () => {
    const { quote, seen } = conversation({ outcome: 'time_missing', next_step: 'ask_time' });
    const { contact_name: _name, ...nameless } = PICKUP;
    const answer = await quote({ ...nameless, requested_day: 'freitag' });
    expect(answer).toMatchObject({ result: { outcome: 'name_missing' } });
    expect(seen).toEqual([]);
  });
});

describe('the read-back and the closing sentence of a pre-order', () => {
  it('name weekday, date and time instead of minutes, for a pickup', async () => {
    const { quote, call } = conversation();
    const summary = summaryOf(
      await quote({ ...PICKUP, requested_day: 'freitag', requested_time: '19:00' }),
    );
    expect(summary).toMatch(
      /, als Vorbestellung zur Abholung am Freitag, dem neunten Oktober, um 19:00 Uhr\.$/,
    );
    expect(summary).not.toContain('Minuten');
    const closing = await call('create_order', { quote_id: QUOTE_ID });
    expect(closing.say).toBe(
      'Vielen Dank, Ihre Bestellung ist aufgenommen. Sie ist am Freitag, dem neunten Oktober, um 19:00 Uhr abholbereit.',
    );
  });

  it('name them for a delivery as well', async () => {
    const { quote, call } = conversation();
    const summary = summaryOf(
      await quote({ ...DELIVERY, requested_day: 'freitag', requested_time: '19:00' }),
    );
    expect(summary).toMatch(
      /, als Vorbestellung zur Lieferung am Freitag, dem neunten Oktober, um 19:00 Uhr\.$/,
    );
    const closing = await call('create_order', { quote_id: QUOTE_ID });
    expect(closing.say).toBe(
      'Vielen Dank, Ihre Bestellung ist aufgenommen. Wir liefern am Freitag, dem neunten Oktober, um 19:00 Uhr.',
    );
  });
});

describe('what the caller hears when the requested time does not work', () => {
  const HOURS = [
    { open: '11:00', close: '14:00' },
    { open: '17:00', close: '22:00' },
  ];
  const restDay = (reason: 'ruhetag' | 'urlaub' | 'feiertag') =>
    ({ outcome: 'rest_day', next_step: 'ask_time', date: '2026-10-12', reason }) as const;

  const QUESTIONS: readonly SavedOrderQuoteCheck[] = [
    { outcome: 'day_missing', next_step: 'ask_time' },
    { outcome: 'time_missing', next_step: 'ask_time' },
    { outcome: 'time_past', next_step: 'ask_time' },
    { outcome: 'time_too_soon', next_step: 'ask_time' },
    restDay('ruhetag'),
    restDay('urlaub'),
    restDay('feiertag'),
    { outcome: 'closed_at_time', next_step: 'ask_time', date: '2026-10-09', hours: HOURS },
  ];

  it.each<[SavedOrderQuoteCheck, RegExp]>([
    [{ outcome: 'day_missing', next_step: 'ask_time' }, /^An welchem Tag .*\?$/],
    [{ outcome: 'time_missing', next_step: 'ask_time' }, /^Um welche Uhrzeit .*\?$/],
    [{ outcome: 'time_past', next_step: 'ask_time' }, /vorbei.*\?$/],
    [
      { outcome: 'time_too_soon', next_step: 'ask_time' },
      /^So kurzfristig geht das nicht als Vorbestellung\. Möchten Sie die Bestellung so schnell wie möglich oder zu einer späteren Uhrzeit\?$/,
    ],
    [
      restDay('ruhetag'),
      /^Am Montag, dem zwölften Oktober, haben wir Ruhetag\. Welcher Tag passt Ihnen stattdessen\?$/,
    ],
    [restDay('urlaub'), /haben wir Urlaub\. Welcher Tag passt Ihnen stattdessen\?$/],
    [restDay('feiertag'), /Feiertag.*geschlossen\. Welcher Tag passt Ihnen stattdessen\?$/],
    [
      { outcome: 'closed_at_time', next_step: 'ask_time', date: '2026-10-09', hours: HOURS },
      /^Am Freitag, dem neunten Oktober, haben wir von 11:00 bis 14:00 Uhr und von 17:00 bis 22:00 Uhr geöffnet\. .*\?$/,
    ],
  ])('asks with what is possible: %j', async (reply, sentence) => {
    const { quote, reports } = conversation(reply);
    const answer = await quote({ ...PICKUP, requested_day: 'freitag', requested_time: '15:00' });
    expect(answer).toMatchObject({ ok: true, result: reply });
    expect(answer).not.toHaveProperty('next_step');
    expect(answer.say).toMatch(sentence);
    expect(answer.say.length).toBeLessThanOrEqual(MAX_SPOKEN_LENGTH);
    expect(reports).toMatchObject([{ tool: 'quote_order', outcome: reply.outcome }]);
  });

  // Auf ein blosses „Ja“ kaeme dieselbe Rueckfrage noch einmal, bis der Server uebergibt. Darum fragt jede Rueckfrage zur
  // Zeit offen nach Tag oder Uhrzeit, oder sie nennt mindestens zwei Moeglichkeiten.
  it('never asks about the time in a way a bare yes would answer', async () => {
    const askingForTime = SavedOrderQuoteCheckSchema.options.flatMap((option) =>
      'options' in option
        ? []
        : option.shape.next_step.value === 'ask_time'
          ? [option.shape.outcome.value]
          : [],
    );
    expect(new Set(QUESTIONS.map((question) => question.outcome))).toEqual(new Set(askingForTime));
    const openQuestion = /^(?:\p{L}+\s)?(?:wann|welche\p{L}*|wie|was|wo)\s/iu;
    for (const reply of QUESTIONS) {
      const { quote } = conversation(reply);
      const { say } = await quote({ ...PICKUP, requested_day: 'freitag', requested_time: '15:00' });
      const question = say.split(/(?<=[.!?])\s+/u).at(-1) ?? '';
      expect(question, say).toMatch(/\?$/);
      expect(say).not.toContain('Möchten Sie einen anderen Tag?');
      expect(openQuestion.test(question) || / oder /u.test(question), say).toBe(true);
    }
  });

  it('stays short on a day with many opening windows', async () => {
    const hours = Array.from({ length: 8 }, (_, i) => ({
      open: `${String(8 + i * 2).padStart(2, '0')}:00`,
      close: `${String(9 + i * 2).padStart(2, '0')}:00`,
    }));
    const { quote } = conversation({
      outcome: 'closed_at_time',
      next_step: 'ask_time',
      date: '2026-10-09',
      hours,
    });
    const { say } = await quote({ ...PICKUP, requested_day: 'freitag', requested_time: '15:00' });
    expect(say.length).toBeLessThanOrEqual(MAX_SPOKEN_LENGTH);
    expect(say).toMatch(/geschlossen\. .*\?$/);
  });

  it('hands over what lies further ahead than a week', async () => {
    const { quote } = conversation({ outcome: 'preorder_too_far', next_step: 'hand_to_human' });
    const answer = await quote({ ...PICKUP, requested_day: 'later' });
    expect(answer).toMatchObject({
      ok: true,
      result: { outcome: 'preorder_too_far' },
      next_step: 'hand_to_human',
    });
    expect(answer.say).toContain('im Voraus');
  });

  it('hands over instead of asking the same a third time', async () => {
    const { quote } = conversation({ outcome: 'time_missing', next_step: 'ask_time' });
    const args = { ...PICKUP, requested_day: 'freitag' };
    expect(await quote(args)).toMatchObject({ result: { next_step: 'ask_time' } });
    expect(await quote(args)).toMatchObject({ result: { next_step: 'ask_time' } });
    expect(await quote(args)).toMatchObject({ ok: false, next_step: 'hand_to_human' });
  });
});
