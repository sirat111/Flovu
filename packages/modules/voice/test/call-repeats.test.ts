import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  type CallRepeats,
  type CheckCall,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  MAX_SPOKEN_LENGTH,
  OrderCheckAnswerSchema,
  type AddressCheck,
  type MenuItemCheck,
  type OrderCheckAnswer,
  type OrderCheckReport,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Kein Gespräch dreht sich im Kreis: Ein ungültiger Aufruf wird einmal still berichtigt, danach spricht die KI wieder
// mit dem Gast; dieselbe Rückfrage bietet beim dritten Mal einen Ausweg, „nicht gefunden“ schon beim zweiten. Erfundene
// Gerichte.

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const GROUP = '33333333-3333-4333-8333-333333333333';
const CHOICE = '44444444-4444-4444-8444-444444444444';

const FOUND: MenuItemCheck = {
  outcome: 'found',
  next_step: 'proceed',
  item_id: ITEM,
  variant_id: VARIANT,
  item_name: 'Vesuvio',
  variant_name: null,
  price_cents: 900,
  option_ids: [],
  option_names: [],
  removed_ingredient_ids: [],
  removed_names: [],
};
const NOT_FOUND: MenuItemCheck = { outcome: 'not_found', next_step: 'offer_alternative' };
const KIND_ONLY: MenuItemCheck = { outcome: 'kind_only', next_step: 'ask_which_item' };
const askSize = (item_name: string): MenuItemCheck => ({
  outcome: 'size_unknown',
  next_step: 'ask_size',
  item_id: ITEM,
  item_name,
  sizes: [{ variant_id: VARIANT, name: 'Party' }],
});
const askChoice = (group: string): MenuItemCheck => ({
  outcome: 'choice_needed',
  next_step: 'ask_choice',
  item_id: ITEM,
  variant_id: VARIANT,
  item_name: 'Grüner Salat',
  groups: [{ group_id: GROUP, name: group, choices: [{ choice_id: CHOICE, name: 'Joghurt' }] }],
});

const PICKUP = {
  order_type: 'pickup',
  items: [{ item_id: ITEM, variant_id: VARIANT, quantity: 1, option_ids: [] }],
};

function unused(): never {
  throw new Error('not expected here');
}

// Ein Gespräch: Jeder Schritt ist ein Aufruf mit dem Ergebnis, das der Kern dafür liefert.
function conversation(repeats: CallRepeats = createCallRepeats().of('tenant', 'call')) {
  const reports: OrderCheckReport[] = [];
  const ask = async (
    call: CheckCall,
    core: {
      readonly dish?: MenuItemCheck;
      readonly address?: AddressCheck;
      readonly confirmed?: AddressCheck;
      readonly quote?: SavedOrderQuoteCheck;
      readonly nameExpected?: boolean;
    },
  ): Promise<OrderCheckAnswer> => {
    const checks: OrderCheckPort = {
      checkMenuItem: async () => core.dish ?? unused(),
      checkDeliveryAddress: async (_args, { postalCodeConfirmed }) =>
        (postalCodeConfirmed ? core.confirmed : core.address) ?? unused(),
      isRestaurantPhone: async () => false,
      expectsContactName: async () => core.nameExpected ?? unused(),
      checkOpeningState: async () => unused(),
      findKnownCustomer: async () => unused(),
      saveQuote: async () => core.quote ?? unused(),
      openCallbackTicket: async () => unused(),
      supersedeQuotes: async () => undefined,
      createOrder: async () => unused(),
    };
    const answer = await handleFunctionCall(
      call,
      { callId: 'call', now: new Date('2026-10-06T10:00:00.000Z'), callerPhone: null },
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
    if ('unavailable' in answer) throw new Error('a check always answers');
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
    return answer;
  };
  return {
    reports,
    dish: (dish: MenuItemCheck, query = 'Vesuvio') =>
      ask({ name: 'check_menu_item', args: { query } }, { dish }),
    address: (address: AddressCheck, confirmed?: AddressCheck) =>
      ask(
        { name: 'validate_address', args: { postal_code: '99901' } },
        { address, ...(confirmed === undefined ? {} : { confirmed }) },
      ),
    quoteOf: (quote: SavedOrderQuoteCheck, args: object) =>
      ask({ name: 'quote_order', args: { ...PICKUP, ...args } }, { quote, nameExpected: false }),
    quote: (quote: SavedOrderQuoteCheck, dishes = 1) =>
      ask(
        {
          name: 'quote_order',
          args: { ...PICKUP, items: Array.from({ length: dishes }, () => PICKUP.items[0]) },
        },
        { quote, nameExpected: false },
      ),
    namelessQuote: (args: object = {}) =>
      ask({ name: 'quote_order', args: { ...PICKUP, ...args } }, { nameExpected: true }),
    invalidDish: () => ask({ name: 'check_menu_item', args: { note: 'x' } }, {}),
    invalidAddress: () => ask({ name: 'validate_address', args: {} }, {}),
    invalidQuote: () => ask({ name: 'quote_order', args: {} }, {}),
  };
}

const SILENT = { ok: false, error: 'invalid_arguments', next_step: 'retry_call', say: '' };

describe('invalid calls in a row', () => {
  it('lets the AI correct one call silently, then makes it talk to the caller', async () => {
    const call = conversation();
    expect(await call.invalidDish()).toMatchObject(SILENT);
    for (let again = 0; again < 3; again += 1) {
      const answer = await call.invalidDish();
      expect(answer).toMatchObject({ error: 'invalid_arguments', next_step: 'ask_which_item' });
      expect(answer.say).toMatch(/\?$/);
    }
  });

  it('hands over to a person when it never gets the call right, and reports it as a failure', async () => {
    const call = conversation();
    for (let i = 0; i < 4; i += 1) await call.invalidDish();
    expect(await call.invalidDish()).toMatchObject({
      ok: false,
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
    expect(call.reports.map((r) => r.outcome)).toEqual([
      'invalid_arguments',
      'invalid_arguments',
      'invalid_arguments',
      'invalid_arguments',
      'check_failed',
    ]);
    expect(call.reports.at(-1)?.error_class).toBe('invalid_repeatedly');
  });

  it('starts over after a valid call', async () => {
    const call = conversation();
    await call.invalidDish();
    await call.dish(KIND_ONLY);
    expect(await call.invalidDish()).toMatchObject(SILENT);
  });

  it('counts each function on its own', async () => {
    const call = conversation();
    await call.invalidDish();
    expect(await call.invalidAddress()).toMatchObject(SILENT);
    const answer = await call.invalidAddress();
    expect(answer).toMatchObject({ error: 'invalid_arguments', next_step: 'ask_street' });
    expect(answer.say).not.toBe('');
  });

  // Den Weg nach ungültigen Argumenten führt dort der Ablauf der Vorlage: einmal still, dann die Bitte, die Bestellung
  // noch einmal zu sagen. Der Server sagt nur, wann Schluss ist.
  it('leaves quote_order as it is until it was wrong five times in a row', async () => {
    const call = conversation();
    for (let i = 0; i < 4; i += 1) expect(await call.invalidQuote()).toMatchObject(SILENT);
    expect(await call.invalidQuote()).toMatchObject({
      ok: false,
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
    expect(call.reports.at(-1)?.error_class).toBe('invalid_repeatedly');
  });

  it('starts over for quote_order after a valid call', async () => {
    const call = conversation();
    for (let i = 0; i < 4; i += 1) await call.invalidQuote();
    await call.namelessQuote();
    for (let i = 0; i < 4; i += 1) expect(await call.invalidQuote()).toMatchObject(SILENT);
  });
});

describe('the same question again and again', () => {
  it.each([
    ['only the kind named', KIND_ONLY],
    ['a size not understood', askSize('Vesuvio')],
    ['a choice not understood', askChoice('Dressing')],
  ])('offers to leave the dish out at the third time: %s', async (_label, result) => {
    const call = conversation();
    const first = await call.dish(result);
    const second = await call.dish(result);
    expect(second).toEqual(first);
    for (let again = 0; again < 2; again += 1) {
      const answer = await call.dish(result);
      expect(answer.say).not.toBe(first.say);
      expect(answer.say).toMatch(/weg\?$/);
      // Nur der Satz ändert sich; die KI kennt weiter alle Kennungen.
      expect(answer).toEqual({ ...first, say: answer.say });
    }
  });

  // Was die Karte nicht hat, versteht die KI beim dritten Mal auch nicht besser: Der Ausweg kommt schon beim zweiten.
  it('offers to leave the dish out at the second time when a dish is not found', async () => {
    const call = conversation();
    const first = await call.dish(NOT_FOUND);
    for (let again = 0; again < 2; again += 1) {
      const answer = await call.dish(NOT_FOUND);
      expect(answer.say).not.toBe(first.say);
      expect(answer.say).toMatch(/weg\?$/);
      expect(answer.say).toContain('Nummer von der Karte');
      expect(answer).toEqual({ ...first, say: answer.say });
    }
  });

  // „Tomate“, „Schwein“ und „Milchreis“ enthalten Woerter fuer Getraenke und sind keine.
  it.each(['Pizza Rustica', 'Tomate', 'Schwein', 'Milchreis'])(
    'asks for the number on the menu when the dish „%s“ is not found',
    async (query) => {
      const call = conversation();
      await call.dish(NOT_FOUND, query);
      expect((await call.dish(NOT_FOUND, query)).say).toContain('Nummer von der Karte');
    },
  );

  // Getraenke stehen oft ohne Nummer auf der Karte; die Frage danach liefe ins Leere.
  it.each([
    'Cola',
    'ein stilles Wasser',
    'Apfelschorle',
    'Rotwein',
    'Tonic',
    'ein Energydrink',
    'eine Mate',
    'Kakao',
    'ein Glas Milch',
  ])('offers a way out without the number on the menu for the drink „%s“', async (query) => {
    const call = conversation();
    const first = await call.dish(NOT_FOUND, query);
    const second = await call.dish(NOT_FOUND, query);
    expect(second.say).not.toBe(first.say);
    expect(second.say).toMatch(/\?$/);
    expect(second.say).not.toContain('Nummer von der Karte');
    expect(second).toEqual({ ...first, say: second.say });

    const which: MenuItemCheck = {
      outcome: 'ambiguous',
      next_step: 'ask_which_item',
      candidates: [
        { item_id: ITEM, name: 'Softdrink Dose (erfunden)' },
        { item_id: VARIANT, name: 'Softdrink Flasche (erfunden)' },
      ],
    };
    const again = conversation();
    const asked = await again.dish(which, query);
    await again.dish(which, query);
    const third = await again.dish(which, query);
    expect(third.say).not.toBe(asked.say);
    expect(third.say).toMatch(/\?$/);
    expect(third.say).not.toContain('Nummer von der Karte');
  });

  it('does not claim to find nothing when there are several dishes to choose from', async () => {
    const call = conversation();
    for (let i = 0; i < 2; i += 1) await call.dish(KIND_ONLY);
    const { say } = await call.dish(KIND_ONLY);
    expect(say).not.toContain('finde ich');
    expect(say).toContain('Nummer von der Karte');
  });

  it('still names what there is to choose from', async () => {
    const call = conversation();
    for (let i = 0; i < 2; i += 1) await call.dish(askChoice('Dressing'));
    expect((await call.dish(askChoice('Dressing'))).say).toContain('Joghurt');
  });

  it('counts a question also when another one comes in between', async () => {
    const call = conversation();
    const first = await call.dish(askSize('Vesuvio'));
    await call.dish(askSize('Rustica'));
    await call.dish(askSize('Vesuvio'));
    await call.dish(askSize('Rustica'));
    expect((await call.dish(askSize('Vesuvio'))).say).not.toBe(first.say);
  });

  // Die KI prueft dabei gern auch die uebrigen Gerichte neu.
  it('keeps counting when another dish is found in between', async () => {
    const call = conversation();
    const first = await call.dish(NOT_FOUND);
    await call.dish(FOUND);
    await call.dish(NOT_FOUND);
    await call.dish(FOUND);
    expect((await call.dish(NOT_FOUND)).say).not.toBe(first.say);
  });

  it('marks the way out in the report', async () => {
    const call = conversation();
    for (let i = 0; i < 3; i += 1) await call.dish(NOT_FOUND);
    expect(call.reports.map((r) => r.flag)).toEqual([
      undefined,
      'asked_repeatedly',
      'asked_repeatedly',
    ]);
    const kind = conversation();
    for (let i = 0; i < 3; i += 1) await kind.dish(KIND_ONLY);
    expect(kind.reports.map((r) => r.flag)).toEqual([undefined, undefined, 'asked_repeatedly']);
  });

  it('never changes a dish found, however often', async () => {
    const call = conversation();
    const first = await call.dish(FOUND);
    for (let i = 0; i < 5; i += 1) expect(await call.dish(FOUND)).toEqual(first);
  });

  it('offers pickup when the address stays unclear', async () => {
    const unclear: AddressCheck = { outcome: 'street_not_found', next_step: 'ask_postal_code' };
    const call = conversation();
    const first = await call.address(unclear);
    await call.address(unclear);
    const third = await call.address(unclear);
    expect(third.say).not.toBe(first.say);
    expect(third.say).toMatch(/abholen\?$/);
  });

  // Ein Ortsteil, den die KI nie versteht: Der Gast hört die Frage einige Male, dann ist Schluss.
  it('ends when the same question about the address comes a fifth time', async () => {
    const district: AddressCheck = {
      outcome: 'ambiguous',
      next_step: 'ask_district',
      candidates: [
        { postal_code: '99901', city_district: 'Nord (erfunden)' },
        { postal_code: '99901', city_district: 'Süd (erfunden)' },
      ],
    };
    const call = conversation();
    for (let i = 0; i < 4; i += 1) {
      expect(await call.address(district)).toMatchObject({ ok: true });
    }
    expect(await call.address(district)).toMatchObject({
      ok: false,
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
    expect(call.reports.at(-1)?.error_class).toBe('asked_too_often');
  });

  // Bei `quote_order` spricht die Vorlage genau den Satz des Servers; ein Ausweg-Satz käme dort nicht an die richtige
  // Stelle, darum endet das Gespräch dort früher.
  it.each<[string, SavedOrderQuoteCheck]>([
    [
      'the district',
      {
        outcome: 'ambiguous',
        next_step: 'ask_district',
        candidates: [
          { postal_code: '99901', city_district: 'Nord (erfunden)' },
          { postal_code: '99901', city_district: 'Süd (erfunden)' },
        ],
      },
    ],
    [
      'a dish that is not available',
      {
        outcome: 'item_rejected',
        next_step: 'offer_alternative',
        error: 'item_unavailable',
        item_index: 0,
      },
    ],
  ])('ends when a quote fails on %s for the third time', async (_label, quote) => {
    const call = conversation();
    const first = await call.quote(quote);
    expect(await call.quote(quote)).toEqual(first);
    expect(await call.quote(quote)).toMatchObject({
      ok: false,
      tool: 'quote_order',
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
    expect(call.reports.at(-1)?.error_class).toBe('asked_too_often');
  });

  // Zu einem Angebot mit vielen Gerichten fehlt nach jedem genannten noch eins, immer mit demselben Satz.
  it('goes on as long as the guest adds the dishes of a combo, and ends when none comes', async () => {
    const call = conversation();
    const incomplete = { outcome: 'combo_incomplete', next_step: 'ask_choice' } as const;
    for (let dishes = 1; dishes <= 6; dishes += 1) {
      expect(await call.quote(incomplete, dishes)).toMatchObject({ result: incomplete });
    }
    expect(await call.quote(incomplete, 6)).toMatchObject({ result: incomplete });
    expect(await call.quote(incomplete, 6)).toMatchObject({ next_step: 'hand_to_human' });
  });

  // Ein anderes Gericht oder ein anderes Angebot ist Fortschritt, auch wenn der Satz derselbe bleibt.
  it('goes on as long as the guest changes the dishes or the offer', async () => {
    const call = conversation();
    const incomplete = { outcome: 'combo_incomplete', next_step: 'ask_choice' } as const;
    const unavailable = {
      outcome: 'combo_unavailable',
      next_step: 'offer_alternative',
      combo_index: 0,
    } as const;
    for (const id of [ITEM, VARIANT, GROUP, CHOICE]) {
      const items = [{ ...PICKUP.items[0], item_id: id }];
      expect(await call.quoteOf(incomplete, { items })).toMatchObject({ result: incomplete });
      const combos = [{ offer_id: id }];
      expect(await call.quoteOf(unavailable, { combos })).toMatchObject({ result: unavailable });
    }
    const same = { combos: [{ offer_id: ITEM }] };
    expect(await call.quoteOf(unavailable, same)).toMatchObject({ result: unavailable });
    expect(await call.quoteOf(unavailable, same)).toMatchObject({ next_step: 'hand_to_human' });
  });

  it('counts the question for the name, whatever the guest adds in between', async () => {
    const call = conversation();
    for (const id of [ITEM, VARIANT]) {
      const items = [{ ...PICKUP.items[0], item_id: id }];
      expect(await call.namelessQuote({ items })).toMatchObject({
        result: { next_step: 'ask_name' },
      });
    }
    expect(await call.namelessQuote()).toMatchObject({ next_step: 'hand_to_human' });
  });

  it('ends when the name is missing for the third time', async () => {
    const call = conversation();
    for (let i = 0; i < 2; i += 1) {
      expect(await call.namelessQuote()).toMatchObject({ result: { next_step: 'ask_name' } });
    }
    expect(await call.namelessQuote()).toMatchObject({ next_step: 'hand_to_human' });
  });

  it('keeps to the length of a spoken sentence', async () => {
    const call = conversation();
    const long = askSize('V'.repeat(MAX_SPOKEN_LENGTH));
    for (let i = 0; i < 3; i += 1) {
      expect((await call.dish(long)).say.length).toBeLessThanOrEqual(MAX_SPOKEN_LENGTH);
    }
  });
});

// Die Liste der Straßen hat Lücken: Bleibt der Gast bei seiner Postleitzahl, gilt sie.
describe('a street that does not belong to the postal code', () => {
  const ELSEWHERE: AddressCheck = {
    outcome: 'street_elsewhere',
    next_step: 'ask_postal_code',
    postal_codes: ['99902'],
  };
  const OUTSIDE: AddressCheck = { outcome: 'outside_area', next_step: 'offer_alternative' };

  it('asks once and then takes the word of the caller', async () => {
    const call = conversation();
    expect(await call.address(ELSEWHERE, OUTSIDE)).toMatchObject({ result: ELSEWHERE });
    expect(await call.address(ELSEWHERE, OUTSIDE)).toMatchObject({ result: OUTSIDE });
  });

  it('asks again when the caller moves to a street of another postal code', async () => {
    const call = conversation();
    const other: AddressCheck = { ...ELSEWHERE, postal_codes: ['99903'] };
    expect(await call.address(ELSEWHERE, OUTSIDE)).toMatchObject({ result: ELSEWHERE });
    expect(await call.address(other, OUTSIDE)).toMatchObject({ result: other });
    expect(await call.address(other, OUTSIDE)).toMatchObject({ result: OUTSIDE });
  });

  it('names the postal code it knows, digit by digit', async () => {
    const { say } = await conversation().address(ELSEWHERE);
    expect(say).toContain('9 9 9 0 2');
    expect(say).toMatch(/\?$/);
  });

  it('names none when there are several', async () => {
    const { say } = await conversation().address({
      ...ELSEWHERE,
      postal_codes: ['99902', '99903'],
    });
    expect(say).not.toMatch(/\d/);
    expect(say).toMatch(/Postleitzahl.*\?$/);
  });
});

describe('createCallRepeats', () => {
  it('counts each call of each restaurant on its own', () => {
    const repeats = createCallRepeats();
    expect(repeats.of('a', 'call').count('x')).toBe(1);
    expect(repeats.of('a', 'call').count('x')).toBe(2);
    expect(repeats.of('b', 'call').count('x')).toBe(1);
    expect(repeats.of('a', 'other').count('x')).toBe(1);
    // Kein Trennzeichen in einer Kennung lässt zwei Anrufe gleich aussehen.
    expect(repeats.of('a:call', '').count('x')).toBe(1);
  });

  it('forgets the call not heard of for longest instead of growing', () => {
    const repeats = createCallRepeats({ maxCalls: 2 });
    repeats.of('t', 'first').count('x');
    repeats.of('t', 'second').count('x');
    repeats.of('t', 'first').count('x');
    repeats.of('t', 'third').count('x');
    expect(repeats.of('t', 'first').count('x')).toBe(3);
    expect(repeats.of('t', 'second').count('x')).toBe(1);
  });

  it('keeps no more questions of one call than it can compare', () => {
    const call = createCallRepeats().of('t', 'call');
    for (let i = 0; i < 1000; i += 1) call.count(`question ${String(i)}`);
    expect(call.count('question 0')).toBe(1);
  });
});

// Die im Gespraech bestaetigte Zone (ADR 0053, Nachtrag 2026-12-30): je Restaurant und Anruf, nur zur selben Strasse,
// in derselben Groesse begrenzt wie der Zaehler. Erfundene Strassen und Kennungen.
describe('createCallRepeats and the confirmed zone', () => {
  const ZONE = '55555555-5555-4555-8555-555555555555';
  const OTHER_ZONE = '66666666-6666-4666-8666-666666666666';
  const STREET = 'Musterstraße (erfunden)';

  it('knows the zone only for the same street, however it is written', () => {
    const call = createCallRepeats().of('t', 'call');
    call.confirmedZone.keep(STREET, ZONE);
    for (const same of [STREET, 'Musterstr. (erfunden)', '  musterstrasse   (ERFUNDEN) ']) {
      expect(call.confirmedZone.of(same), same).toBe(ZONE);
    }
    for (const other of ['Musterweg (erfunden)', 'Musterstraße', '']) {
      expect(call.confirmedZone.of(other), other).toBeUndefined();
    }
  });

  it('knows nothing before a zone is kept, and nothing after it is dropped', () => {
    const call = createCallRepeats().of('t', 'call');
    expect(call.confirmedZone.of(STREET)).toBeUndefined();
    call.confirmedZone.keep(STREET, ZONE);
    call.confirmedZone.drop();
    expect(call.confirmedZone.of(STREET)).toBeUndefined();
  });

  it('keeps only the latest zone of a call', () => {
    const call = createCallRepeats().of('t', 'call');
    call.confirmedZone.keep(STREET, ZONE);
    call.confirmedZone.keep('Musterweg (erfunden)', OTHER_ZONE);
    expect(call.confirmedZone.of(STREET)).toBeUndefined();
    expect(call.confirmedZone.of('Musterweg (erfunden)')).toBe(OTHER_ZONE);
  });

  it('keeps the zone across look-ups of the same call', () => {
    const repeats = createCallRepeats();
    repeats.of('t', 'call').confirmedZone.keep(STREET, ZONE);
    expect(repeats.of('t', 'call').confirmedZone.of(STREET)).toBe(ZONE);
  });

  it('shares nothing between restaurants or calls', () => {
    const repeats = createCallRepeats();
    repeats.of('a', 'call').confirmedZone.keep(STREET, ZONE);
    expect(repeats.of('b', 'call').confirmedZone.of(STREET)).toBeUndefined();
    expect(repeats.of('a', 'other').confirmedZone.of(STREET)).toBeUndefined();
    // Kein Trennzeichen in einer Kennung laesst zwei Anrufe gleich aussehen.
    expect(repeats.of('a:call', '').confirmedZone.of(STREET)).toBeUndefined();
    expect(repeats.of('a', 'call').confirmedZone.of(STREET)).toBe(ZONE);
  });

  it('forgets the zone of the call not heard of for longest instead of growing', () => {
    const repeats = createCallRepeats({ maxCalls: 2 });
    repeats.of('t', 'first').confirmedZone.keep(STREET, ZONE);
    repeats.of('t', 'second').confirmedZone.keep(STREET, ZONE);
    repeats.of('t', 'third').confirmedZone.keep(STREET, ZONE);
    expect(repeats.of('t', 'first').confirmedZone.of(STREET)).toBeUndefined();
    expect(repeats.of('t', 'third').confirmedZone.of(STREET)).toBe(ZONE);
  });

  it('forgets everything about a call at its end, and only about that call', () => {
    const repeats = createCallRepeats();
    const call = repeats.of('t', 'call');
    call.confirmedZone.keep(STREET, ZONE);
    call.count('x');
    call.count('x');
    repeats.of('t', 'other').confirmedZone.keep(STREET, OTHER_ZONE);
    repeats.of('u', 'call').count('x');

    repeats.end('t', 'call');

    expect(repeats.of('t', 'call').confirmedZone.of(STREET)).toBeUndefined();
    expect(repeats.of('t', 'call').count('x')).toBe(1);
    expect(repeats.of('t', 'other').confirmedZone.of(STREET)).toBe(OTHER_ZONE);
    expect(repeats.of('u', 'call').count('x')).toBe(2);
  });

  it('ends a call it never heard of without complaint', () => {
    expect(() => {
      createCallRepeats().end('t', 'unknown');
    }).not.toThrow();
  });
});
