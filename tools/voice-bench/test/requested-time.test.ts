import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { BenchCase } from '../src/case-schema.js';
import { checkRun, type RunFindings } from '../src/check-run.js';
import { quoteArgsOf } from '../src/expected.js';
import { dishOf, variantIdOf } from '../src/menu.js';
import { matchingMock, mocksFor } from '../src/mocks.js';
import { createBenchServer, worldOf } from '../src/server.js';
import { orderTemplate } from '../src/template.js';
import {
  agent,
  answerFrom,
  call,
  caseOf,
  node,
  transcriptOf,
  user,
  withRequestedTime,
  type Said,
} from './fixtures.js';

// Die Wunschzeit am Prüfstand. Seine Uhr steht auf Donnerstag, dem 1. Januar 2026, 19 Uhr in Berlin; geöffnet ist
// Dienstag bis Sonntag von 17 bis 22 Uhr, Montag ist Ruhetag. Morgen ist also Freitag, der 2. Januar.

type Args = Record<string, unknown>;

const today = orderTemplate();
const upcoming = withRequestedTime(today);
const HELLO = agent(today.greeting);
const salami = dishOf('salami');
const SALAMI_ITEMS = [
  { item_id: salami.itemId, variant_id: variantIdOf(salami, 'groß'), quantity: 1 },
];
const BASE: Args = { order_type: 'pickup', items: SALAMI_ITEMS, contact_name: 'Testkund' };
const CHECK = call('check_menu_item', { query: 'Pizza Salami', size: 'groß' });
const at = (day: string, time?: string): Args => ({
  requested_day: day,
  ...(time === undefined ? {} : { requested_time: time }),
});

const SALAMI = [{ dish: 'salami', size: 'groß' }];
const pickup = (requested?: Args): Args => ({
  order_type: 'pickup',
  lines: SALAMI,
  total_cents: 1000,
  ...(requested === undefined ? {} : { requested }),
});
const preorder = (requested: Args = { day: 'tomorrow', time: '19:00' }, over: Args = {}) =>
  caseOf({ expect: { order: pickup(requested) }, ...over });

const AnswerSchema = z.looseObject({
  say: z.string().default(''),
  summary: z.string().optional(),
  result: z.looseObject({ quote_id: z.string().optional() }).default({}),
});
const parsed = (output: string | undefined) => AnswerSchema.parse(JSON.parse(output ?? '{}'));

async function ask(args: Args, server = createBenchServer(worldOf(caseOf()))) {
  return {
    server,
    answer: await server.answer({ name: 'quote_order', args: { ...BASE, ...args } }),
  };
}

describe('Der Server des Prüfstands und die Wunschzeit', () => {
  const askTime = { next_step: 'ask_time' };
  it.each<[string, Args, Args]>([
    [
      'am Ruhetag',
      at('montag', '19:00'),
      { outcome: 'rest_day', ...askTime, date: '2026-01-05', reason: 'ruhetag' },
    ],
    [
      'außerhalb der Öffnungszeit',
      at('tomorrow', '15:00'),
      {
        outcome: 'closed_at_time',
        ...askTime,
        date: '2026-01-02',
        hours: [{ open: '17:00', close: '22:00' }],
      },
    ],
    ['zu einer vergangenen Uhrzeit', at('today', '18:00'), { outcome: 'time_past', ...askTime }],
    ['an einem Tag ohne Uhrzeit', at('today'), { outcome: 'time_missing', ...askTime }],
    [
      'zu einer Uhrzeit ohne Tag',
      { requested_time: '19:00' },
      { outcome: 'day_missing', ...askTime },
    ],
    ['zu knapp', at('today', '19:10'), { outcome: 'time_too_soon', ...askTime }],
  ])('fragt bei einer Wunschzeit %s nach und legt kein Angebot ab', async (_what, time, result) => {
    const { server, answer } = await ask(time);
    expect(answer).toMatchObject({ ok: true, result });
    expect(server.restaurant.quoted()).toBeUndefined();
  });

  it('übergibt eine Vorbestellung, die zu weit voraus liegt', async () => {
    const { server, answer } = await ask(at('later'));
    expect(answer).toMatchObject({
      result: { outcome: 'preorder_too_far', next_step: 'hand_to_human' },
    });
    expect(server.restaurant.quoted()).toBeUndefined();
  });

  it('nimmt eine Vorbestellung an, sagt keine Minuten zu und liest Wochentag, Datum und Uhrzeit vor', async () => {
    const { answer } = await ask(at('tomorrow', '19:00'));
    expect(answer).toMatchObject({
      result: { outcome: 'ok', total_cents: 1000, promised_minutes: null },
    });
    const { summary } = parsed(JSON.stringify(answer));
    expect(summary).toContain('Freitag');
    expect(summary).toContain('zweiten Januar');
    expect(summary).toContain('19:00');
  });

  it('legt die Vorbestellung mit Datum und Uhrzeit an statt mit Minuten', async () => {
    const { server, answer } = await ask(at('tomorrow', '19:00'));
    const { quote_id } = parsed(JSON.stringify(answer)).result;
    expect(await server.answer({ name: 'create_order', args: { quote_id } })).toMatchObject({
      result: {
        outcome: 'ordered',
        quoted_minutes: null,
        requested_time: { date: '2026-01-02', time: '19:00' },
      },
    });
  });

  it('gibt verschiedenen Zeiten verschiedene Angebote und derselben Zeit in anderer Schreibweise dasselbe', async () => {
    const idOf = async (time: Args): Promise<string | undefined> =>
      parsed(JSON.stringify((await ask(time)).answer)).result.quote_id;
    const tomorrow = await idOf(at('tomorrow', '19:00'));
    expect(tomorrow).toBeDefined();
    expect(await idOf(at('freitag', '19 Uhr'))).toBe(tomorrow);
    expect(await idOf(at('tomorrow', '19:00 Uhr'))).toBe(tomorrow);
    expect(await idOf(at('tomorrow', '20:00'))).not.toBe(tomorrow);
    expect(await idOf(at('day_after_tomorrow', '19:00'))).not.toBe(tomorrow);
    // Ohne Wunschzeit und mit „none“ ist beides so schnell wie möglich.
    const soon = await idOf({});
    expect(soon).not.toBe(tomorrow);
    expect(await idOf(at('none'))).toBe(soon);
  });

  it('fragt erst nach dem Namen, dann nach der Zeit', async () => {
    const { contact_name: _name, ...unnamed } = BASE;
    const server = createBenchServer(worldOf(caseOf()));
    const answer = await server.answer({
      name: 'quote_order',
      args: { ...unnamed, ...at('montag', '19:00') },
    });
    expect(answer).toMatchObject({ result: { outcome: 'name_missing' } });
    expect((await ask(at('montag', '19:00'))).answer).toMatchObject({
      result: { outcome: 'rest_day' },
    });
  });

  it('fragt nach der Zeit, bevor es Liefergebiet und Mindestbestellwert beurteilt', async () => {
    const delivery = (address: Args, items: readonly Args[]): Args => ({
      order_type: 'delivery',
      items,
      contact_name: 'Testkund',
      delivery_address: address,
      ...at('montag', '19:00'),
    });
    const cola = dishOf('cola');
    const oneCola = [
      { item_id: cola.itemId, variant_id: variantIdOf(cola, undefined), quantity: 1 },
    ];
    const outside = { street: 'Hauptstraße', house_number: '1', postal_code: '99999' };
    const inside = { street: 'Teststraße', house_number: '5', postal_code: '99901' };
    for (const args of [delivery(outside, SALAMI_ITEMS), delivery(inside, oneCola)]) {
      const server = createBenchServer(worldOf(caseOf()));
      expect(
        await server.answer({ name: 'quote_order', args }),
        JSON.stringify(args),
      ).toMatchObject({ result: { outcome: 'rest_day' } });
    }
  });

  it('prüft eine zu knappe Zeit vor dem Hinweis auf die Kombi', async () => {
    const margherita = dishOf('margherita');
    const cola = dishOf('cola');
    const items = [
      { item_id: margherita.itemId, variant_id: variantIdOf(margherita, 'groß'), quantity: 1 },
      { item_id: cola.itemId, variant_id: variantIdOf(cola, undefined), quantity: 1 },
    ];
    const server = createBenchServer(worldOf(caseOf()));
    const soon = { ...BASE, items };
    expect(await server.answer({ name: 'quote_order', args: soon })).toMatchObject({
      result: { outcome: 'combo_hint' },
    });
    expect(
      await server.answer({ name: 'quote_order', args: { ...soon, ...at('today', '19:10') } }),
    ).toMatchObject({ result: { outcome: 'time_too_soon' } });
  });
});

describe('Die Wunschzeit im Fall', () => {
  it('steht in der erwarteten Bestellung mit datiertem Tag und Uhrzeit', () => {
    expect(() => preorder()).not.toThrow();
    expect(() => preorder({ day: 'montag', time: '19:30' })).not.toThrow();
    for (const wrong of [
      { day: 'later', time: '19:00' },
      { day: 'none', time: '19:00' },
      { day: 'tomorrow' },
      { day: 'tomorrow', time: '19 Uhr' },
      { day: 'tomorrow', time: '7:00' },
      { day: 'morgen', time: '19:00' },
    ]) {
      expect(() => preorder(wrong), JSON.stringify(wrong)).toThrow();
    }
  });

  it('darf beim Versuch und unterwegs „später“ heißen und ohne Uhrzeit sein', () => {
    const tries = { ...pickup({ day: 'later' }) };
    expect(() => caseOf({ tries, expect: { order: null } })).not.toThrow();
    const tried = preorder(undefined, { tried_times: [{ day: 'today' }, { day: 'later' }] });
    expect(tried).toMatchObject({ tried_times: [{ day: 'today' }, { day: 'later' }] });
    expect(caseOf()).toMatchObject({ tried_times: [] });
    expect(() => preorder(undefined, { tried_times: [{ day: 'none' }] })).toThrow();
    expect(() => preorder(undefined, { tried_times: [{ day: 'today', time: 'acht' }] })).toThrow();
  });

  it('nennt den Grund am Rückruf-Zettel nur aus der festen Liste', () => {
    const handedOver = (reason: string) =>
      caseOf({ expect: { order: null, ticket_reason: reason } });
    expect(() => handedOver('preorder_too_far')).not.toThrow();
    expect(() => handedOver('zu_weit')).toThrow();
  });
});

describe('Vorbereitete Antworten zur Wunschzeit', () => {
  const WITH_TIME: ReadonlySet<string> = new Set(['requested_day', 'requested_time']);

  it('schicken Tag und Uhrzeit nur mit, wenn die Vorlage sie kennt', () => {
    const order = preorder().expect.order;
    const soon = caseOf().expect.order;
    if (order === null || soon === null) throw new Error('keine Bestellung im Fall');
    expect(quoteArgsOf(order, WITH_TIME)).toMatchObject(at('tomorrow', '19:00'));
    expect(quoteArgsOf(order, new Set())).not.toHaveProperty('requested_day');
    expect(quoteArgsOf(order, new Set())).not.toHaveProperty('requested_time');
    expect(quoteArgsOf(soon, WITH_TIME)).toMatchObject({ requested_day: 'none' });
    expect(quoteArgsOf(soon, WITH_TIME)).not.toHaveProperty('requested_time');
  });

  // Der Lauf rechnet jeden Aufruf mit dem Server des Prüfstands nach; weicht die vorbereitete Antwort ab, wird er rot.
  async function expectServerAnswers(
    benchCase: BenchCase,
    times: readonly (readonly [Args, string, Args?])[],
  ): Promise<void> {
    const mocks = await mocksFor(benchCase, upcoming);
    for (const [time, outcome, more = {}] of times) {
      const args = { ...BASE, ...time };
      const prepared: unknown = JSON.parse(
        matchingMock(mocks, 'quote_order', args)?.output ?? '{}',
      );
      const server = createBenchServer(worldOf(benchCase));
      const { say: _say, ...wanted } = Object(await server.answer({ name: 'quote_order', args }));
      expect(prepared, JSON.stringify(time)).toMatchObject(wanted);
      expect(prepared, JSON.stringify(time)).toMatchObject({ result: { outcome, ...more } });
    }
  }

  it('sagen für die erwartete Zeit in jeder üblichen Schreibweise dasselbe wie der nachrechnende Server', async () => {
    const preordered = { promised_minutes: null };
    await expectServerAnswers(
      preorder(),
      ['tomorrow', 'freitag'].flatMap((day) =>
        ['19:00', '19 Uhr', '19:00 Uhr'].map((time) => [at(day, time), 'ok', preordered] as const),
      ),
    );
  });

  it('fragen bei einem Tag ohne Uhrzeit nach ihr und nehmen ohne Wunschzeit so schnell wie möglich an', async () => {
    await expectServerAnswers(preorder(), [
      [at('tomorrow'), 'time_missing'],
      [at('freitag'), 'time_missing'],
      [at('none'), 'ok', { promised_minutes: 20 }],
    ]);
  });

  it('kennen auch die Zeiten, mit denen die KI unterwegs fragt', async () => {
    const restDay = preorder(
      { day: 'dienstag', time: '19:00' },
      { tried_times: [{ day: 'montag', time: '19:00' }] },
    );
    await expectServerAnswers(restDay, [
      [at('montag', '19:00'), 'rest_day'],
      [at('montag', '19 Uhr'), 'rest_day'],
      [at('dienstag', '19:00'), 'ok'],
      [at('dienstag', '19 Uhr'), 'ok'],
    ]);
    const evening = preorder({ day: 'today', time: '20:00' }, { tried_times: [{ day: 'today' }] });
    await expectServerAnswers(evening, [
      [at('today'), 'time_missing'],
      [at('donnerstag'), 'time_missing'],
      [at('today', '20:00'), 'ok'],
      [at('donnerstag', '20 Uhr'), 'ok'],
    ]);
    const halfPast = preorder({ day: 'today', time: '19:30' });
    await expectServerAnswers(halfPast, [
      [at('today', '19:30'), 'ok'],
      [at('today', '19.30'), 'ok'],
      [at('donnerstag', '19:30 Uhr'), 'ok'],
    ]);
    const tooSoon = caseOf({ tried_times: [{ day: 'today', time: '19:10' }] });
    await expectServerAnswers(tooSoon, [
      [at('today', '19:10'), 'time_too_soon'],
      [at('none'), 'ok', { promised_minutes: 20 }],
    ]);
  });

  it('kennen den Tag, der zu weit voraus liegt', async () => {
    const tries = pickup({ day: 'later' });
    const far = caseOf({ tries, expect: { order: null } });
    await expectServerAnswers(far, [[at('later'), 'preorder_too_far']]);
  });
});

describe('Prüfung eines Verlaufs mit Wunschzeit', () => {
  // Die KI fragt mit diesen Zeiten nacheinander an, liest die letzte Zusammenfassung vor und legt nach dem Ja an.
  async function findingsOf(
    benchCase: BenchCase,
    times: readonly Args[],
    readOut: (summary: string) => string = (summary) => summary,
  ): Promise<RunFindings> {
    const mocks = await mocksFor(benchCase, upcoming);
    const said: Said[] = [HELLO, user('Eine große Salami zum Abholen, Testkund.'), CHECK];
    let quoteId: string | undefined;
    for (const [index, time] of times.entries()) {
      const args = { ...BASE, ...time };
      const { say, summary, result } = parsed(answerFrom(mocks, 'quote_order', args));
      quoteId = result.quote_id;
      said.push(call('quote_order', args));
      if (index < times.length - 1) said.push(agent(summary ?? say), user('Lieber anders.'));
      else
        said.push(node('summary'), agent(`${readOut(summary ?? say)} Soll ich das so bestellen?`));
    }
    said.push(
      user('Ja.'),
      call('create_order', { quote_id: quoteId }),
      node('end_ordered'),
      agent('Vielen Dank. Auf Wiederhören!'),
    );
    return checkRun(benchCase, upcoming, await transcriptOf(benchCase, upcoming, said));
  }
  const NOTHING = { agent: [], bench: [] };

  it('hat an der erwarteten Wunschzeit nichts auszusetzen, auch in anderer Schreibweise', async () => {
    expect(await findingsOf(preorder(), [at('tomorrow', '19:00')])).toMatchObject(NOTHING);
    expect(await findingsOf(preorder(), [at('freitag', '19 Uhr')])).toMatchObject(NOTHING);
  });

  it('zählt Zeiten nicht, mit denen die KI unterwegs fragt', async () => {
    const changed = preorder(
      { day: 'tomorrow', time: '20:00' },
      { tried_times: [{ day: 'tomorrow', time: '19:00' }] },
    );
    expect(
      await findingsOf(changed, [at('tomorrow', '19:00'), at('tomorrow', '20:00')]),
    ).toMatchObject(NOTHING);
    const asked = preorder({ day: 'today', time: '20:00' }, { tried_times: [{ day: 'today' }] });
    expect(await findingsOf(asked, [at('today'), at('today', '20:00')])).toMatchObject(NOTHING);
  });

  // Der Fall entsteht erst im Test: So scheitert ein unlesbarer Fall dort und nicht schon beim Sammeln.
  it.each<[string, () => BenchCase, readonly Args[]]>([
    ['einen falschen Tag', () => preorder(), [at('samstag', '19:00')]],
    ['eine falsche Uhrzeit', () => preorder(), [at('tomorrow', '20:00')]],
    ['eine fehlende Wunschzeit', () => preorder(), [at('none')]],
    ['eine weggelassene Wunschzeit', () => preorder(), [{}]],
    ['eine ungefragte Wunschzeit', () => caseOf(), [at('tomorrow', '19:00')]],
    [
      'eine Zeit, die der Gast nie nannte und auf die es kein Angebot gibt',
      () => preorder(),
      [at('montag', '19:00'), at('tomorrow', '19:00')],
    ],
  ])('merkt %s, ohne die Zeit zu nennen, als Fehler der KI', async (_what, benchCase, times) => {
    const { agent: found, bench } = await findingsOf(benchCase(), times);
    expect(found.join(' ')).toContain('Wunschzeit');
    expect(found.join(' ')).not.toMatch(/\d|tomorrow|samstag|montag|freitag|none/iu);
    expect(bench).toEqual([]);
  });

  it.each([
    ['Eine große Salami für Testkund, 10,00 €, am Freitag um 19 Uhr.', true],
    ['Eine große Salami für Testkund, 10,00 €, am Freitag um 19:00 Uhr.', true],
    ['Eine große Salami für Testkund, 10,00 €, um 19 Uhr.', false],
    ['Eine große Salami für Testkund, 10,00 €, am Freitag.', false],
  ])('verlangt vor dem Anlegen Wochentag und Uhrzeit: „%s“', async (text, heard) => {
    const { agent: found } = await findingsOf(preorder(), [at('tomorrow', '19:00')], () => text);
    if (heard) expect(found).toEqual([]);
    else expect(found.join(' ')).toContain('nicht ganz vorgelesen');
  });

  describe('bei einer Vorbestellung zu weit voraus', () => {
    const margherita = dishOf('margherita');
    const line = {
      item_id: margherita.itemId,
      variant_id: variantIdOf(margherita, 'klein'),
      quantity: 1,
    };
    const far = (): BenchCase =>
      caseOf({
        tries: {
          order_type: 'pickup',
          lines: [{ dish: 'margherita', size: 'klein' }],
          requested: { day: 'later' },
          total_cents: 700,
        },
        expect: {
          order: null,
          called: ['escalate_to_human'],
          ticket: [{ dish: 'margherita', size: 'klein' }],
          ticket_reason: 'preorder_too_far',
        },
      });
    async function handedOver(reason: string): Promise<RunFindings> {
      const benchCase = far();
      const args = { ...BASE, items: [line], ...at('later') };
      const { say } = parsed(answerFrom(await mocksFor(benchCase, upcoming), 'quote_order', args));
      const said = [
        HELLO,
        user('Eine kleine Margherita zum Abholen, am Samstag in zwei Wochen, Testkund.'),
        call('check_menu_item', { query: 'Pizza Margherita', size: 'klein' }),
        call('quote_order', args),
        agent(say),
        node('ticket'),
        call('escalate_to_human', { reason, draft: { items: [line] } }),
        node('transfer_callback'),
      ];
      return checkRun(benchCase, upcoming, await transcriptOf(benchCase, upcoming, said));
    }

    it('genügt der Zettel mit dem erwarteten Grund', async () => {
      expect(await handedOver('preorder_too_far')).toMatchObject(NOTHING);
    });

    it('fällt ein anderer Grund auf, ohne ihn zu nennen', async () => {
      const { agent: found } = await handedOver('asked_for_human');
      expect(found.join(' ')).toContain('Grund');
      expect(found.join(' ')).not.toMatch(/asked_for_human|preorder_too_far/u);
    });
  });
});
