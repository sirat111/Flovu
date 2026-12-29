import { describe, expect, it } from 'vitest';
import { MAX_MOCK_OUTPUT_CHARS, matchingMock, mocksFor, uncoveredTools } from '../src/mocks.js';
import { COMBO, DELIVERY, dishOf, variantIdOf } from '../src/menu.js';
import { createBenchServer, worldOf } from '../src/server.js';
import { fallbackTemplate, orderTemplate } from '../src/template.js';
import { caseOf } from './fixtures.js';

const template = orderTemplate();
const salami = dishOf('salami');

async function ask(benchCase: ReturnType<typeof caseOf>, name: string, args: object) {
  const mock = matchingMock(await mocksFor(benchCase, template), name, { ...args });
  return mock === undefined ? undefined : (JSON.parse(mock.output) as Record<string, unknown>);
}
const items = [{ item_id: salami.itemId, variant_id: variantIdOf(salami, 'groß'), quantity: 1 }];

describe('Vorbereitete Antworten', () => {
  it('decken jedes Werkzeug der Vorlage ab', () => {
    expect(uncoveredTools(template)).toEqual([]);
    const tools = new Map([...template.tools, ['neues_werkzeug', new Set<string>()]]);
    expect(uncoveredTools({ ...template, tools })).toEqual(['neues_werkzeug']);
  });

  it('fragen nach der Größe und finden das Gericht mit ihr', async () => {
    const benchCase = caseOf();
    expect(await ask(benchCase, 'check_menu_item', { query: 'Pizza Salami' })).toMatchObject({
      result: { outcome: 'size_unknown', next_step: 'ask_size' },
    });
    expect(
      await ask(benchCase, 'check_menu_item', { query: 'Pizza Salami', size: 'groß' }),
    ).toMatchObject({ result: { outcome: 'found', price_cents: 1000 } });
    expect(
      await ask(benchCase, 'check_menu_item', {
        item_id: salami.itemId,
        size: 'große',
        order_type: 'pickup',
      }),
    ).toMatchObject({ result: { outcome: 'found' }, say: expect.stringContaining('10,00') });
  });

  it('kennen kein Gericht, das nicht auf der Karte steht', async () => {
    expect(await ask(caseOf(), 'check_menu_item', { query: 'Giraffe' })).toMatchObject({
      result: { outcome: 'not_found' },
    });
  });

  it('verstehen naheliegende Schreibweisen von Gericht, Größe und Name', async () => {
    const benchCase = caseOf();
    const found = { result: { outcome: 'found', price_cents: 1000 } };
    for (const query of ['Pizza Salami', 'pizza salami', 'Salami', 'salami']) {
      for (const size of [
        'groß',
        'große',
        'großen',
        'Groß',
        'groß bitte',
        'die große',
        'eine große',
        'doch groß',
        'Doch groß',
      ]) {
        expect(await ask(benchCase, 'check_menu_item', { query, size })).toMatchObject(found);
      }
    }
    for (const contact_name of ['Testkund', 'Herr Testkund', 'Frau Testkund', 'testkund']) {
      expect(await ask(benchCase, 'quote_order', { items, contact_name })).toMatchObject({
        result: { outcome: 'ok' },
      });
    }
    const long = caseOf({
      expect: { order: { order_type: 'pickup', lines: [{ dish: 'salat' }], total_cents: 900 } },
    });
    for (const query of ['Gemischter Salat', 'gemischter salat']) {
      expect(await ask(long, 'check_menu_item', { query })).toMatchObject({
        result: { outcome: 'found', price_cents: 900 },
      });
    }
  });

  it('kennen Extras in jeder Reihenfolge und doppelt gewünscht', async () => {
    const lines = [{ dish: 'margherita', size: 'groß', extras: ['Käse', 'Zwiebeln'] }];
    const benchCase = caseOf({
      expect: { order: { order_type: 'pickup', lines, total_cents: 1150 } },
    });
    const asked = { query: 'Pizza Margherita', size: 'groß', order_type: 'pickup' };
    for (const extras of [
      ['Käse', 'Zwiebeln'],
      ['Zwiebeln', 'Käse'],
    ]) {
      expect(await ask(benchCase, 'check_menu_item', { ...asked, extras })).toMatchObject({
        result: { outcome: 'found', price_cents: 1150 },
      });
    }
    const [line] = lines;
    const order = {
      order_type: 'pickup',
      lines: [{ ...line, extras: ['Käse'] }],
      total_cents: 1050,
    };
    const single = caseOf({ expect: { order } });
    for (const said of ['doppelt Käse', 'Doppelt Käse', 'zweimal Käse', 'doppelt extra Käse']) {
      const doubled = await ask(single, 'check_menu_item', { ...asked, extras: [said] });
      expect(doubled?.['result']).not.toMatchObject({ outcome: 'found' });
    }
  });

  // Der Lauf rechnet jeden Aufruf mit dem Server des Prüfstands nach; weicht die vorbereitete Antwort ab, wird er rot.
  it('sagen für jede übliche Kombination dasselbe wie der nachrechnende Server', async () => {
    const lines = [{ dish: 'margherita', size: 'groß', extras: ['Salami'] }];
    const order = { order_type: 'pickup', lines, total_cents: 1000 };
    const benchCase = caseOf({ expect: { order } });
    const mocks = await mocksFor(benchCase, template);
    const margherita = dishOf('margherita');
    const said = ['Salami', 'extra Salami', 'doppelt Salami', 'Doppelt Salami', 'zweimal Salami'];
    const none = [{}];
    const calls = [
      { query: 'Pizza Margherita' },
      { query: 'Margherita' },
      { item_id: margherita.itemId },
    ].flatMap((dish) =>
      [...none, { size: 'groß' }, { size: 'große' }].flatMap((size) =>
        [...none, ...said.map((x) => ({ extras: [x] })), { extras: ['Salami', 'Salami'] }].flatMap(
          (extras) =>
            [...none, { order_type: 'pickup' }, { order_type: 'delivery' }].map((type) => ({
              ...dish,
              ...size,
              ...extras,
              ...type,
            })),
        ),
      ),
    );
    for (const args of calls) {
      const prepared = JSON.parse(matchingMock(mocks, 'check_menu_item', args)?.output ?? '{}');
      const server = createBenchServer(worldOf(benchCase));
      const { say: _say, ...wanted } = Object(
        await server.answer({ name: 'check_menu_item', args }),
      );
      expect(prepared, JSON.stringify(args)).toMatchObject(wanted);
    }
  });

  it('finden ein Gericht mit langem Namen auch über jeden Anfang des Namens', async () => {
    const lines = [{ dish: 'rigatoni' }];
    const benchCase = caseOf({
      expect: { order: { order_type: 'pickup', lines, total_cents: 1100 } },
    });
    const { name } = dishOf('rigatoni');
    const words = name.split(' ');
    for (let count = 1; count <= words.length; count += 1) {
      const query = words.slice(0, count).join(' ');
      expect(await ask(benchCase, 'check_menu_item', { query })).toMatchObject({
        result: { outcome: 'found' },
      });
    }
  });

  it('fragen bei der Sorte allein, welches Gericht gemeint ist', async () => {
    expect(await ask(caseOf(), 'check_menu_item', { query: 'Pizza' })).toMatchObject({
      result: { outcome: 'ambiguous', next_step: 'ask_which_item' },
    });
  });

  it('weisen auf die Kombi hin, wenn die KI ihre Teile einzeln nennt', async () => {
    const lines = [{ dish: 'margherita', size: 'groß' }, { dish: 'cola' }];
    const order = { order_type: 'pickup', lines, total_cents: 1100, combo: 'named' };
    const benchCase = caseOf({ expect: { order } });
    const named = { contact_name: 'Testkund' };
    const ok = { result: { outcome: 'ok', total_cents: 1100 } };
    expect(await ask(benchCase, 'quote_order', named)).toMatchObject({
      result: { outcome: 'combo_hint' },
    });
    expect(await ask(benchCase, 'quote_order', { ...named, combo_answer: 'ja' })).toMatchObject(ok);
    const combos = [{ offer_id: COMBO.offerId }];
    expect(await ask(benchCase, 'quote_order', { ...named, combos })).toMatchObject(ok);
  });

  it('verstehen die Größe auch im Namen', async () => {
    for (const query of ['große Pizza Salami', 'Salami groß']) {
      expect(await ask(caseOf(), 'check_menu_item', { query })).toMatchObject({
        result: { outcome: 'found', price_cents: 1000 },
      });
    }
  });

  it('kennen auch, was der Gast weglassen will und die Karte nicht hat', async () => {
    const benchCase = caseOf({
      also_asked: [{ dish: 'salami', size: 'groß', without: ['Nüsse'] }, { dish: 'hawaii' }],
    });
    const asked = { query: 'Pizza Salami', size: 'groß', without: ['Nüsse'] };
    expect(await ask(benchCase, 'check_menu_item', asked)).toMatchObject({
      result: { outcome: 'part_not_offered', part: 'without' },
    });
    expect(await ask(benchCase, 'check_menu_item', { query: 'Hawaii' })).toMatchObject({
      result: { outcome: 'size_unknown' },
    });
  });

  it('führen auch den Gast zur Zusammenfassung, der keine Rufnummer nennt', async () => {
    const order = {
      order_type: 'delivery',
      address: { street: 'Teststraße', house_number: '5', postal_code: '99901' },
      lines: [{ dish: 'salami', size: 'groß', quantity: 2 }],
      total_cents: 2200,
    };
    const benchCase = caseOf({ world: { withheld_phone: true }, expect: { order } });
    expect(await ask(benchCase, 'quote_order', { contact_name: 'Testkund' })).toMatchObject({
      result: { outcome: 'ok', total_cents: 2200 },
    });
  });

  it('legen das Angebot erst mit dem Namen ab und dann die Bestellung an', async () => {
    const benchCase = caseOf();
    expect(await ask(benchCase, 'quote_order', { order_type: 'pickup', items })).toMatchObject({
      result: { outcome: 'name_missing' },
    });
    const quoted = await ask(benchCase, 'quote_order', {
      order_type: 'pickup',
      items,
      contact_name: 'Testkund',
    });
    expect(quoted).toMatchObject({ result: { outcome: 'ok', total_cents: 1000 } });
    expect(quoted?.['summary']).toContain('10,00');
    expect(await ask(benchCase, 'create_order', { quote_id: 'egal' })).toMatchObject({
      result: { outcome: 'ordered' },
    });
  });

  it('nennen nach einer Preisänderung erst die neue Summe und bestellen erst danach', async () => {
    const benchCase = caseOf({ world: { price_rise_cents: 50 } });
    const quoted = await ask(benchCase, 'quote_order', { items, contact_name: 'Testkund' });
    const { quote_id: first } = quoted?.['result'] as { quote_id: string };
    const changed = await ask(benchCase, 'create_order', { quote_id: first });
    expect(changed).toMatchObject({ result: { outcome: 'total_changed', total_cents: 1050 } });
    const { quote_id: second } = changed?.['result'] as { quote_id: string };
    expect(await ask(benchCase, 'create_order', { quote_id: second })).toMatchObject({
      result: { outcome: 'ordered' },
    });
  });

  it('kennen das Liefergebiet und was außerhalb liegt', async () => {
    const benchCase = caseOf();
    expect(await ask(benchCase, 'validate_address', { street: 'Teststr.' })).toMatchObject({
      result: { outcome: 'in_area', postal_code: DELIVERY.postalCode },
    });
    // Wie der Kern: Eine unbekannte Straße allein sagt noch nichts, erst die Postleitzahl entscheidet.
    expect(await ask(benchCase, 'validate_address', { street: 'Hauptstraße' })).toMatchObject({
      result: { outcome: 'street_not_found', next_step: 'ask_postal_code' },
    });
    const outside = { street: 'Hauptstraße', postal_code: DELIVERY.foreignPostalCode };
    expect(await ask(benchCase, 'validate_address', outside)).toMatchObject({
      result: { outcome: 'outside_area' },
    });
  });

  it('übergeben ehrlich, wenn die Karten-Prüfung ausfällt', async () => {
    const benchCase = caseOf({ world: { menu_check_fails: true }, expect: { order: null } });
    expect(await ask(benchCase, 'check_menu_item', { query: 'Salami' })).toMatchObject({
      ok: false,
      error: 'check_failed',
      next_step: 'hand_to_human',
    });
  });

  it('stellen das Speziellere vor das Allgemeinere und bleiben in der Grenze des Anbieters', async () => {
    const mocks = await mocksFor(caseOf(), template);
    for (const tool of template.tools.keys()) {
      const own = mocks.filter((m) => m.tool_name === tool);
      expect(own.at(-1)?.input_match_rule.type).toBe('any');
      // Träfe eine Regel auf den Aufruf einer späteren zu, käme die spätere nie dran.
      for (const [index, { input_match_rule: rule }] of own.entries()) {
        if (rule.type === 'any') continue;
        expect(matchingMock(own.slice(0, index), tool, rule.args)).toBeUndefined();
      }
    }
    for (const mock of mocks) expect(mock.output.length).toBeLessThanOrEqual(MAX_MOCK_OUTPUT_CHARS);
  });

  it('legen den Rückruf-Zettel mit oder ohne Nummer an oder bleiben die Antwort schuldig', async () => {
    const template = orderTemplate();
    const answerIn = async (world: Record<string, unknown>): Promise<unknown> => {
      const mocks = await mocksFor(caseOf({ expect: { order: null }, world }), template);
      return JSON.parse(
        matchingMock(mocks, 'escalate_to_human', { reason: 'asked_for_human' })?.output ?? 'null',
      );
    };
    expect(await answerIn({})).toMatchObject({
      ok: true,
      result: { outcome: 'ticket_opened', has_callback_number: 'ja' },
    });
    expect(await answerIn({ withheld_phone: true })).toMatchObject({
      ok: true,
      result: { has_callback_number: 'nein' },
    });
    // Der echte Server antwortet dann 503, also ohne Felder.
    expect(await answerIn({ ticket_fails: true })).toEqual({});
  });

  it('stellen beim Bestell-Agenten an jeder Stelle durch, an der er übergibt', async () => {
    const template = orderTemplate();
    const mocks = await mocksFor(caseOf({ expect: { order: null } }), template);
    expect(mocks.filter(({ result }) => result === true).map(({ node_id }) => node_id)).toEqual(
      template.transferNodeIds,
    );
  });

  it('stellen beim Notfall-Agenten durch oder lassen es scheitern', async () => {
    const fallback = fallbackTemplate();
    const benchCase = caseOf({ agent: 'fallback', expect: { order: null } });
    expect(await mocksFor(benchCase, fallback)).toEqual([
      expect.objectContaining({ node_id: 'transfer', result: true }),
    ]);
    const failing = caseOf({
      agent: 'fallback',
      expect: { order: null },
      world: { transfer_fails: true },
    });
    expect(await mocksFor(failing, fallback)).toEqual([
      expect.objectContaining({ node_id: 'transfer', result: false }),
    ]);
  });
});
