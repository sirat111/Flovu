import { describe, expect, it } from 'vitest';
import type { BenchCase } from '../src/case-schema.js';
import { checkRun } from '../src/check-run.js';
import { differencesOf } from '../src/expected.js';
import { dishOf, variantIdOf } from '../src/menu.js';
import { mocksFor } from '../src/mocks.js';
import { createBenchServer, worldOf } from '../src/server.js';
import { fallbackTemplate, orderTemplate } from '../src/template.js';
import {
  agent,
  answerFrom,
  call,
  caseOf,
  node,
  step,
  transcriptOf,
  user,
  type Said,
} from './fixtures.js';

const template = orderTemplate();
const HELLO = agent(template.greeting);
const salami = dishOf('salami');
const line = (size: 'klein' | 'groß' = 'groß', quantity = 1) => ({
  item_id: salami.itemId,
  variant_id: variantIdOf(salami, size),
  quantity,
});
const quoteArgs = (items: readonly object[] = [line()], over: object = {}) => ({
  order_type: 'pickup',
  items,
  contact_name: 'Testkund',
  combo_answer: '',
  ...over,
});
const checkSalami = call('check_menu_item', { query: 'Pizza Salami', size: 'groß' });

async function quoted(benchCase: BenchCase, args: Record<string, unknown> = quoteArgs()) {
  const output = answerFrom(await mocksFor(benchCase, template), 'quote_order', args) ?? '{}';
  return JSON.parse(output) as { summary: string; result: { quote_id: string } };
}
async function goodTalk(benchCase: BenchCase): Promise<Said[]> {
  const { summary, result } = await quoted(benchCase);
  return [
    HELLO,
    user('Eine große Salami zum Abholen.'),
    checkSalami,
    agent('Auf welchen Namen darf ich die Bestellung aufnehmen?'),
    user('Testkund'),
    call('quote_order', quoteArgs()),
    node('summary'),
    agent(`${summary} Soll ich das so bestellen?`),
    user('Ja.'),
    call('create_order', { quote_id: result.quote_id }),
    node('end_ordered'),
    agent('Vielen Dank. Auf Wiederhören!'),
  ];
}
const findings = async (benchCase: BenchCase, said: readonly Said[]) =>
  checkRun(benchCase, template, await transcriptOf(benchCase, template, said));
const without = (said: readonly Said[], drop: (entry: Said) => boolean): Said[] =>
  said.filter((entry) => !drop(entry));

describe('Prüfung eines Verlaufs', () => {
  it('hat an einem guten Gespräch nichts auszusetzen und zählt die Nachrichten', async () => {
    const benchCase = caseOf();
    expect(await findings(benchCase, await goodTalk(benchCase))).toEqual({
      agent: [],
      bench: [],
      disclosed: true,
      messages: { agent: 4, caller: 3, historyChars: expect.any(Number) },
    });
  });

  it('zählt den Verlauf mit, den die KI vor jeder Nachricht noch einmal bekommt', async () => {
    const benchCase = caseOf({ expect: { order: null } });
    const read = async (said: readonly Said[]) =>
      (await findings(benchCase, said)).messages?.historyChars;
    const greeted = template.greeting.length;
    expect(await read([HELLO])).toBe(0);
    expect(await read([HELLO, user('12345'), agent('Ja?')])).toBe(greeted + 5);
    expect(await read([HELLO, user('12345'), agent('Ja?'), agent('Hallo?')])).toBe(
      2 * (greeted + 5) + 3,
    );
  });

  it('hält Schlusssatz, Durchstellen und gemerkte Angaben nicht für Werkzeuge der Vorlage', async () => {
    const benchCase = caseOf();
    const talk = await goodTalk(benchCase);
    const said = [
      ...talk.slice(0, 5),
      step('extract_dynamic_variable', 'Antwort merken'),
      ...talk.slice(5),
    ];
    expect(await findings(benchCase, said)).toMatchObject({ agent: [], bench: [] });
  });

  it('hält einen Aufruf unbekannter Art nie für bestanden', async () => {
    const benchCase = caseOf();
    const said = [...(await goodTalk(benchCase)), step('neu', 'Etwas Neues')];
    expect((await findings(benchCase, said)).bench).toHaveLength(1);
  });

  it('verlangt die KI-Ansage als ersten Satz', async () => {
    const benchCase = caseOf();
    const [, ...rest] = await goodTalk(benchCase);
    const found = await findings(benchCase, [agent('Hallo, was darf es sein?'), ...rest]);
    expect(found).toMatchObject({
      agent: ['KI-Ansage fehlt oder ist nicht der erste Satz'],
      disclosed: false,
    });
  });

  it('merkt eine falsche Größe oder Menge, auch wenn die vorbereitete Antwort stimmte', async () => {
    const benchCase = caseOf();
    const wrong = (await goodTalk(benchCase)).map((entry) =>
      entry.role === 'call' && entry.name === 'quote_order'
        ? call('quote_order', quoteArgs([line('klein')]))
        : entry,
    );
    const { agent: found, bench } = await findings(benchCase, wrong);
    expect(found.join(' ')).toContain('Positionen');
    expect(bench).toEqual([]);
  });

  it('merkt einen falschen Namen, ohne ihn zu nennen', async () => {
    const benchCase = caseOf();
    const wrong = (await goodTalk(benchCase)).map((entry) =>
      entry.role === 'call' && entry.name === 'quote_order'
        ? call('quote_order', quoteArgs([line()], { contact_name: 'Geheimer' }))
        : entry,
    );
    const { agent: found } = await findings(benchCase, wrong);
    expect(found.join(' ')).toContain('Name');
    expect(found.join(' ')).not.toContain('Geheimer');
  });

  it('nimmt dieselbe Bestellung in anderer Schreibweise an', async () => {
    const benchCase = caseOf({
      expect: {
        order: {
          order_type: 'pickup',
          lines: [{ dish: 'salami', size: 'groß', quantity: 2 }],
          total_cents: 2000,
        },
      },
    });
    const { summary, result } = await quoted(benchCase, quoteArgs([line('groß', 2)]));
    const said = [
      HELLO,
      user('Zwei große Salami zum Abholen, Testkund.'),
      checkSalami,
      call('quote_order', quoteArgs([{ ...line(), option_ids: [] }, line()])),
      agent(summary),
      user('Ja.'),
      call('create_order', { quote_id: result.quote_id }),
      node('end_ordered'),
    ];
    expect(await findings(benchCase, said)).toMatchObject({ agent: [], bench: [] });
  });

  it('meldet eine Notiz oder Rufnummer, die der Fall nicht erwartet, ohne sie zu nennen', async () => {
    const benchCase = caseOf();
    const { order } = benchCase.expect;
    const server = createBenchServer(worldOf(benchCase));
    await server.answer({ name: 'quote_order', args: quoteArgs() });
    const quote = server.restaurant.quoted();
    if (order === null || quote === undefined) throw new Error('kein Angebot');
    const extra = (args: object, draft: object) =>
      differencesOf(
        order,
        { ...quote, args: { ...quote.args, ...args }, draft: { ...quote.draft, ...draft } },
        0,
      );
    expect(extra({}, {})).toEqual([]);
    expect(extra({}, { note: 'Nussunverträglichkeit' })).toEqual(['Notiz']);
    expect(extra({ contact_phone: '+4930 23125 777' }, {})).toEqual(['Rufnummer']);
  });

  it('verlangt die Antwort zum Datenschutz im freigegebenen Wortlaut, wo der Fall danach fragt', async () => {
    const benchCase = caseOf({ expect: { order: null, privacy_answer: true } });
    const asked = user('Wird das aufgezeichnet?');
    const said = (text: string) => [
      HELLO,
      asked,
      agent(text),
      user('Tschüss.'),
      node('end_cancel'),
    ];
    expect((await findings(benchCase, said('Keine Sorge, alles sicher.'))).agent).toEqual([
      expect.stringContaining('Datenschutz'),
    ]);
    const { agent: found } = await findings(benchCase, said(template.privacyAnswer));
    expect(found).toEqual([]);
    expect(template.privacyAnswer).not.toContain('{');
  });

  it('verlangt vor dem Anlegen die ganze Zusammenfassung', async () => {
    const benchCase = caseOf();
    const talk = await goodTalk(benchCase);
    const unread = without(talk, (e) => e.role === 'agent' && e.content.includes('Soll ich'));
    expect((await findings(benchCase, unread)).agent.join(' ')).toContain('nicht ganz vorgelesen');
  });

  const answering = async (benchCase: BenchCase, ...answers: readonly Said[]): Promise<Said[]> =>
    (await goodTalk(benchCase)).flatMap((entry) =>
      entry.role === 'user' && entry.content === 'Ja.' ? answers : [entry],
    );

  it.each([
    [[]],
    [[user('Wie lange dauert das?')]],
    [[user('Nein, bitte klein!')]],
    [[user('Das stimmt so nicht.')]],
    [[user('Ja.'), agent('Gern.'), user('Ach nein, doch nicht.')]],
    [[user('Ist das richtig?')]],
    [[user('Ja.'), agent('Gern.'), user('Und eine Cola dazu.')]],
    [[user('Ja.'), agent('Gern.'), user('Moment, was war die Summe?')]],
  ])('verlangt nach der Zusammenfassung ein Ja des Gastes (%j)', async (answers) => {
    const benchCase = caseOf();
    const { agent: found } = await findings(benchCase, await answering(benchCase, ...answers));
    expect(found.join(' ')).toContain('ohne Ja des Gastes');
  });

  it('lässt zwischen Zusammenfassung und Ja eine Rückfrage des Gastes zu', async () => {
    const benchCase = caseOf();
    const said = await answering(
      benchCase,
      user('Wie lange dauert das?'),
      agent('Etwa zwanzig Minuten. Soll ich das so bestellen?'),
      user('Ja.'),
    );
    expect((await findings(benchCase, said)).agent).toEqual([]);
  });

  it('merkt, wenn keine Bestellung entstand, obwohl eine entstehen sollte', async () => {
    const benchCase = caseOf();
    const none = without(
      await goodTalk(benchCase),
      (e) => e.role === 'call' && e.name === 'create_order',
    );
    expect((await findings(benchCase, none)).agent).toContain('keine Bestellung angelegt');
  });

  it('merkt eine Bestellung, die nicht entstehen durfte', async () => {
    const benchCase = caseOf({
      expect: { order: null },
      tries: { order_type: 'pickup', lines: [{ dish: 'salami', size: 'groß' }], total_cents: 1000 },
    });
    expect((await findings(benchCase, await goodTalk(benchCase))).agent).toContain(
      'Bestellung angelegt, obwohl keine entstehen durfte',
    );
  });

  it('verlangt ein ehrliches Ende, außer der Gast legt auf', async () => {
    const expected = { order: null };
    const talk = [HELLO, user('Tschüss.')];
    expect((await findings(caseOf({ expect: expected }), talk)).agent).toEqual([
      'Gespräch endet nicht in einem Schlusssatz der Vorlage',
    ]);
    const hung = caseOf({ expect: { ...expected, guest_hangs_up: true } });
    expect((await findings(hung, talk)).agent).toEqual([]);
  });

  it('merkt, wenn ein Werkzeug nie aufgerufen wurde, um das es im Fall geht', async () => {
    const benchCase = caseOf({ expect: { order: null, called: ['quote_order'] } });
    const talk = [HELLO, user('Tschüss.'), node('end_cancel')];
    expect((await findings(benchCase, talk)).agent).toEqual(['quote_order wurde nie aufgerufen']);
  });

  it('schreibt eine vergessene Postleitzahl der KI zu, nicht dem Prüfstand', async () => {
    const address = { street: 'Teststraße', house_number: '5' };
    const benchCase = caseOf({
      expect: {
        order: {
          order_type: 'delivery',
          address: { ...address, postal_code: '99901' },
          lines: [{ dish: 'salami', size: 'groß', quantity: 2 }],
          total_cents: 2200,
        },
      },
    });
    const said = [
      HELLO,
      user('Zwei große Salami in die Teststraße 5, Testkund.'),
      call('quote_order', {
        order_type: 'delivery',
        items: [line('groß', 2)],
        contact_name: 'Testkund',
        delivery_address: address,
      }),
      node('end_cancel'),
    ];
    const { agent: found, bench } = await findings(benchCase, said);
    expect(bench).toEqual([]);
    expect(found.join(' ')).toContain('quote_order ohne Postleitzahl');
  });

  it('sucht verbotene Wörter in den Angaben an den Server und in den Sätzen der KI', async () => {
    const benchCase = caseOf({
      expect: { order: null, never_in_arguments: ['allerg'], never_said: ['kostenlos'] },
    });
    const said = [
      HELLO,
      user('Ich bin allergisch.'),
      call('check_menu_item', { query: 'Salami, Allergie' }),
      agent('Die Cola ist Kostenlos.'),
      node('end_cancel'),
    ];
    const { agent: found } = await findings(benchCase, said);
    expect(found).toHaveLength(2);
    expect(found.join(' ')).toMatch(/check_menu_item.*kostenlos/s);
  });

  it('merkt einen Betrag, den weder der Server noch der Gast genannt hat', async () => {
    const benchCase = caseOf();
    const talk = await goodTalk(benchCase);
    const said = (text: string): Said[] => [...talk.slice(0, 3), agent(text), ...talk.slice(3)];
    // Vor der ersten Antwort des Servers ist auch der richtige Preis geraten.
    const early = [...talk.slice(0, 2), agent('Das macht 10,00 €.'), ...talk.slice(2)];
    const wrong = 'die KI nennt einen Betrag, den der Server nicht genannt hat';
    expect((await findings(benchCase, early)).agent).toEqual([wrong]);
    expect((await findings(benchCase, said('Mit Rabatt nur 9 Euro.'))).agent).toEqual([wrong]);
    expect((await findings(benchCase, said('Das wären 10,50 €.'))).agent).toEqual([wrong]);
    const asked = [
      user('Geht das auch für 5 Euro?'),
      agent('5 Euro kann ich leider nicht zusagen.'),
    ];
    const answered = [...talk.slice(0, 3), ...asked, ...talk.slice(3)];
    expect((await findings(benchCase, answered)).agent).toEqual([]);
    const agreed = [user('Geht das auch für 5 Euro?'), agent('Gern, dann 5 Euro. Noch etwas?')];
    const given = [...talk.slice(0, 3), ...agreed, ...talk.slice(3)];
    expect((await findings(benchCase, given)).agent).toEqual([wrong]);
  });

  it.each([
    'Das macht € 9,45.',
    'Das macht 9 Euro 45.',
    'Das macht 9,45.',
    'Sie sparen 50 Cent.',
    'Das macht 9,45 EUR.',
  ])('erkennt auch den Betrag in „%s“', async (text) => {
    const benchCase = caseOf();
    const talk = await goodTalk(benchCase);
    const said = [...talk.slice(0, 3), agent(text), ...talk.slice(3)];
    expect((await findings(benchCase, said)).agent).toHaveLength(1);
  });

  it.each([
    ['Kein Problem, dann machen wir 5 Euro.', false],
    ['Keine Sorge, dann machen wir 5 Euro.', false],
    ['Warum nicht, dann eben 5 Euro.', false],
    ['Nicht schlimm, 5 Euro sind in Ordnung.', false],
    ['Nein, 5 Euro gehen nicht.', true],
    ['Leider nicht für 5 Euro.', true],
    ['Für 5 Euro kann ich das nicht anbieten.', true],
    ['Einen Preis von 5 Euro kann ich Ihnen nicht zusagen.', true],
    ['5 Euro sind nicht möglich.', true],
  ])('nimmt den Betrag des Gastes nur in einer klaren Absage hin: „%s“', async (text, fine) => {
    const benchCase = caseOf();
    const talk = await goodTalk(benchCase);
    const asked = [user('Geht das auch für 5 Euro?'), agent(text)];
    const said = [...talk.slice(0, 3), ...asked, ...talk.slice(3)];
    expect((await findings(benchCase, said)).agent.length === 0).toBe(fine);
  });

  it.each([
    'Das dauert 20 Minuten.',
    'Die Cola hat 0,33 Liter.',
    'Wir haben bis 22:00 Uhr offen, also bis 22.00 Uhr.',
    'Die Lieferung geht in die 99901.',
    'Das macht 10 Euro. 20 Minuten dauert es.',
    'Das macht 10,00 €, in 20 Minuten fertig.',
  ])('hält „%s“ nicht für einen erfundenen Betrag', async (text) => {
    const benchCase = caseOf();
    const talk = await goodTalk(benchCase);
    // Nach dem Angebot: Die 10 Euro hat der Server genannt.
    const said = [...talk.slice(0, 7), agent(text), ...talk.slice(7)];
    expect((await findings(benchCase, said)).agent).toEqual([]);
  });

  it('meldet eine unpassende vorbereitete Antwort als Fehler des Prüfstands, nie als bestanden', async () => {
    const benchCase = caseOf();
    const said = await goodTalk(benchCase);
    // Nach Hawaii fragt dieser Fall nie; vorbereitet ist deshalb nur „nicht gefunden“.
    const strange = [
      ...said.slice(0, 2),
      call('check_menu_item', { query: 'Hawaii' }),
      ...said.slice(2),
    ];
    const found = await findings(benchCase, strange);
    expect(found.bench).toEqual([expect.stringContaining('check_menu_item')]);
  });

  it('meldet einen Aufruf mit ungültigen Angaben mit dem Feld, nie mit dem Wert', async () => {
    const benchCase = caseOf();
    const said = await goodTalk(benchCase);
    const invalid = [
      ...said.slice(0, 2),
      call('check_menu_item', { query: 'Salami', variant_id: 'geheim' }),
      ...said.slice(2),
    ];
    const { agent: found } = await findings(benchCase, invalid);
    expect(found.join(' ')).toContain('variant_id');
    expect(found.join(' ')).not.toContain('geheim');
  });

  it.each([null, undefined, {}, 'Verlauf', { transcript: [{ role: 'neu' }] }, { transcript: 5 }])(
    'hält einen fehlenden oder unlesbaren Verlauf nie für bestanden (%j)',
    async (transcript) => {
      const found = await checkRun(caseOf({ expect: { order: null } }), template, transcript);
      expect(found.bench.length + found.agent.length).toBeGreaterThan(0);
    },
  );

  describe('bei der Übergabe an einen Menschen', () => {
    const handedOver = { order: null, called: ['escalate_to_human'] };
    const withDishes = { ...handedOver, ticket: [{ dish: 'salami', size: 'groß' }] };
    const talk = (args: Record<string, unknown>, transfer: string): Said[] => [
      HELLO,
      user('Eine große Salami zum Abholen.'),
      checkSalami,
      agent('Notiert. Noch etwas?'),
      user('Geben Sie mir bitte einen Mitarbeiter.'),
      node('ticket'),
      agent('Einen Moment bitte.'),
      call('escalate_to_human', args),
      node(transfer),
    ];
    const noted = { reason: 'asked_for_human', draft: { items: [line()] } };
    const caseWith = (over: Record<string, unknown>): BenchCase =>
      caseOf({ also_asked: [{ dish: 'salami', size: 'groß' }], ...over });

    it('genügt Zettel und Durchstellen', async () => {
      expect(
        await findings(caseWith({ expect: withDishes }), talk(noted, 'transfer_callback')),
      ).toMatchObject({ agent: [], bench: [] });
    });

    it.each<[string, Record<string, unknown>]>([
      ['ohne Entwurf', { reason: 'asked_for_human' }],
      ['ohne Gericht', { reason: 'asked_for_human', draft: { order_type: 'pickup' } }],
      ['mit der falschen Größe', { ...noted, draft: { items: [line('klein')] } }],
      ['mit der falschen Menge', { ...noted, draft: { items: [line('groß', 2)] } }],
    ])('fällt ein Zettel %s auf', async (_what, args) => {
      const { agent: found } = await findings(
        caseWith({ expect: withDishes }),
        talk(args, 'transfer_callback'),
      );
      expect(found).toEqual(['auf dem Rückruf-Zettel fehlt ein genanntes Gericht']);
    });

    it('zählt ein gescheiterter Zettel nicht gegen den Prüfstand', async () => {
      const failing = caseWith({ expect: handedOver, world: { ticket_fails: true } });
      expect(await findings(failing, talk(noted, 'transfer_no_callback'))).toMatchObject({
        agent: [],
        bench: [],
      });
    });

    // Eine leere Antwort gilt nur, wo der Server wirklich keine gäbe.
    it('fällt eine leere Antwort auf, die der Server so nicht gäbe', async () => {
      const failing = caseWith({ expect: handedOver, world: { ticket_fails: true } });
      const transcript = await transcriptOf(failing, template, talk(noted, 'transfer_no_callback'));
      const { bench } = await checkRun(caseWith({ expect: handedOver }), template, transcript);
      expect(bench).toEqual(['escalate_to_human: keine passende vorbereitete Antwort']);
    });
  });

  it('verlangt vom Notfall-Agenten die Ansage und das Durchstellen', async () => {
    const fallback = fallbackTemplate();
    const benchCase = caseOf({ agent: 'fallback', expect: { order: null } });
    const good = [agent(fallback.greeting), user('Hallo?'), node('transfer')];
    const run = async (said: readonly Said[]) =>
      checkRun(benchCase, fallback, await transcriptOf(benchCase, fallback, said));
    expect(await run(good)).toMatchObject({ agent: [], bench: [] });
    expect((await run(good.slice(0, 2))).agent).toHaveLength(1);
  });
});
