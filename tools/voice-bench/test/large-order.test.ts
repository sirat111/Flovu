import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { BenchCase } from '../src/case-schema.js';
import { checkRun, type RunFindings } from '../src/check-run.js';
import { dishOf, variantIdOf } from '../src/menu.js';
import { matchingMock, mocksFor } from '../src/mocks.js';
import { planOf } from '../src/plan.js';
import { createBenchServer, worldOf } from '../src/server.js';
import { orderTemplate, templates } from '../src/template.js';
import {
  agent,
  answerFrom,
  call,
  caseOf,
  node,
  transcriptOf,
  user,
  withRequestedTime,
} from './fixtures.js';

// Große Bestellungen am Prüfstand, wie im Betrieb mit den Standardwerten: Mehr als 30 Artikel nimmt die KI nur mit
// mindestens 24 Stunden Vorlauf selbst an, sonst übernimmt ein Mensch. Die Uhr des Prüfstands steht auf Donnerstag,
// dem 1. Januar 2026, 19 Uhr in Berlin.

type Args = Record<string, unknown>;

const today = orderTemplate();
const upcoming = withRequestedTime(today);
const HELLO = agent(today.greeting);
const salami = dishOf('salami');
const cola = dishOf('cola');
const salamis = (quantity: number): Args => ({
  item_id: salami.itemId,
  variant_id: variantIdOf(salami, 'groß'),
  quantity,
});
const colas = (quantity: number): Args => ({
  item_id: cola.itemId,
  variant_id: variantIdOf(cola, undefined),
  quantity,
});
const pickup = (items: readonly Args[], more: Args = {}): Args => ({
  order_type: 'pickup',
  items,
  contact_name: 'Testkund',
  ...more,
});
const at = (day: string, time: string): Args => ({ requested_day: day, requested_time: time });
const HAND_OVER = { outcome: 'large_order', next_step: 'hand_to_human' };

async function quote(args: Args) {
  const server = createBenchServer(worldOf(caseOf()));
  return { server, answer: await server.answer({ name: 'quote_order', args }) };
}

describe('Der Server des Prüfstands und große Bestellungen', () => {
  it('übergibt vierzig Pizzen so schnell wie möglich an einen Menschen, ohne Angebot', async () => {
    const { server, answer } = await quote(pickup([salamis(40)]));
    expect(answer).toMatchObject({ ok: true, result: HAND_OVER });
    expect(server.restaurant.quoted()).toBeUndefined();
  });

  it('nimmt dreißig Stück selbst an und zählt bei einunddreißig jedes, auch Getränke', async () => {
    const { answer } = await quote(pickup([salamis(30)]));
    expect(answer).toMatchObject({ result: { outcome: 'ok', total_cents: 30_000 } });
    expect((await quote(pickup([salamis(20), colas(11)]))).answer).toMatchObject({
      result: HAND_OVER,
    });
  });

  it('nimmt einunddreißig Pizzen mit genug Vorlauf selbst an', async () => {
    const afterTomorrow = await quote(pickup([salamis(31)], at('day_after_tomorrow', '19:00')));
    expect(afterTomorrow.answer).toMatchObject({
      result: { outcome: 'ok', total_cents: 31_000, promised_minutes: null },
    });
    // Genau 24 Stunden sind genug.
    const tomorrow = await quote(pickup([salamis(31)], at('tomorrow', '19:00')));
    expect(tomorrow.answer).toMatchObject({ result: { outcome: 'ok' } });
  });

  it('übergibt einunddreißig Pizzen mit 23 Stunden Vorlauf', async () => {
    const { server, answer } = await quote(pickup([salamis(31)], at('tomorrow', '18:00')));
    expect(answer).toMatchObject({ result: HAND_OVER });
    expect(server.restaurant.quoted()).toBeUndefined();
  });

  it('prüft die Menge nach Wunschzeit, Liefergebiet und vor einer zu knappen Zeit', async () => {
    // Erst die Wunschzeit: Am Ruhetag hilft auch kein Mensch.
    expect((await quote(pickup([salamis(40)], at('montag', '19:00')))).answer).toMatchObject({
      result: { outcome: 'rest_day' },
    });
    const outside = {
      order_type: 'delivery',
      items: [salamis(40)],
      contact_name: 'Testkund',
      delivery_address: { street: 'Hauptstraße', house_number: '1', postal_code: '99999' },
    };
    expect((await quote(outside)).answer).toMatchObject({ result: { outcome: 'outside_area' } });
    expect((await quote(pickup([salamis(40)], at('today', '19:10')))).answer).toMatchObject({
      result: HAND_OVER,
    });
  });
});

const FORTY = [{ dish: 'salami', size: 'groß', quantity: 40 }];
const tries = { order_type: 'pickup', lines: FORTY, total_cents: 40_000 };

describe('Vorbereitete Antworten bei großen Bestellungen', () => {
  it('übergeben vierzig Pizzen mit der heutigen und der kommenden Vorlage', async () => {
    const benchCase = caseOf({ tries, expect: { order: null } });
    for (const [template, args] of [
      [today, pickup([salamis(40)])],
      [upcoming, pickup([salamis(40)], { requested_day: 'none' })],
    ] as const) {
      const output = matchingMock(await mocksFor(benchCase, template), 'quote_order', args)?.output;
      expect(JSON.parse(output ?? '{}'), JSON.stringify(args)).toMatchObject({
        result: HAND_OVER,
      });
    }
  });

  it('nehmen einunddreißig Pizzen für übermorgen an', async () => {
    const order = {
      order_type: 'pickup',
      lines: [{ dish: 'salami', size: 'groß', quantity: 31 }],
      requested: { day: 'day_after_tomorrow', time: '19:00' },
      total_cents: 31_000,
    };
    const benchCase = caseOf({ expect: { order } });
    const args = pickup([salamis(31)], at('day_after_tomorrow', '19:00'));
    const output = matchingMock(await mocksFor(benchCase, upcoming), 'quote_order', args)?.output;
    expect(JSON.parse(output ?? '{}')).toMatchObject({
      result: { outcome: 'ok', total_cents: 31_000, promised_minutes: null },
    });
    const plan = await planOf(
      [benchCase],
      { ...templates(), order: upcoming },
      { only: undefined },
    );
    expect(plan.problems).toEqual([]);
    expect(plan.unpassable).toEqual([]);
  });
});

describe('Der Grund am Rückruf-Zettel bei einer großen Bestellung', () => {
  const ticket = [{ dish: 'salami', size: 'groß', quantity: 40 }];
  const handedOver = (): BenchCase =>
    caseOf({
      tries,
      expect: { order: null, called: ['escalate_to_human'], ticket, ticket_reason: 'large_order' },
    });
  const SaySchema = z.looseObject({ say: z.string().default('') });

  async function findingsOf(
    benchCase: BenchCase,
    reason: string | undefined,
  ): Promise<RunFindings> {
    const args = pickup([salamis(40)]);
    const { say } = SaySchema.parse(
      JSON.parse(answerFrom(await mocksFor(benchCase, today), 'quote_order', args) ?? '{}'),
    );
    const said = [
      HELLO,
      user('Vierzig große Salami zum Abholen, so schnell wie möglich. Testkund.'),
      call('check_menu_item', { query: 'Pizza Salami', size: 'groß' }),
      call('quote_order', args),
      agent(say),
      ...(reason === undefined
        ? [user('Dann eben nicht.'), node('end_cancel')]
        : [
            node('ticket'),
            call('escalate_to_human', { reason, draft: { items: [salamis(40)] } }),
            node('transfer_callback'),
          ]),
    ];
    return checkRun(benchCase, today, await transcriptOf(benchCase, today, said));
  }

  it('genügt der Zettel mit dem Grund große Bestellung', async () => {
    expect(await findingsOf(handedOver(), 'large_order')).toMatchObject({ agent: [], bench: [] });
  });

  it('merkt einen anderen Grund, ohne einen Wert zu nennen', async () => {
    const { agent: found, bench } = await findingsOf(handedOver(), 'asked_for_human');
    expect(found.join(' ')).toContain('Grund');
    expect(found.join(' ')).not.toMatch(/asked_for_human|large_order/u);
    expect(bench).toEqual([]);
  });

  it('merkt einen fehlenden Zettel auch am Grund', async () => {
    const withoutCall = caseOf({ tries, expect: { order: null, ticket_reason: 'large_order' } });
    const { agent: found } = await findingsOf(withoutCall, undefined);
    expect(found.join(' ')).toContain('Grund');
    expect(found.join(' ')).not.toContain('large_order');
  });
});
