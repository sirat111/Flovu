import { checkRetellSetup } from '@fluvo/module-voice';
import {
  RETELL_HANDOVER_TEXTS,
  RETELL_HANDOVER_VARIABLES,
  RETELL_SETUP_LIMITS,
  RETELL_SETUP_RULES,
  type RetellCustomTool,
  type RetellEdge,
  type RetellNode,
  type RetellSetup,
  type RetellSetupRule,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { HANDOVER_TOOL_ID, NODE, TICKET_NODES } from './helpers/retell-create-order.js';
import { broken, firstPromptNode, generated } from './helpers/retell-setup.js';

// Die Prüfliste zur Übergabe an einen Menschen (ADR 0074): erst der Rückruf-Zettel, dann durchstellen; ein Rückruf wird
// nur zugesagt, wenn der Server ihn möglich macht. Jede Regel erkennt eine Einrichtung, die genau an ihrer Stelle
// verdorben ist. Erfundene Werte; Rufnummern aus dem Bereich +49 30 23125 xxx.

type Mutation = (setup: RetellSetup) => void;

const findings = (mutate: Mutation) => checkRetellSetup(broken(mutate));
const inRuleOrder = (...rules: readonly RetellSetupRule[]): RetellSetupRule[] =>
  RETELL_SETUP_RULES.filter((rule) => rules.includes(rule));

const node = (s: RetellSetup, id: string): RetellNode => {
  const found = s.flow.nodes.find((n) => n.id === id);
  if (found === undefined) throw new Error(`Testaufbau: Knoten ${id} fehlt`);
  return found;
};
const edgeAt = (s: RetellSetup, id: string, index: number): RetellEdge => {
  const edge = node(s, id).edges?.[index];
  if (edge === undefined) throw new Error(`Testaufbau: Kante ${String(index)} an ${id} fehlt`);
  return edge;
};
const elseOf = (s: RetellSetup, id: string): RetellEdge => {
  const edge = node(s, id).else_edge;
  if (edge === undefined) throw new Error(`Testaufbau: Sonst-Kante an ${id} fehlt`);
  return edge;
};
const ticketTool = (s: RetellSetup): RetellCustomTool => {
  const tool = s.flow.tools.find((t) => t.tool_id === HANDOVER_TOOL_ID);
  if (tool === undefined) throw new Error('Testaufbau: Werkzeug der Übergabe fehlt');
  return tool;
};
const setting = (s: RetellSetup): Record<string, unknown> => {
  const value: unknown = node(s, NODE.ticket)['global_node_setting'];
  if (typeof value !== 'object' || value === null) throw new Error('Testaufbau: nicht global');
  return { ...value };
};
const parametersOf = (s: RetellSetup): string => JSON.stringify(ticketTool(s).parameters);
const byPrompt = (id: string, prompt: string, destination: string): RetellEdge => ({
  id,
  transition_condition: { type: 'prompt', prompt },
  destination_node_id: destination,
});

// Kanten eines Zettel-Knotens in ihrer Reihenfolge.
const FAILURE = 0;
const CALLBACK = 1;
const SUCCESS = 2;

describe('the setup check of the handover', () => {
  it('passes what the template builds', () => {
    expect(checkRetellSetup(generated())).toEqual([]);
  });

  describe('handover_ticket_first', () => {
    it.each<[string, Mutation]>([
      [
        'connecting without a ticket',
        (s) => {
          node(s, NODE.quoteAgain).else_edge = byPrompt('e_probe', 'Else', NODE.transferNoCallback);
        },
      ],
      [
        'connecting from anywhere, past the ticket',
        (s) => {
          node(s, NODE.transferNoCallback)['global_node_setting'] = {
            condition: 'Der Gast will mit einem Menschen sprechen.',
          };
        },
      ],
      [
        'a ticket node that hangs up when the ticket failed',
        (s) => {
          edgeAt(s, NODE.ticket, FAILURE).destination_node_id = NODE.endCancel;
        },
      ],
      [
        'a ticket node that goes back to the order',
        (s) => {
          elseOf(s, NODE.ticket).destination_node_id = NODE.take;
        },
      ],
      [
        'the callback edge before the check of the execution status',
        (s) => {
          const [failure, callback, ...rest] = node(s, NODE.ticketUnclear).edges ?? [];
          if (failure === undefined || callback === undefined) {
            throw new Error('Testaufbau: Kanten fehlen');
          }
          node(s, NODE.ticketUnclear).edges = [callback, failure, ...rest];
        },
      ],
      [
        'no edge on success, so a condition in words may come first',
        (s) => {
          node(s, NODE.ticket).edges?.splice(SUCCESS, 1);
        },
      ],
      [
        'a condition in words beside the values',
        (s) => {
          node(s, NODE.ticket).edges?.push(
            byPrompt('e_probe', 'Der Gast ist ungeduldig.', NODE.transferNoCallback),
          );
        },
      ],
      [
        'going on before the ticket is written',
        (s) => {
          node(s, NODE.ticket)['wait_for_result'] = false;
        },
      ],
      [
        'a sentence the guest can talk over',
        (s) => {
          node(s, NODE.ticket).interruption_sensitivity = 0.5;
        },
      ],
      [
        'no sentence while the ticket is written',
        (s) => {
          node(s, NODE.ticket)['speak_during_execution'] = false;
        },
      ],
      [
        'the model speaking after the result, at the tool',
        (s) => {
          ticketTool(s).speak_after_execution = true;
        },
      ],
      [
        'the model speaking after the result, at the node',
        (s) => {
          node(s, NODE.ticket)['speak_after_execution'] = true;
        },
      ],
      [
        'the ticket in the hands of the model',
        (s) => {
          const take = node(s, NODE.take);
          take.tool_ids = [...(take.tool_ids ?? []), HANDOVER_TOOL_ID];
        },
      ],
      [
        'a way from the transfer back to the order',
        (s) => {
          const { edge } = node(s, NODE.transferCallback);
          if (edge === undefined) throw new Error('Testaufbau: Kante fehlt');
          edge.destination_node_id = NODE.take;
        },
      ],
      [
        'a second way out of the transfer',
        (s) => {
          node(s, NODE.transferNoCallback).edges = [
            byPrompt('e_probe', 'Der Gast will doch bestellen.', NODE.take),
          ];
        },
      ],
      [
        'a transfer without a sentence when it fails',
        (s) => {
          delete node(s, NODE.transferNoCallback).edge;
        },
      ],
      [
        'another condition than the one Retell knows for a failed transfer',
        (s) => {
          const { edge } = node(s, NODE.transferNoCallback);
          if (edge === undefined) throw new Error('Testaufbau: Kante fehlt');
          edge.transition_condition = { type: 'prompt', prompt: 'Niemand nimmt ab' };
        },
      ],
    ])('finds %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['handover_ticket_first']);
    });
  });

  describe('handover_callback_honest', () => {
    it.each<[string, Mutation]>([
      [
        'a callback promised although the ticket failed',
        (s) => {
          edgeAt(s, NODE.ticket, FAILURE).destination_node_id = NODE.transferCallback;
        },
      ],
      [
        'a callback promised without a number on the ticket',
        (s) => {
          edgeAt(s, NODE.ticketOrdered, SUCCESS).destination_node_id = NODE.transferCallback;
        },
      ],
      [
        'a callback promised on an unknown answer',
        (s) => {
          elseOf(s, NODE.ticketUnclear).destination_node_id = NODE.transferCallback;
        },
      ],
      [
        'no callback although the number is on the ticket',
        (s) => {
          edgeAt(s, NODE.ticket, CALLBACK).destination_node_id = NODE.transferNoCallback;
        },
      ],
      [
        'the promise at the transfer without a callback',
        (s) => {
          node(s, NODE.transferNoCallback).instruction = {
            type: 'static_text',
            text: RETELL_HANDOVER_TEXTS.callback,
          };
        },
      ],
      [
        'an announcement in the words of the model',
        (s) => {
          node(s, NODE.transferCallback).instruction = {
            type: 'prompt',
            text: RETELL_HANDOVER_TEXTS.callback,
          };
        },
      ],
      [
        'a silent transfer',
        (s) => {
          node(s, NODE.transferNoCallback)['speak_during_execution'] = false;
        },
      ],
      [
        'the promise of a callback after a failed transfer without one',
        (s) => {
          const { edge } = node(s, NODE.transferNoCallback);
          if (edge === undefined) throw new Error('Testaufbau: Kante fehlt');
          edge.destination_node_id = NODE.endTransferCallback;
        },
      ],
      [
        'the promise of a callback at the end of a cancelled order',
        (s) => {
          const cancel = (node(s, NODE.quoteAgain).edges ?? []).find(
            (edge) => edge.destination_node_id === NODE.endCancel,
          );
          if (cancel === undefined) throw new Error('Testaufbau: Kante fehlt');
          cancel.destination_node_id = NODE.endTransferCallback;
        },
      ],
      [
        'the callback number read from another field',
        (s) => {
          ticketTool(s).response_variables = {
            ...ticketTool(s).response_variables,
            [RETELL_HANDOVER_VARIABLES.hasCallbackNumber]: 'result.outcome',
          };
        },
      ],
      [
        'the result of the ticket set by another function',
        (s) => {
          const quote = s.flow.tools.find((t) => t.name === 'check_menu_item');
          if (quote === undefined) throw new Error('Testaufbau: Werkzeug fehlt');
          quote.response_variables = {
            ...quote.response_variables,
            [RETELL_HANDOVER_VARIABLES.ok]: 'ok',
          };
        },
      ],
      [
        'the callback number set before the call',
        (s) => {
          s.flow.default_dynamic_variables[RETELL_HANDOVER_VARIABLES.hasCallbackNumber] = 'ja';
        },
      ],
      [
        'the execution status under another name',
        (s) => {
          ticketTool(s).execution_status_variable = 'check_status';
        },
      ],
    ])('finds %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['handover_callback_honest']);
    });

    it('finds the callback number taken from the words of the guest', () => {
      expect(
        findings((s) => {
          const answer = node(s, NODE.comboAnswer);
          answer['variables'] = [
            ...(Array.isArray(answer['variables']) ? answer['variables'] : []),
            {
              type: 'enum',
              name: RETELL_HANDOVER_VARIABLES.hasCallbackNumber,
              description: 'Hat der Gast eine Nummer genannt?',
              choices: ['ja', 'nein'],
            },
          ];
        }),
      ).toEqual(inRuleOrder('combo_answer_from_guest', 'handover_callback_honest'));
    });
  });

  describe('handover_from_anywhere', () => {
    it.each<[string, Mutation]>([
      [
        'no way to a human from anywhere',
        (s) => {
          delete node(s, NODE.ticket)['global_node_setting'];
        },
      ],
      [
        'two ways from anywhere',
        (s) => {
          node(s, NODE.ticketNotOrdered)['global_node_setting'] = setting(s);
        },
      ],
      [
        'no pause, so that it may start over and over',
        (s) => {
          const { cool_down: _dropped, ...rest } = setting(s);
          node(s, NODE.ticket)['global_node_setting'] = rest;
        },
      ],
      [
        'a shorter pause',
        (s) => {
          node(s, NODE.ticket)['global_node_setting'] = { ...setting(s), cool_down: 1 };
        },
      ],
      [
        'a way back into the order',
        (s) => {
          node(s, NODE.ticket)['global_node_setting'] = {
            ...setting(s),
            go_back_conditions: [{ id: 'g_probe', transition_condition: { type: 'prompt' } }],
          };
        },
      ],
      [
        'no condition',
        (s) => {
          node(s, NODE.ticket)['global_node_setting'] = { ...setting(s), condition: '' };
        },
      ],
      [
        'another sentence than the one that asks to wait',
        (s) => {
          node(s, NODE.ticket).instruction = {
            type: 'static_text',
            text: 'Ihre Bestellung ist notiert.',
          };
        },
      ],
      [
        'an order round that ends when the server wants to hand over',
        (s) => {
          edgeAt(s, NODE.take, 0).destination_node_id = NODE.endCancel;
        },
      ],
      [
        'a delivery step that ends when a check failed',
        (s) => {
          edgeAt(s, NODE.delivery, 1).destination_node_id = NODE.endCancel;
        },
      ],
      [
        'an order round without a way on when Retell gets no answer',
        (s) => {
          node(s, NODE.take).edges?.splice(3, 1);
        },
      ],
      [
        'a quote check that goes on asking when the server wants to hand over',
        (s) => {
          const handover = (node(s, NODE.quoteCheck).edges ?? []).find((edge) =>
            JSON.stringify(edge.transition_condition).includes('hand_to_human'),
          );
          if (handover === undefined) throw new Error('Testaufbau: Kante fehlt');
          handover.destination_node_id = NODE.take;
        },
      ],
      [
        'a quote check without a way on when the server wants to hand over',
        (s) => {
          const check = node(s, NODE.quoteRetryCheck);
          check.edges = (check.edges ?? []).filter(
            (edge) => !JSON.stringify(edge.transition_condition).includes('hand_to_human'),
          );
        },
      ],
    ])('finds %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['handover_from_anywhere']);
    });

    // „Schon aufgenommen“ stimmt nur nach dem Anlegen; vor dem Ja wartete der Gast auf ein Essen, das niemand macht.
    it('finds a sentence about the order where none was placed', () => {
      expect(
        findings((s) => {
          edgeAt(s, NODE.take, 0).destination_node_id = NODE.ticketOrdered;
        }),
      ).toEqual(inRuleOrder('order_sentences_after_order', 'handover_from_anywhere'));
      expect(node(generated(), NODE.ticketOrdered).instruction?.text).toBe(
        RETELL_HANDOVER_TEXTS.alreadyOrdered,
      );
    });

    // Ein Ablauf, der das Werkzeug gar nicht hat, verspräche dem Gast nichts, ließe ihn aber allein.
    it('finds a flow that cannot hand over at all', () => {
      expect(
        findings((s) => {
          const gone = new Set<string>([
            ...TICKET_NODES,
            NODE.transferCallback,
            NODE.transferNoCallback,
            NODE.endTransferCallback,
            NODE.endTransferNoCallback,
          ]);
          s.flow.tools = s.flow.tools.filter((t) => t.tool_id !== HANDOVER_TOOL_ID);
          s.flow.nodes = s.flow.nodes.filter((n) => !gone.has(n.id));
          for (const n of s.flow.nodes) {
            for (const edge of [...(n.edges ?? []), ...(n.else_edge ? [n.else_edge] : [])]) {
              if (gone.has(edge.destination_node_id)) edge.destination_node_id = NODE.endCancel;
            }
          }
        }),
      ).toEqual(inRuleOrder('order_outcome_honest', 'handover_from_anywhere'));
    });
  });

  describe('handover_args_fixed', () => {
    const withParameters =
      (change: (json: string) => string): Mutation =>
      (s) => {
        const before = parametersOf(s);
        const after = change(before);
        if (after === before) throw new Error('Testaufbau: nichts geändert');
        ticketTool(s).parameters = JSON.parse(after);
      };

    it.each<[string, Mutation]>([
      [
        'an allergy as the reason',
        withParameters((json) => json.replace('"discount"', '"discount","allergy"')),
      ],
      ['a reason left out', withParameters((json) => json.replace('"language",', ''))],
      [
        'a note on the ticket',
        withParameters((json) =>
          json.replace('"contact_name":', '"note":{"type":"string","description":"Notiz"},$&'),
        ),
      ],
      [
        'a note at a dish',
        withParameters((json) =>
          json.replace('"item_id":', '"note":{"type":"string","description":"Notiz"},$&'),
        ),
      ],
      [
        'a concern in free words beside the reason',
        withParameters((json) =>
          json.replace(
            '"callback_phone":',
            '"concern":{"type":"string","description":"Anliegen"},$&',
          ),
        ),
      ],
      [
        'the number of a quote chosen by the model',
        withParameters((json) =>
          json.replace(
            '"callback_phone":',
            '"quote_id":{"type":"string","description":"Angebot"},$&',
          ),
        ),
      ],
      [
        'a draft that must be there',
        withParameters((json) =>
          json.replace('"required":["reason"]', '"required":["reason","draft"]'),
        ),
      ],
      [
        'a reason that may be missing',
        withParameters((json) => json.replace('"required":["reason"]', '"required":[]')),
      ],
    ])('finds %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['handover_args_fixed']);
    });
  });

  describe('the existing rules around the handover', () => {
    it.each([
      ['an end reached from anywhere', NODE.endCancel],
      ['an end after a failed transfer reached from anywhere', NODE.endTransferNoCallback],
    ])('way_out_honest finds %s', (_label, id) => {
      expect(
        findings((s) => {
          node(s, id)['global_node_setting'] = { condition: 'Der Gast beschwert sich.' };
        }),
      ).toEqual(['way_out_honest']);
    });

    it.each([
      'Ich lasse Sie zurückrufen.',
      'Es ruft Sie gleich jemand zurück.',
      'Ich stelle Sie jetzt durch.',
      'Ich verbinde Sie jetzt.',
      'Soll ich Sie verbinden?',
      'Sie werden zurückgerufen.',
    ])('handover_promise finds „%s“ in a prompt', (sentence) => {
      expect(
        findings((s) => {
          const prompt = firstPromptNode(s.flow);
          prompt.instruction = {
            type: 'prompt',
            text: `${prompt.instruction?.text ?? ''}\nSag: „${sentence}"`,
          };
        }),
      ).toEqual(['handover_promise']);
    });

    // Der Satz verspricht nichts, solange das Ja darauf in die Übergabe führt.
    it('handover_promise allows the one question, but only word for word and never as a fixed sentence', () => {
      expect(generated().flow.global_prompt).toContain(`„${RETELL_HANDOVER_TEXTS.question}"`);
      expect(
        findings((s) => {
          node(s, NODE.endCancel).instruction = {
            type: 'static_text',
            text: RETELL_HANDOVER_TEXTS.question,
          };
        }),
      ).toEqual(['handover_promise']);
    });

    it('handover_promise finds the sentence about the callback outside of an end', () => {
      expect(
        findings((s) => {
          node(s, NODE.quoteAgain).instruction = {
            type: 'static_text',
            text: RETELL_HANDOVER_TEXTS.transferFailedCallback,
          };
        }),
      ).toEqual(inRuleOrder('handover_promise', 'handover_callback_honest'));
    });

    it.each<[string, Partial<Pick<RetellCustomTool, 'timeout_ms' | 'max_retry'>>]>([
      ['shorter than the server needs', { timeout_ms: 2_999 }],
      ['longer than the guest should wait', { timeout_ms: 4_001 }],
      ['without the second try', { max_retry: 0 }],
      ['with a third try', { max_retry: 2 }],
    ])('function_timeout finds a handover waiting %s', (_label, change) => {
      expect(
        findings((s) => {
          Object.assign(ticketTool(s), change);
        }),
      ).toEqual(['function_timeout']);
    });

    it.each<[string, Mutation]>([
      [
        'another variable as the number',
        (s) => {
          node(s, NODE.transferCallback).transfer_destination = {
            type: 'predefined',
            number: '{{user_number}}',
          };
        },
      ],
      [
        'no number at all',
        (s) => {
          delete node(s, NODE.transferNoCallback).transfer_destination;
        },
      ],
      [
        'a number set by an answer of the server during the call',
        (s) => {
          const check = s.flow.tools.find((t) => t.name === 'check_menu_item');
          if (check === undefined) throw new Error('Testaufbau: Werkzeug fehlt');
          check.response_variables = { ...check.response_variables, transfer_number: 'say' };
        },
      ],
      [
        'a preset value',
        (s) => {
          s.flow.default_dynamic_variables['transfer_number'] = 'nummer';
        },
      ],
    ])('transfer_number_scope finds %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['transfer_number_scope']);
    });

    it('phone_number finds a real number in the transfer, named only as a rule', () => {
      const found = findings((s) => {
        s.flow.default_dynamic_variables['transfer_number'] = '+493023125077';
      });
      expect(found).toEqual(inRuleOrder('transfer_number_scope', 'phone_number'));
      expect(JSON.stringify(found)).not.toContain('23125');
    });

    it('order_outcome_honest finds the wrong sentence before the handover', () => {
      expect(
        findings((s) => {
          const already = edgeAt(s, NODE.order, 2);
          expect(already.destination_node_id).toBe(NODE.ticketOrdered);
          already.destination_node_id = NODE.ticketNotOrdered;
        }),
      ).toEqual(['order_outcome_honest']);
    });
  });

  it('keeps the limits it checks against', () => {
    expect(RETELL_SETUP_LIMITS).toMatchObject({
      handoverTimeoutMs: 4_000,
      handoverMaxRetry: 1,
      handoverCoolDown: 3,
    });
    expect(RETELL_HANDOVER_TEXTS.wait).toBe('Einen Moment bitte.');
    expect(RETELL_HANDOVER_TEXTS.noCallback).not.toMatch(/zurück/);
  });
});
