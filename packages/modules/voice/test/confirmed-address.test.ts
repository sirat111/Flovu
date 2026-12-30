import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  type CallRepeats,
  type CheckCall,
  type CheckCallContext,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  OrderCheckAnswerSchema,
  OrderCheckReportSchema,
  type AddressCheck,
  type OrderCheckAnswer,
  type OrderCheckReport,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { draftOfCall } from './helpers/quote-draft.js';

// Eine im Gespraech bestaetigte Adresse bleibt bestaetigt (ADR 0053, Nachtrag 2026-12-30): Sagt `validate_address`
// „Liefergebiet“ zu einer genannten Strasse, reicht der Handler die Zone beim Angebot zur selben Strasse an den Port
// weiter. Jede neue Pruefung vergisst sie zuerst. Ein unbekannter Ortsteil wird je Postleitzahl einmal nachgefragt,
// beim zweiten Mal uebergibt die KI (FA-01 7b); Pruefung und Angebot zaehlen gemeinsam. Die Meldung nennt den Grund,
// nie Strasse, Ort oder Rufnummer. Der Kern ist durch ein Testdoppel ersetzt. Erfundene Werte.

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';
const ZONE = '55555555-5555-4555-8555-555555555555';
const OTHER_ZONE = '66666666-6666-4666-8666-666666666666';

const PHONE = '+49 30 23125 501';
const STREET = 'Musterstraße (erfunden)';
const OTHER_STREET = 'Musterweg (erfunden)';
const POSTAL = '99905';
const OTHER_POSTAL = '99906';
const NORTH = 'Musterdorf/Nord (erfunden)';
const SOUTH = 'Musterdorf/Süd (erfunden)';
const SPOKEN_DISTRICT = 'Musterdorf Nort';

const CALL_ID = 'call_test_0501';
const CTX: CheckCallContext = {
  callId: CALL_ID,
  now: new Date('2026-12-01T10:00:00.000Z'),
  callerPhone: PHONE,
};

const inArea = (zone_id: string, name: string, postal_code = POSTAL): AddressCheck => ({
  outcome: 'in_area',
  next_step: 'proceed',
  zone_id,
  zone_name: name,
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: 35,
  postal_code,
  city_district: name,
});
const IN_NORTH = inArea(ZONE, NORTH);
const IN_SOUTH = inArea(OTHER_ZONE, SOUTH);

const placesOf = (postal_code: string) => [
  { postal_code, city_district: NORTH },
  { postal_code, city_district: SOUTH },
];
const ASK = {
  outcome: 'ambiguous',
  next_step: 'ask_district',
  candidates: placesOf(POSTAL),
} as const;
const UNKNOWN = { ...ASK, reason: 'district_unknown' } as const;
const unknownAt = (postal_code: string) =>
  ({ ...UNKNOWN, candidates: placesOf(postal_code) }) as const;
const HANDED_OVER = {
  outcome: 'zone_unavailable',
  next_step: 'hand_to_human',
  reason: 'district_unknown',
} as const;

const SAVED: SavedOrderQuoteCheck = {
  outcome: 'ok',
  next_step: 'proceed',
  order_type: 'delivery',
  quote_id: QUOTE_ID,
  lines: [
    {
      item_index: 0,
      item_name: 'Pizza Testfall (erfunden)',
      variant_name: 'groß',
      quantity: 1,
      line_total_cents: 1500,
      choice_names: [],
      option_names: [],
      removed_names: [],
    },
  ],
  subtotal_cents: 1500,
  delivery_fee_cents: 250,
  total_cents: 1750,
  promised_minutes: 35,
};

function unused(): never {
  throw new Error('not expected here');
}

// Was der Kern auf einen Aufruf hin liefert: das Ergebnis der Adresspruefung (oder einen Fehler darin) und das des
// Angebots.
interface Core {
  readonly address?: AddressCheck | Error;
  readonly quote?: SavedOrderQuoteCheck;
  // Der Ort, den der Port fuer das Angebot nimmt; ohne Angabe der genannte.
  readonly place?: string;
  readonly expired?: boolean;
}

// Ein Gespraech: Jeder Schritt ist ein Aufruf mit dem, was der Kern dafuer liefert. `handedOn` haelt das vierte
// Argument jedes Ablegens fest, die bestaetigte Zone.
function conversation(repeats: CallRepeats = createCallRepeats().of('tenant', CALL_ID)) {
  const reports: OrderCheckReport[] = [];
  const handedOn: (string | undefined)[] = [];
  const ask = async (call: CheckCall, core: Core): Promise<OrderCheckAnswer> => {
    const checks: OrderCheckPort = {
      checkMenuItem: async () => unused(),
      checkDeliveryAddress: async () => {
        if (core.address instanceof Error) throw core.address;
        return core.address ?? unused();
      },
      isRestaurantPhone: async () => false,
      expectsContactName: async () => false,
      checkOpeningState: async () => unused(),
      findKnownCustomer: async () => unused(),
      saveQuote: async (args, _ctx, seal, confirmedZoneId) => {
        handedOn.push(confirmedZoneId);
        const saved = core.quote ?? SAVED;
        const placed =
          core.place === undefined || args.order_type !== 'delivery' || !args.delivery_address
            ? args
            : {
                ...args,
                delivery_address: { ...args.delivery_address, city_district: core.place },
              };
        if (saved.outcome === 'ok' && !seal(saved, draftOfCall(placed, PHONE))) {
          return { unavailable: 'not_sealed' };
        }
        return saved;
      },
      openCallbackTicket: async () => unused(),
      supersedeQuotes: async () => undefined,
      createOrder: async () => unused(),
    };
    const answer = await handleFunctionCall(call, CTX, {
      checks,
      report: (entry) => reports.push(entry),
      elapsedMs: () => 0,
      startedMs: 0,
      checkAnswer: checkAnswerBySchema,
      expired: () => core.expired === true,
      repeats,
    });
    if ('unavailable' in answer) throw new Error('a check always answers');
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
    return answer;
  };
  const addressArgs = { street: STREET, house_number: '7', postal_code: POSTAL };
  return {
    reports,
    handedOn,
    validate: (address: AddressCheck | Error, core: Omit<Core, 'address'> = {}) =>
      ask({ name: 'validate_address', args: addressArgs }, { ...core, address }),
    validateWith: (args: unknown, address?: AddressCheck) =>
      ask({ name: 'validate_address', args }, address === undefined ? {} : { address }),
    quote: (
      quote: SavedOrderQuoteCheck = SAVED,
      spoken: { readonly street?: string; readonly city_district?: string } = {},
      place?: string,
    ) =>
      ask(
        {
          name: 'quote_order',
          args: {
            order_type: 'delivery',
            items: [{ item_id: ITEM, variant_id: VARIANT, quantity: 1 }],
            contact_name: 'Testkund',
            delivery_address: {
              street: spoken.street ?? STREET,
              house_number: '7',
              postal_code: POSTAL,
              city_district: spoken.city_district ?? SPOKEN_DISTRICT,
            },
          },
        },
        { quote, ...(place === undefined ? {} : { place }) },
      ),
  };
}

describe('the zone confirmed in the call goes with the quote', () => {
  it('hands the zone confirmed for the street on to the quote, however the street is written', async () => {
    const call = conversation();
    await call.quote();
    await call.validate(IN_NORTH);
    await call.quote();
    await call.quote(SAVED, { street: 'Musterstr. (erfunden)' });
    expect(call.handedOn).toEqual([undefined, ZONE, ZONE]);
  });

  it('hands on the zone of the latest check', async () => {
    const call = conversation();
    await call.validate(IN_NORTH);
    await call.validate(IN_SOUTH);
    await call.quote();
    expect(call.handedOn).toEqual([OTHER_ZONE]);
  });

  it('hands on nothing for another street, and the zone again for the confirmed one', async () => {
    const call = conversation();
    await call.validate(IN_NORTH);
    await call.quote(SAVED, { street: OTHER_STREET });
    await call.quote();
    expect(call.handedOn).toEqual([undefined, ZONE]);
  });

  it('keeps nothing between calls or restaurants', async () => {
    const store = createCallRepeats();
    const first = conversation(store.of('tenant', CALL_ID));
    await first.validate(IN_NORTH);
    await first.quote();
    const otherRestaurant = conversation(store.of('other tenant', CALL_ID));
    await otherRestaurant.quote();
    const otherCall = conversation(store.of('tenant', 'call_test_0502'));
    await otherCall.quote();
    expect([...first.handedOn, ...otherRestaurant.handedOn, ...otherCall.handedOn]).toEqual([
      ZONE,
      undefined,
      undefined,
    ]);
  });
});

describe('every new address check forgets the confirmed zone first', () => {
  const OUTSIDE: AddressCheck = { outcome: 'outside_area', next_step: 'offer_alternative' };

  it.each<[string, (call: ReturnType<typeof conversation>) => Promise<unknown>]>([
    ['another result', (call) => call.validate(ASK)],
    ['a result outside the area', (call) => call.validate(OUTSIDE)],
    ['invalid arguments', (call) => call.validateWith({})],
    ['invalid arguments with a street', (call) => call.validateWith({ street: STREET, x: 1 })],
    ['a failure in the core', (call) => call.validate(new Error('core failed'))],
    ['the same zone after the deadline', (call) => call.validate(IN_NORTH, { expired: true })],
    [
      'the same zone without a street',
      (call) => call.validateWith({ postal_code: POSTAL }, IN_NORTH),
    ],
  ])('after %s', async (_label, forget) => {
    const call = conversation();
    await call.validate(IN_NORTH);
    await call.quote();
    await forget(call);
    await call.quote();
    expect(call.handedOn).toEqual([ZONE, undefined]);
  });
});

describe('an unknown district is asked for once, then a person takes over', () => {
  const QUOTE_UNKNOWN: SavedOrderQuoteCheck = UNKNOWN;

  function expectAsked(answer: OrderCheckAnswer): void {
    expect(answer).toMatchObject({ ok: true, result: UNKNOWN });
    expect(answer.say).toContain(NORTH);
    expect(answer.say).toContain(SOUTH);
    expect(answer.say).toMatch(/\?$/);
  }

  function expectHandedOver(answer: OrderCheckAnswer): void {
    expect(answer).toMatchObject({ ok: true, result: HANDED_OVER });
    expect(answer.say).toContain('verbinde');
  }

  it('in the address check alone', async () => {
    const call = conversation();
    expectAsked(await call.validate(UNKNOWN));
    expectHandedOver(await call.validate(UNKNOWN));
  });

  it('in the quote alone, with the hand-over also at the top', async () => {
    const call = conversation();
    expectAsked(await call.quote(QUOTE_UNKNOWN));
    const second = await call.quote(QUOTE_UNKNOWN);
    expectHandedOver(second);
    expect(second).toMatchObject({ tool: 'quote_order', next_step: 'hand_to_human' });
  });

  it('counting the address check and the quote together, in either order', async () => {
    const first = conversation();
    expectAsked(await first.validate(UNKNOWN));
    expectHandedOver(await first.quote(QUOTE_UNKNOWN));

    const second = conversation();
    expectAsked(await second.quote(QUOTE_UNKNOWN));
    expectHandedOver(await second.validate(UNKNOWN));
  });

  it('asks again once the postal code was in the area in between', async () => {
    const call = conversation();
    expectAsked(await call.validate(UNKNOWN));
    await call.validate(IN_NORTH);
    expectAsked(await call.validate(UNKNOWN));
    expectHandedOver(await call.validate(UNKNOWN));
  });

  it('counts each postal code on its own', async () => {
    const call = conversation();
    expect(await call.validate(unknownAt(POSTAL))).toMatchObject({
      result: unknownAt(POSTAL),
    });
    expect(await call.validate(unknownAt(OTHER_POSTAL))).toMatchObject({
      result: unknownAt(OTHER_POSTAL),
    });
    expectHandedOver(await call.validate(unknownAt(OTHER_POSTAL)));
  });

  it('does not count the plain question without a named district', async () => {
    const call = conversation();
    expect(await call.validate(ASK)).toMatchObject({ result: ASK });
    expectAsked(await call.validate(UNKNOWN));
    expectHandedOver(await call.validate(UNKNOWN));
  });

  it('says that the district is not known, unlike the plain question', async () => {
    const call = conversation();
    const plain = await call.validate(ASK);
    const unknown = await call.validate(UNKNOWN);
    expectAsked(unknown);
    expect(unknown.say).not.toBe(plain.say);
  });
});

describe('the report names the reason, never the place', () => {
  const INCOMPLETE: AddressCheck = {
    outcome: 'zone_unavailable',
    next_step: 'hand_to_human',
    reason: 'zone_incomplete',
  };
  const TWINS: SavedOrderQuoteCheck = {
    outcome: 'zone_unavailable',
    next_step: 'hand_to_human',
    reason: 'name_not_unique',
  };

  it('reports the reason of each place that cannot be assigned, and none otherwise', async () => {
    const call = conversation();
    await call.validate(IN_NORTH);
    await call.validate(ASK);
    await call.validate(UNKNOWN);
    await call.validate(UNKNOWN);
    await call.validate(INCOMPLETE);
    await call.quote(TWINS);

    expect(call.reports.map(({ tool, outcome, reason }) => ({ tool, outcome, reason }))).toEqual([
      { tool: 'validate_address', outcome: 'in_area', reason: undefined },
      { tool: 'validate_address', outcome: 'ambiguous', reason: undefined },
      { tool: 'validate_address', outcome: 'ambiguous', reason: 'district_unknown' },
      { tool: 'validate_address', outcome: 'zone_unavailable', reason: 'district_unknown' },
      { tool: 'validate_address', outcome: 'zone_unavailable', reason: 'zone_incomplete' },
      { tool: 'quote_order', outcome: 'zone_unavailable', reason: 'name_not_unique' },
    ]);
    for (const report of call.reports) {
      expect(OrderCheckReportSchema.safeParse(report).success, report.outcome).toBe(true);
    }
    expect(call.reports[0]).not.toHaveProperty('reason');
    expect(call.reports[1]).not.toHaveProperty('reason');
  });

  it('marks a quote that took the confirmed place instead of the one handed in', async () => {
    const call = conversation();
    await call.validate(IN_NORTH);
    await call.quote(SAVED, {}, NORTH);
    await call.quote(SAVED, { city_district: NORTH }, NORTH);
    await call.quote(SAVED, { city_district: SOUTH });
    expect(call.reports.map(({ outcome, flag }) => [outcome, flag])).toEqual([
      ['in_area', undefined],
      ['ok', 'confirmed_place_used'],
      ['ok', undefined],
      ['ok', undefined],
    ]);
    for (const report of call.reports) {
      expect(OrderCheckReportSchema.safeParse(report).success).toBe(true);
    }
  });

  it('never names street, district, postal code or number', async () => {
    const call = conversation();
    await call.validate(IN_NORTH);
    await call.validate(UNKNOWN);
    await call.quote(UNKNOWN);
    await call.validate(IN_NORTH);
    await call.quote(SAVED, {}, NORTH);
    expect(call.reports.map((report) => report.reason ?? report.flag)).toEqual([
      undefined,
      'district_unknown',
      'district_unknown',
      undefined,
      'confirmed_place_used',
    ]);
    const text = JSON.stringify(call.reports);
    for (const secret of [STREET, NORTH, SOUTH, SPOKEN_DISTRICT, POSTAL, PHONE]) {
      expect(text, secret).not.toContain(secret);
    }
  });
});
