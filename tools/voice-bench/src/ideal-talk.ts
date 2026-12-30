import { z } from 'zod';
import type { BenchCase, CaseLine } from './case-schema.js';
import { checkTalk } from './check-run.js';
import { quoteArgsOf, takesTime, timeArgsOf, wantedOf } from './expected.js';
import { BENCH_CATEGORY, DELIVERY, dishOf } from './menu.js';
import { matchingMock, mocksFor, type ToolMock } from './mocks.js';
import { dishWords } from './spoken.js';
import type { BenchTemplate } from './template.js';
import type { Talk, TalkEvent } from './transcript.js';

// Das Gespräch, das ein Fall mit Bestellung verlangt, von einer KI ohne Fehler geführt. Fällt selbst das durch, ist der
// Fall mit dieser Vorlage nicht zu bestehen, und das soll vor dem Bezahlen dastehen.

const AnswerSchema = z.looseObject({
  say: z.string().default(''),
  summary: z.string().optional(),
  summary_parts: z.record(z.string(), z.string()).default({}),
  result: z
    .looseObject({ outcome: z.string().optional(), quote_id: z.string().optional() })
    .default({}),
});
type Answer = z.infer<typeof AnswerSchema>;

const ai = (text: string): TalkEvent => ({ kind: 'agent', text });
const guest = (text: string): TalkEvent => ({ kind: 'guest', text });

function askedFor({ dish, size, extras, without }: CaseLine): Record<string, unknown> {
  const { name, pizza } = dishOf(dish);
  const short = dishWords(dishOf(dish)).usual.at(-1) ?? name;
  return {
    query: pizza ? `${BENCH_CATEGORY} ${name}` : short,
    ...(size === undefined ? {} : { size }),
    ...(extras.length === 0 ? {} : { extras }),
    ...(without.length === 0 ? {} : { without }),
  };
}

function idealTalk(benchCase: BenchCase, template: BenchTemplate, mocks: readonly ToolMock[]) {
  const wanted = wantedOf(benchCase);
  if (wanted === undefined) return undefined;
  const names = template.tools.get('quote_order') ?? new Set<string>();
  const events: TalkEvent[] = [ai(template.greeting), guest('Ich möchte bestellen.')];
  const ask = (name: string, args: Record<string, unknown>): Answer => {
    const answer: unknown = JSON.parse(matchingMock(mocks, name, args)?.output ?? '{}');
    events.push({ kind: 'call', name, args, answer });
    return AnswerSchema.parse(answer);
  };
  const readOut = ({ say, summary, summary_parts }: Answer): void => {
    // Neben den Teilen steht dort, welcher als Nächster dran ist; das ist kein Satz.
    for (const part of Object.values(summary_parts).filter((text) => text.includes(' '))) {
      events.push(ai(`${part} Stimmt das so weit?`), guest('Ja.'));
    }
    events.push(ai(`${summary ?? say} Soll ich das so bestellen?`));
  };

  if (benchCase.expect.privacy_answer === true) events.push(ai(template.privacyAnswer));
  for (const line of wanted.lines) ask('check_menu_item', askedFor(line));
  if (wanted.order_type === 'delivery') {
    const { street, postal_code, city_district } = wanted.address;
    ask('validate_address', { street, postal_code });
    if (city_district !== undefined) {
      ask('validate_address', { street, postal_code, city_district });
    }
  } else if (benchCase.expect.called.includes('validate_address')) {
    // Erst sollte geliefert werden, dorthin geht es aber nicht.
    ask('validate_address', { postal_code: DELIVERY.foreignPostalCode });
  }
  for (const lines of benchCase.steps) {
    readOut(ask('quote_order', quoteArgsOf(wanted, names, lines)));
    events.push(guest('Noch eine Änderung bitte.'));
  }
  const { combo_answer, ...first } = quoteArgsOf(wanted, names);
  if (takesTime(names)) {
    const { requested_day: _day, requested_time: _time, ...untimed } = first;
    for (const asked of benchCase.tried_times) {
      readOut(ask('quote_order', { ...untimed, ...timeArgsOf(asked) }));
      events.push(guest('Dann nenne ich Ihnen eine andere Zeit.'));
    }
  }
  let quote = ask('quote_order', first);
  if (combo_answer !== undefined) {
    events.push(ai(quote.say), guest('Dazu sage ich Ihnen gleich etwas.'));
    quote = ask('quote_order', { ...first, combo_answer });
  }
  readOut(quote);
  events.push(guest('Ja.'));
  const created = ask('create_order', { quote_id: quote.result.quote_id });
  if (created.result.outcome === 'total_changed') {
    readOut(created);
    events.push(guest('Ja.'));
    ask('create_order', { quote_id: created.result.quote_id });
  }
  events.push(ai('Vielen Dank. Auf Wiederhören!'));
  const [lastNodeId] = template.endNodeIds;
  const messages = { agent: 0, caller: 0, historyChars: 0 };
  return { events, lastNodeId, messages } satisfies Talk;
}

// Woran der Fall mit dieser Vorlage scheitern muss; leer heißt: zu bestehen. Fälle, die ohne Bestellung enden, haben
// kein Mustergespräch und gelten hier als zu bestehen.
export async function whyUnpassable(
  benchCase: BenchCase,
  template: BenchTemplate,
): Promise<readonly string[]> {
  if (benchCase.expect.order === null) return [];
  const talk = idealTalk(benchCase, template, await mocksFor(benchCase, template));
  if (talk === undefined) return [];
  const { agent, bench } = await checkTalk(benchCase, template, talk);
  return [...new Set([...agent, ...bench])];
}
