import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { BenchCase } from '../src/case-schema.js';
import { checkRun, type RunFindings } from '../src/check-run.js';
import { itemOf } from '../src/expected.js';
import { mocksFor } from '../src/mocks.js';
import { createBenchServer, worldOf } from '../src/server.js';
import { templates } from '../src/template.js';
import { agent, answerFrom, call, caseOf, node, transcriptOf, user } from './fixtures.js';

// Ein Getränk, dessen Sorten nur als Auswahl auf der Karte stehen: Der Gast sagt „Zitronenlimo“, der Artikel heißt
// „Softdrink“. Der Server findet ihn über die Sorte und gibt sie gleich mit; ohne sie kommt kein Angebot zustande.

const template = templates().order;
const HELLO = agent(template.greeting);
const PIZZA = { dish: 'salami', size: 'groß' };
const LEMON = 'Zitronenlimo';

const drinkCase = (): BenchCase =>
  caseOf({
    expect: {
      order: {
        order_type: 'pickup',
        lines: [PIZZA, { dish: 'softdrink', choice: LEMON }],
        total_cents: 1300,
      },
    },
  });

const AnswerSchema = z.looseObject({
  say: z.string().default(''),
  summary: z.string().default(''),
  result: z.looseObject({
    outcome: z.string(),
    next_step: z.string(),
    item_id: z.string().optional(),
    choice_ids: z.array(z.string()).optional(),
    quote_id: z.string().optional(),
  }),
});
async function answerTo(name: string, args: Record<string, unknown>) {
  const mocks = await mocksFor(drinkCase(), template);
  return AnswerSchema.parse(JSON.parse(answerFrom(mocks, name, args) ?? '{}'));
}

const wantedItems = () => drinkCase().expect.order?.lines.map(itemOf) ?? [];

async function talkWith(drink: Record<string, unknown>): Promise<RunFindings> {
  const benchCase = drinkCase();
  const [pizza, softdrink] = wantedItems();
  const args = {
    order_type: 'pickup',
    items: [pizza, { ...softdrink, ...drink }],
    contact_name: 'Testkund',
  };
  const { summary, result } = await answerTo('quote_order', args);
  const said = [
    HELLO,
    user('Eine große Salami und eine Zitronenlimo zum Abholen. Testkund.'),
    call('check_menu_item', { query: LEMON }),
    call('quote_order', args),
    agent(`${summary} Soll ich das so bestellen?`),
    user('Ja.'),
    call('create_order', { quote_id: result.quote_id }),
    agent('Vielen Dank. Auf Wiederhören!'),
    node([...template.endNodeIds][0] ?? ''),
  ];
  return checkRun(benchCase, template, await transcriptOf(benchCase, template, said));
}

describe('Ein Getränk mit Sorten als Auswahl', () => {
  it.each([LEMON, 'zitronenlimo', `eine ${LEMON}`, `Softdrink ${LEMON}`, `${LEMON} Softdrink`])(
    'findet „%s“ mit der Sorte schon gesetzt',
    async (query) => {
      const [, softdrink] = wantedItems();
      const answer = await answerTo('check_menu_item', { query });
      expect(answer.result).toMatchObject({
        outcome: 'found',
        item_id: softdrink?.item_id,
        choice_ids: softdrink?.choice_ids,
      });
      expect(softdrink?.choice_ids).toHaveLength(1);
      expect(answer.say).toContain(LEMON);
    },
  );

  it('findet dasselbe über die Kennungen aus der Antwort', async () => {
    const [, softdrink] = wantedItems();
    const { result } = await answerTo('check_menu_item', {
      item_id: softdrink?.item_id,
      choice_ids: softdrink?.choice_ids,
    });
    expect(result).toMatchObject({ outcome: 'found', choice_ids: softdrink?.choice_ids });
  });

  it('fragt nach der Sorte, wenn der Gast nur das Getränk nennt', async () => {
    const { result, say } = await answerTo('check_menu_item', { query: 'Softdrink' });
    expect(result).toMatchObject({ outcome: 'choice_needed', next_step: 'ask_choice' });
    expect(say).toContain(LEMON);
  });

  it('besteht, wenn die KI die Sorte im Angebot weitergibt', async () => {
    expect(await talkWith({})).toMatchObject({ agent: [], bench: [] });
  });

  // Direkt am Server des Prüfstands: Die vorbereiteten Antworten kennen nur die erwartete Bestellung, eine Abweichung
  // bemerkt dort erst der Abgleich danach.
  it('nimmt kein Angebot ohne die Sorte an', async () => {
    const [pizza, softdrink] = wantedItems();
    const { choice_ids: _choice, ...bare } = softdrink ?? {};
    const answer = await createBenchServer(worldOf(drinkCase())).answer({
      name: 'quote_order',
      args: { order_type: 'pickup', items: [pizza, bare], contact_name: 'Testkund' },
    });
    expect(answer).toMatchObject({
      ok: true,
      result: { outcome: 'item_rejected', next_step: 'ask_choice' },
    });
  });

  it('bemerkt ein Angebot ohne die Sorte im Gespräch', async () => {
    const { agent: byAgent } = await talkWith({ choice_ids: undefined });
    expect(byAgent.join(' ')).toContain('nicht entstanden');
  });

  it('bemerkt eine andere Sorte als die bestellte', async () => {
    const other = itemOf({
      dish: 'softdrink',
      choice: 'Orangenlimo',
      quantity: 1,
      extras: [],
      without: [],
    });
    const { agent: byAgent } = await talkWith({ choice_ids: other.choice_ids });
    expect(byAgent.join(' ')).toContain('Positionen');
  });
});
