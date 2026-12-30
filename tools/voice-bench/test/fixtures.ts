import { BenchCaseSchema, type BenchCase } from '../src/case-schema.js';
import { matchingMock, mocksFor, type ToolMock } from '../src/mocks.js';
import type { BenchTemplate } from '../src/template.js';

// Hilfen für die Tests: ein Fall aus wenigen Angaben und ein gespieltes Gespräch, dessen Werkzeug-Antworten aus den
// vorbereiteten Antworten kommen, wie es beim Anbieter wäre.

export const CALLER = 'Du bestellst eine große Salami zum Abholen auf den Namen Testkund.';

export function caseOf(over: Record<string, unknown> = {}): BenchCase {
  return BenchCaseSchema.parse({
    id: 'V1',
    title: 'Eine große Salami',
    kind: 'other',
    priority: 1,
    caller: CALLER,
    criteria: ['Der Agent fragt nach dem Namen.'],
    expect: {
      order: {
        order_type: 'pickup',
        lines: [{ dish: 'salami', size: 'groß' }],
        total_cents: 1000,
      },
    },
    ...over,
  });
}

// Die kommende Vorlage: `quote_order` nimmt Tag und Uhrzeit der Wunschzeit an, sonst alles wie heute.
export function withRequestedTime<T extends BenchTemplate>(template: T): T {
  const quote = template.tools.get('quote_order') ?? new Set<string>();
  const tools = new Map([
    ...template.tools,
    ['quote_order', new Set([...quote, 'requested_day', 'requested_time'])],
  ]);
  return { ...template, tools };
}

export type Said =
  | { readonly role: 'agent' | 'user'; readonly content: string }
  | { readonly role: 'call'; readonly name: string; readonly args: Record<string, unknown> }
  | { readonly role: 'node'; readonly id: string }
  // Was der Anbieter außer den Werkzeugen der Vorlage auch als Aufruf schreibt.
  | { readonly role: 'step'; readonly type: string; readonly name: string };

export const agent = (content: string): Said => ({ role: 'agent', content });
export const user = (content: string): Said => ({ role: 'user', content });
export const call = (name: string, args: Record<string, unknown>): Said => ({
  role: 'call',
  name,
  args,
});
export const node = (id: string): Said => ({ role: 'node', id });
export const step = (type: string, name: string): Said => ({ role: 'step', type, name });

export const answerFrom = (
  mocks: readonly ToolMock[],
  name: string,
  args: Record<string, unknown>,
): string | undefined => matchingMock(mocks, name, args)?.output;

// Der Verlauf, wie ihn der Anbieter liefert (`transcript_snapshot`): Auch Schlusssatz und Durchstellen stehen darin als
// Aufruf, mit dem Namen des Knotens.
export async function transcriptOf(
  benchCase: BenchCase,
  template: BenchTemplate,
  said: readonly Said[],
): Promise<Record<string, unknown>> {
  const mocks = await mocksFor(benchCase, template);
  let last = template.startNodeId;
  const invoked = (type: string, name: string, id: string, args: string) => ({
    role: 'tool_call_invocation',
    type,
    name,
    arguments: args,
    tool_call_id: id,
  });
  const transcript = said.flatMap((entry, index): Record<string, unknown>[] => {
    const id = `call_${index}`;
    switch (entry.role) {
      case 'step':
        return [invoked(entry.type, entry.name, id, '')];
      case 'agent':
      case 'user':
        return [{ role: entry.role, content: entry.content }];
      case 'node': {
        const former = last;
        last = entry.id;
        return [{ role: 'node_transition', former_node_id: former, new_node_id: entry.id }];
      }
      case 'call': {
        const output = answerFrom(mocks, entry.name, entry.args);
        return [
          invoked('custom', entry.name, id, JSON.stringify(entry.args)),
          {
            role: 'tool_call_result',
            content: output ?? 'request failed',
            successful: output !== undefined,
            tool_call_id: id,
          },
        ];
      }
    }
  });
  const ended = template.endNodeIds.has(last);
  const type = template.transferNodeIds.includes(last) ? 'transfer_call' : 'end_call';
  return {
    callEnded: ended,
    currentNodeId: last,
    dynamicVariables: {},
    transcript: ended ? [...transcript, invoked(type, 'Ende', 'call_end', '{}')] : transcript,
  };
}
