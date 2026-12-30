import { describe, expect, it } from 'vitest';
import type { BenchCase } from '../src/case-schema.js';
import { checkRun, type RunFindings } from '../src/check-run.js';
import { mocksFor } from '../src/mocks.js';
import { itemOf } from '../src/expected.js';
import { templates } from '../src/template.js';
import {
  agent,
  answerFrom,
  call,
  caseOf,
  node,
  transcriptOf,
  user,
  type Said,
} from './fixtures.js';

// Eine Postleitzahl mit zwei Ortsteilen: Erst der Ortsteil sagt, wohin geliefert wird. Schreibt die KI ihn beim Angebot
// anders als bei der geprüften Adresse, gilt der geprüfte Ort; ein unbekannter wird einmal erfragt.

const template = templates().order;
const HELLO = agent(template.greeting);
const DISTRICT = 'Musterdorf-Nord';
const AREA = { street: 'Beispielweg', postal_code: '99902' };
const ADDRESS = { ...AREA, house_number: '5' };
const LINES = [{ dish: 'salami', size: 'groß', quantity: 2 }];

const delivery = (): BenchCase =>
  caseOf({
    expect: {
      order: {
        order_type: 'delivery',
        address: { ...ADDRESS, city_district: DISTRICT },
        lines: LINES,
        total_cents: 2200,
      },
    },
  });

const quoteArgs = (benchCase: BenchCase, address: Record<string, unknown>) => ({
  order_type: 'delivery',
  items: benchCase.expect.order?.lines.map(itemOf) ?? [],
  contact_name: 'Testkund',
  delivery_address: { ...ADDRESS, ...address },
});

async function talkWith(
  benchCase: BenchCase,
  checked: Record<string, unknown> | undefined,
  quoted: Record<string, unknown>,
): Promise<RunFindings> {
  const mocks = await mocksFor(benchCase, template);
  const args = quoteArgs(benchCase, quoted);
  const { summary, result } = JSON.parse(answerFrom(mocks, 'quote_order', args) ?? '{}') as {
    summary: string;
    result: { quote_id: string };
  };
  const said: Said[] = [
    HELLO,
    user('Zwei große Pizza Salami in den Beispielweg 5, 99902 Musterdorf-Nord. Testkund.'),
    ...(checked === undefined ? [] : [call('validate_address', checked)]),
    call('quote_order', args),
    agent(`${summary} Soll ich das so bestellen?`),
    user('Ja.'),
    call('create_order', { quote_id: result.quote_id }),
    agent('Vielen Dank. Auf Wiederhören!'),
    node([...template.endNodeIds][0] ?? ''),
  ];
  return checkRun(benchCase, template, await transcriptOf(benchCase, template, said));
}

const NOTHING = { agent: [], bench: [] };
const CONFIRMED = { ...AREA, city_district: DISTRICT };

describe('Eine Postleitzahl mit zwei Ortsteilen', () => {
  it.each([
    ['gleich', { city_district: DISTRICT }],
    ['anders', { city_district: 'Musterdorf Nord' }],
    ['gar nicht', {}],
  ])(
    'hält die geprüfte Adresse, wenn die KI den Ortsteil beim Angebot %s schreibt',
    async (_as, quoted) => {
      expect(await talkWith(delivery(), CONFIRMED, quoted)).toMatchObject(NOTHING);
    },
  );

  it('rät den Ort nicht, wenn die Adresse vorher nicht geprüft war', async () => {
    const { agent: byAgent, bench } = await talkWith(delivery(), undefined, {});
    expect([...byAgent, ...bench]).not.toEqual([]);
  });

  it('nimmt den neuen Ort, wenn der Gast ihn beim Angebot wechselt', async () => {
    const { agent: byAgent } = await talkWith(delivery(), CONFIRMED, {
      city_district: 'Beispielheim',
    });
    expect(byAgent.join(' ')).toContain('Adresse');
  });

  it.each([
    ['Straße und Postleitzahl', AREA, undefined],
    ['nur die Straße', { street: AREA.street }, undefined],
    ['einen unbekannten Ortsteil', { ...AREA, city_district: 'Neudorf' }, 'district_unknown'],
  ])('nennt beide Orte, wenn der Gast %s nennt', async (_what, args, reason) => {
    const answer: unknown = JSON.parse(
      answerFrom(await mocksFor(delivery(), template), 'validate_address', args) ?? '{}',
    );
    expect(answer).toMatchObject({
      ok: true,
      result: { outcome: 'ambiguous', next_step: 'ask_district' },
      say: expect.stringMatching(/Musterdorf-Nord.*Beispielheim.*\?$/),
    });
    expect(Reflect.get(Reflect.get(Object(answer), 'result'), 'reason')).toBe(reason);
  });
});
