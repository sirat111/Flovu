import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  type CheckCallContext,
  type CheckCallDeps,
  type OrderCallPending,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  OrderCheckAnswerSchema,
  OrderCheckReportSchema,
  type CreateOrderCheck,
  type OrderCheckAnswer,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// `create_order` nach dem Ja (ADR 0070 Punkt 3): Die KI nennt nur die Nummer des Angebots. Alles andere in den
// Argumenten — eine Summe, ein Schluessel, eine Gespraechs-Kennung — ist ein Fehler der KI: Sie berichtigt ihren Aufruf
// (`invalid_arguments`, `retry_call`), dem Anrufer ist nichts zu sagen, und angelegt wird nichts. Weder Antwort noch
// Meldung nennen den abgelehnten Wert. Der Kern ist durch ein Testdoppel ersetzt, das jeden Zugriff mitschreibt.
// Erfundene, erkennbar unechte Werte.

const QUOTE_ID = '77777777-7777-4777-8777-777777777777';
const OTHER_ID = '88888888-8888-4888-8888-888888888888';
const PHONE = '+49 30 23125 421';
const CALL_ID = 'call_test_0421';
const NOW = new Date('2026-12-01T10:00:00.000Z');
const CTX: CheckCallContext = { callId: CALL_ID, now: NOW, callerPhone: PHONE };

interface Recorder {
  readonly deps: CheckCallDeps;
  readonly reports: OrderCheckReport[];
  // Das Fehlerobjekt, das der Handler zur Meldung reicht, je Meldung (`undefined` ohne Fehler).
  readonly errors: unknown[];
  readonly touched: string[];
}

// Jeder Zugriff auf den Kern wird mitgeschrieben und scheitert: Ungueltige Argumente duerfen nichts anlegen. `createOrder`
// ersetzt das Anlegen, wo ein Test es braucht.
function recorder(createOrder?: OrderCheckPort['createOrder']): Recorder {
  const reports: OrderCheckReport[] = [];
  const errors: unknown[] = [];
  const touched: string[] = [];
  const refuse = (name: string) => async (): Promise<never> => {
    touched.push(name);
    throw new Error(`${name} not expected here`);
  };
  const checks: OrderCheckPort = {
    checkMenuItem: refuse('checkMenuItem'),
    isRestaurantPhone: refuse('isRestaurantPhone'),
    expectsContactName: refuse('expectsContactName'),
    checkDeliveryAddress: refuse('checkDeliveryAddress'),
    checkOpeningState: refuse('checkOpeningState'),
    findKnownCustomer: refuse('findKnownCustomer'),
    saveQuote: refuse('saveQuote'),
    openCallbackTicket: refuse('openCallbackTicket'),
    supersedeQuotes: async () => {
      touched.push('supersedeQuotes');
      return undefined;
    },
    createOrder: createOrder ?? refuse('createOrder'),
  };
  let clock = 1000;
  return {
    deps: {
      checks,
      report: (entry, error) => {
        reports.push(entry);
        errors.push(error);
      },
      elapsedMs: () => (clock += 5),
      startedMs: 1000,
      checkAnswer: checkAnswerBySchema,
      expired: () => false,
      repeats: createCallRepeats().of('tenant', 'call'),
    },
    reports,
    errors,
    touched,
  };
}

function handled(args: unknown, rec: Recorder): Promise<OrderCheckAnswer | OrderCallPending> {
  return handleFunctionCall({ name: 'create_order', args }, CTX, rec.deps);
}

async function create(args: unknown, rec: Recorder): Promise<OrderCheckAnswer> {
  const answer = await handled(args, rec);
  if ('unavailable' in answer) throw new Error('expected an answer');
  return answer;
}

function expectRetry(answer: OrderCheckAnswer, rec: Recorder, label: string): void {
  expect(OrderCheckAnswerSchema.safeParse(answer).success, label).toBe(true);
  expect(answer).toMatchObject({
    ok: false,
    tool: 'create_order',
    error: 'invalid_arguments',
    next_step: 'retry_call',
    say: '',
  });
  expect(rec.reports).toHaveLength(1);
  expect(OrderCheckReportSchema.safeParse(rec.reports[0]).success).toBe(true);
  expect(rec.reports[0]).toEqual({
    tool: 'create_order',
    outcome: 'invalid_arguments',
    ms: expect.any(Number),
    call_id: CALL_ID,
    invalid_fields: expect.any(Array),
  });
  // Angelegt oder gerechnet wird nichts.
  expect(rec.touched.filter((name) => name !== 'supersedeQuotes')).toEqual([]);
}

describe('create_order rejects every argument but the number of the quote', () => {
  it.each([
    ['expected_total_cents', 2398],
    ['idempotency_key', `quote:${OTHER_ID}`],
    ['conversation_ref', OTHER_ID],
    ['total_cents', 2399],
    ['contact_phone', '+49 30 23125 422'],
    ['actor', 'voice'],
  ] as const)(
    '%s next to the number is invalid_arguments without the value',
    async (field, value) => {
      const rec = recorder();
      const answer = await create({ quote_id: QUOTE_ID, [field]: value }, rec);

      expectRetry(answer, rec, field);
      if (answer.ok || answer.error !== 'invalid_arguments') throw new Error('expected rejection');
      expect(JSON.stringify(answer)).not.toContain(String(value));
      expect(JSON.stringify(rec.reports)).not.toContain(String(value));
    },
  );

  it.each([
    ['no number', {}],
    ['a number that is no uuid', { quote_id: 'angebot-1' }],
    ['arguments that are no object', null],
  ] as const)('%s is invalid_arguments', async (label, args) => {
    const rec = recorder();
    expectRetry(await create(args, rec), rec, label);
  });
});

// Ein Fehler mit unklarem Ausgang — die Bestellung kann angelegt sein oder nicht — ist keine Uebergabe: Die Route
// antwortet 503, Retell wiederholt, und die Wiederholung unter der Sperre der Anruf-Zeile findet die Bestellung oder legt
// sie an. Gemeldet wird dabei das Fehlerobjekt (Klasse und Stapelspur), nie seine Meldung in Antwort oder Meldezeile.
describe('create_order when the port fails unexpectedly', () => {
  it('ends without an answer and hands the error to the report, never a hand-over', async () => {
    const failure = new Error(`COMMIT lost for ${PHONE}`);
    const rec = recorder(async () => {
      throw failure;
    });

    const result = await handled({ quote_id: QUOTE_ID }, rec);

    expect(result).toEqual({ unavailable: 'failed' });
    expect(rec.reports).toEqual([
      {
        tool: 'create_order',
        outcome: 'order_unavailable',
        ms: expect.any(Number),
        call_id: CALL_ID,
        error_class: 'Error',
      },
    ]);
    expect(OrderCheckReportSchema.safeParse(rec.reports[0]).success).toBe(true);
    expect(rec.errors).toEqual([failure]);
    expect(JSON.stringify(rec.reports)).not.toContain(PHONE);
  });

  it('a seal that refused stays a hand-over: nothing was written', async () => {
    const rec = recorder(async () => ({ unavailable: 'not_sealed' }));
    const answer = await create({ quote_id: QUOTE_ID }, rec);
    expect(answer).toMatchObject({ ok: false, error: 'check_failed', next_step: 'hand_to_human' });
    expect(rec.errors).toEqual([undefined]);
  });

  it.each(['call_ended', 'foreign_call'] as const)(
    '%s stays a hand-over with its class',
    async (unavailable) => {
      const rec = recorder(async () => ({ unavailable }));
      const answer = await create({ quote_id: QUOTE_ID }, rec);
      expect(answer).toMatchObject({
        ok: false,
        error: 'check_failed',
        next_step: 'hand_to_human',
      });
      expect(rec.reports[0]).toMatchObject({ outcome: 'check_failed', error_class: unavailable });
    },
  );
});

// Lehnt der Kern das Anlegen ab (Artikel aus, Zone geaendert, Grenze der Angebote), ist das erwartbar: eine Antwort mit
// eigenem Satz und Uebergabe, der Code des Kerns als Klasse in der Meldezeile, kein Fehler.
describe('create_order when the core rejects the order', () => {
  it.each(['item_unavailable', 'outside_delivery_area', 'quote_limit_reached'] as const)(
    '%s answers order_rejected with a sentence and hands over',
    async (reason) => {
      const rejected: CreateOrderCheck = {
        outcome: 'order_rejected',
        next_step: 'hand_to_human',
        reason,
      };
      const rec = recorder(async () => rejected);

      const answer = await create({ quote_id: QUOTE_ID }, rec);

      expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
      expect(answer).toMatchObject({
        ok: true,
        tool: 'create_order',
        result: rejected,
        next_step: 'hand_to_human',
      });
      if (answer.ok) expect(answer.say.length).toBeGreaterThan(0);
      expect(rec.reports).toEqual([
        {
          tool: 'create_order',
          outcome: 'order_rejected',
          ms: expect.any(Number),
          call_id: CALL_ID,
          error_class: reason,
        },
      ]);
    },
  );
});
