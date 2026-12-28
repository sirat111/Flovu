import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  type CheckCallContext,
  type EscalationRequest,
  type OrderCallPending,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  CALLBACK_REASONS,
  OrderCheckAnswerSchema,
  OrderCheckReportSchema,
  type OrderCheckAnswer,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// `escalate_to_human` (ADR 0074): Die KI uebergibt an einen Menschen und legt vorher einen Rueckruf-Zettel an. Was sie
// schickt, ist Benutzereingabe, aber ein Fehler darin kostet nie den Zettel: Ein unbekannter Grund wird `other`,
// Unlesbares faellt weg, und die Meldung sagt, dass etwas fehlt. Die Antwort nennt nur, ob es eine Rueckrufnummer gibt.
// Konnte der Zettel nicht sicher entstehen, gibt es keine Antwort, sondern einen neuen Versuch. Kern durch ein
// Testdoppel ersetzt, erfundene Werte.

const PHONE = '+49 30 23125 741';
const SPOKEN_PHONE = '030 23125 742';
const NAME = 'Testkund Zettel';
const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const CTX: CheckCallContext = {
  callId: 'call_test_0741',
  now: new Date('2026-12-01T10:00:00.000Z'),
  callerPhone: PHONE,
};

interface Run {
  readonly answer: OrderCheckAnswer | OrderCallPending;
  readonly requests: EscalationRequest[];
  readonly reports: OrderCheckReport[];
  readonly errors: unknown[];
}

const OPENED: OrderCheckPort['openCallbackTicket'] = async () => ({
  outcome: 'ticket_opened',
  has_callback_number: true,
  created: true,
  number_added: false,
  resolved: false,
  dropped_count: 0,
});

async function escalate(
  args: unknown,
  open: OrderCheckPort['openCallbackTicket'] = OPENED,
): Promise<Run> {
  const requests: EscalationRequest[] = [];
  const reports: OrderCheckReport[] = [];
  const errors: unknown[] = [];
  const refuse = async (): Promise<never> => {
    throw new Error('not expected here');
  };
  const answer = await handleFunctionCall({ name: 'escalate_to_human', args }, CTX, {
    checks: {
      checkMenuItem: refuse,
      isRestaurantPhone: refuse,
      expectsContactName: refuse,
      checkDeliveryAddress: refuse,
      checkOpeningState: refuse,
      findKnownCustomer: refuse,
      saveQuote: refuse,
      supersedeQuotes: refuse,
      createOrder: refuse,
      openCallbackTicket: (request, ctx) => {
        requests.push(request);
        return open(request, ctx);
      },
    },
    report: (entry, error) => {
      reports.push(entry);
      errors.push(error);
    },
    elapsedMs: () => 5,
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats: createCallRepeats().of('tenant', 'call'),
  });
  for (const entry of reports) expect(OrderCheckReportSchema.safeParse(entry).success).toBe(true);
  return { answer, requests, reports, errors };
}

describe('escalate_to_human', () => {
  it.each(CALLBACK_REASONS)('passes the reason %s on', async (reason) => {
    const run = await escalate({ reason, quote_id: '' });
    expect(run.requests).toEqual([{ reason }]);
    expect(run.reports).toEqual([
      { tool: 'escalate_to_human', outcome: 'ticket_opened', ms: 5, call_id: CTX.callId },
    ]);
  });

  it.each([
    [true, 'ja'],
    [false, 'nein'],
  ] as const)('answers only whether there is a callback number (%s)', async (hasNumber, spoken) => {
    const run = await escalate({ reason: 'complaint' }, async () => ({
      outcome: 'ticket_opened',
      has_callback_number: hasNumber,
      created: true,
      number_added: false,
      resolved: false,
      dropped_count: 0,
    }));
    expect(OrderCheckAnswerSchema.safeParse(run.answer).success).toBe(true);
    expect(run.answer).toEqual({
      ok: true,
      tool: 'escalate_to_human',
      result: { outcome: 'ticket_opened', next_step: 'proceed', has_callback_number: spoken },
      say: '',
    });
  });

  it('keeps what was taken down so far, as IDs, name and address', async () => {
    const run = await escalate({
      reason: 'allergy',
      callback_phone: SPOKEN_PHONE,
      quote_id: '77777777-7777-4777-8777-777777777777',
      draft: {
        order_type: 'delivery',
        items: [{ item_id: ITEM, variant_id: VARIANT, quantity: 2 }],
        contact_name: ` ${NAME}. `,
        delivery_address: { street: 'Erfundene Gasse', house_number: '', postal_code: '99981' },
      },
    });
    expect(run.requests).toEqual([
      {
        reason: 'allergy',
        callback_phone: SPOKEN_PHONE,
        draft: {
          order_type: 'delivery',
          items: [{ item_id: ITEM, variant_id: VARIANT, quantity: 2 }],
          contact_name: NAME,
          delivery_address: { street: 'Erfundene Gasse', postal_code: '99981' },
        },
      },
    ]);
    expect(run.reports[0]).not.toHaveProperty('flag');
    for (const value of [SPOKEN_PHONE, NAME, 'Gasse', ITEM, 'allergy']) {
      expect(JSON.stringify(run.reports)).not.toContain(value);
      expect(JSON.stringify(run.answer)).not.toContain(value);
    }
  });

  it.each([
    ['no arguments', undefined, { reason: 'other' }],
    ['arguments that are no object', 'bitte Rueckruf', { reason: 'other' }],
    ['a free-text reason', { reason: 'Gast ist krank (erfunden)' }, { reason: 'other' }],
    ['no reason', {}, { reason: 'other' }],
    ['a draft that is text', { reason: 'other', draft: 'Pizza' }, { reason: 'other' }],
    [
      'a phone number that is no text',
      { reason: 'other', callback_phone: 49 },
      { reason: 'other' },
    ],
    [
      'a phone number with free text',
      { reason: 'other', callback_phone: `${SPOKEN_PHONE}, Nussallergie (erfunden)` },
      { reason: 'other' },
    ],
    [
      'a phone number in words',
      { reason: 'other', callback_phone: 'null drei null' },
      { reason: 'other' },
    ],
    ['half a phone number', { reason: 'other', callback_phone: '0176 3' }, { reason: 'other' }],
    [
      'an unknown field with content',
      { reason: 'other', phone: SPOKEN_PHONE },
      { reason: 'other' },
    ],
    [
      'unreadable parts of a draft',
      {
        reason: 'technical',
        draft: {
          order_type: 'dine_in',
          items: [
            { item_id: 'Pizza', quantity: 1 },
            { item_id: ITEM, variant_id: VARIANT, quantity: 1 },
          ],
          delivery_address: { street: 7, postal_code: '99981' },
        },
      },
      {
        reason: 'technical',
        draft: {
          items: [{ item_id: ITEM, variant_id: VARIANT, quantity: 1 }],
          delivery_address: { postal_code: '99981' },
        },
      },
    ],
  ])('%s still opens a ticket and is flagged', async (_label, args, request) => {
    const run = await escalate(args);
    expect(run.answer).toMatchObject({ ok: true, tool: 'escalate_to_human' });
    expect(run.requests).toEqual([{ ...request, incomplete: true }]);
    expect(run.reports).toEqual([
      expect.objectContaining({ outcome: 'ticket_opened', flag: 'ticket_incomplete' }),
    ]);
  });

  it('empty and null fields are not spoken, not unreadable', async () => {
    const run = await escalate({
      reason: 'other',
      callback_phone: '',
      draft: { contact_name: null, items: [], delivery_address: { street: ' ' } },
    });
    expect(run.requests).toEqual([{ reason: 'other' }]);
    expect(run.reports[0]).not.toHaveProperty('flag');
  });

  it('a special wish at a dish is not taken over, and that is flagged', async () => {
    const item = { item_id: ITEM, variant_id: VARIANT, quantity: 1 };
    const run = await escalate({
      reason: 'other',
      draft: { items: [{ ...item, note: 'ohne Nuesse (erfunden)' }] },
    });
    expect(run.requests).toEqual([{ reason: 'other', draft: { items: [item] }, incomplete: true }]);
    expect(run.reports[0]).toMatchObject({ flag: 'ticket_incomplete' });
  });

  it('IDs the menu does not know are flagged', async () => {
    const run = await escalate({ reason: 'other' }, async () => ({
      outcome: 'ticket_opened',
      has_callback_number: true,
      created: true,
      number_added: false,
      resolved: false,
      dropped_count: 1,
    }));
    expect(run.reports[0]).toMatchObject({ outcome: 'ticket_opened', flag: 'ticket_incomplete' });
  });

  it('a repeated call says that its details did not come onto the ticket', async () => {
    const run = await escalate({ reason: 'other', callback_phone: SPOKEN_PHONE }, async () => ({
      outcome: 'ticket_opened',
      has_callback_number: false,
      created: false,
      number_added: false,
      resolved: false,
      dropped_count: 0,
    }));
    expect(run.answer).toMatchObject({ result: { has_callback_number: 'nein' } });
    expect(run.reports[0]).toMatchObject({ flag: 'ticket_repeated' });
  });

  // Auf der offenen Liste steht dann nichts mehr: Die KI darf keinen Rueckruf zusagen, auch wenn eine Nummer da ist.
  it('a repeated call after a person resolved the ticket promises no callback and is flagged', async () => {
    const run = await escalate({ reason: 'other' }, async () => ({
      outcome: 'ticket_opened',
      has_callback_number: true,
      created: false,
      number_added: false,
      resolved: true,
      dropped_count: 0,
    }));
    expect(run.answer).toEqual({
      ok: true,
      tool: 'escalate_to_human',
      result: { outcome: 'ticket_opened', next_step: 'proceed', has_callback_number: 'nein' },
      say: '',
    });
    expect(run.reports[0]).toMatchObject({ flag: 'ticket_already_resolved' });
  });

  it('a repeated call that brought the missing number says so', async () => {
    const run = await escalate({ reason: 'other', callback_phone: SPOKEN_PHONE }, async () => ({
      outcome: 'ticket_opened',
      has_callback_number: true,
      created: false,
      number_added: true,
      resolved: false,
      dropped_count: 0,
    }));
    expect(run.answer).toMatchObject({ result: { has_callback_number: 'ja' } });
    expect(run.reports[0]).toMatchObject({ flag: 'ticket_number_added' });
  });

  it.each(['.', ' '])(
    'a very long run of %j in the name does not hold up the server',
    async (run) => {
      const before = process.cpuUsage().user;
      const result = await escalate({
        reason: 'other',
        draft: { contact_name: `a${run.repeat(200_000)}a` },
      });
      // Mikrosekunden; eine Pruefung mit quadratischem Aufwand braucht hier viele Sekunden.
      expect(process.cpuUsage().user - before).toBeLessThan(2_000_000);
      expect(result.requests).toEqual([{ reason: 'other', incomplete: true }]);
    },
  );

  it('a busy call has no answer, so that the provider tries again', async () => {
    const run = await escalate({ reason: 'other' }, async () => ({
      unavailable: 'conversation_busy',
    }));
    expect(run.answer).toEqual({ unavailable: 'conversation_busy' });
    expect(run.reports).toEqual([expect.objectContaining({ outcome: 'ticket_unavailable' })]);
  });

  it('an unexpected failure has no answer either, and its error goes to the report without its text', async () => {
    const error = new TypeError(`kaputt bei ${PHONE}`);
    const run = await escalate({ reason: 'other' }, async () => {
      throw error;
    });
    expect(run.answer).toEqual({ unavailable: 'failed' });
    expect(run.reports).toEqual([
      expect.objectContaining({ outcome: 'ticket_unavailable', error_class: 'TypeError' }),
    ]);
    expect(run.errors).toEqual([error]);
    expect(JSON.stringify(run.reports)).not.toContain('23125');
  });

  it('the call of another restaurant is handed over without a ticket', async () => {
    const run = await escalate({ reason: 'other' }, async () => ({ unavailable: 'foreign_call' }));
    expect(run.answer).toMatchObject({
      ok: false,
      tool: 'escalate_to_human',
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
    expect(run.reports).toEqual([
      expect.objectContaining({ outcome: 'check_failed', error_class: 'foreign_call' }),
    ]);
  });
});
