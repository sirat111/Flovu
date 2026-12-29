import { checkRetellSetup } from '@fluvo/module-voice';
import {
  RETELL_COMBO_ANSWER_DESCRIPTION,
  RETELL_COMBO_ANSWER_VARIABLE,
  RETELL_COMBO_HINT_TEXT,
  RETELL_END_ORDERED,
  RETELL_HANDOVER_TEXTS,
  RETELL_ORDER_REQUOTE_TEXT,
  RETELL_ORDER_SUMMARY_TEXT,
  RETELL_ORDER_VARIABLES,
  RETELL_ORDER_YES_CONDITION,
  RETELL_QUOTE_VARIABLES,
  RETELL_SETUP_RULES,
  type RetellEdge,
  type RetellNode,
  type RetellSetup,
  type RetellSetupRule,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  BEHIND_ORDER,
  brokenOrder,
  brokenWithoutOrder,
  byPrompt,
  byValues,
  CREATE_ORDER_TOOL_ID,
  createOrderTool,
  endNode,
  fixed,
  NODE,
  nodeById,
  ORDER_EDGE,
  orderEdge,
  orderEdges,
  orderNode,
  QUOTE_CHECK_EDGE,
  REQUOTE_CHANGE_EDGE,
  REQUOTE_NO_EDGE,
  REQUOTE_YES_EDGE,
  SUMMARY_NO_EDGE,
  SUMMARY_YES_EDGE,
  ticketNodeWith,
  toolNamed,
  withCreateOrder,
  withoutCreateOrder,
} from './helpers/retell-create-order.js';

// Die Prüfliste der Einrichtung, wenn die KI die Bestellung anlegt (ADR 0070): `create_order` nur nach dem Ja auf die
// vorgelesene Zusammenfassung, nur mit der festen Nummer des Angebots, und danach nur feste Sätze in fester Form. Die
// Vorlage kommt vom Server, deshalb schreibt die Prüfliste die Form vor statt Sätze nach Wörtern zu beurteilen. Jede
// verdorbene Einrichtung verletzt genau ihre Regel. Erfundene Texte.

type Mutation = (setup: RetellSetup) => void;

const findings = (mutate: Mutation) => checkRetellSetup(brokenOrder(mutate));

// Die erwarteten Regeln in der festen Reihenfolge der Prüfliste, wo immer die Regeln dort stehen.
const inRuleOrder = (...rules: RetellSetupRule[]): RetellSetupRule[] => {
  const rank = (rule: RetellSetupRule) => RETELL_SETUP_RULES.indexOf(rule);
  return [...rules].sort((x, y) => rank(x) - rank(y));
};

const V = RETELL_ORDER_VARIABLES;
const Q = RETELL_QUOTE_VARIABLES;

// Leitet eine Kante des Funktionsknotens in einen neuen Knoten.
const routeTo =
  (edgeId: string, node: RetellNode): Mutation =>
  (s) => {
    s.flow.nodes.push(node);
    orderEdge(s, edgeId).destination_node_id = node.id;
  };

// Leitet eine Kante des Funktionsknotens in ein neues Ende mit diesem Satz.
const routeToEnd = (edgeId: string, text: string): Mutation =>
  routeTo(edgeId, endNode('end_probe', text));

// Leitet eine Kante des Funktionsknotens in einen eigenen Zettel-Knoten mit diesem Satz.
const routeToTicket =
  (edgeId: string, text: string): Mutation =>
  (s) => {
    routeTo(edgeId, ticketNodeWith(s, 'ticket_probe', text))(s);
  };

// Ein Gesprächsknoten mit festem Satz, der ohne Antwort des Gastes weitergeht.
const talkThen = (id: string, text: string, destination: string): RetellNode => ({
  id,
  name: `Zwischensatz (${id})`,
  type: 'conversation',
  instruction: fixed(text),
  always_edge: byPrompt(`e_${id}`, 'Always', destination),
});

// Ersetzt die Kanten des Funktionsknotens; die Sonst-Kante bleibt.
const setOrderEdges =
  (edges: (s: RetellSetup) => RetellEdge[]): Mutation =>
  (s) => {
    orderNode(s).edges = edges(s);
  };

const edgeIds = (ids: readonly string[]) => (s: RetellSetup) => ids.map((id) => orderEdge(s, id));

// Ein Knoten, der einen Wert aus dem Gespräch in die Variable `name` legt.
const extractNode = (name: string): RetellNode => ({
  id: 'extract_probe',
  name: 'Werte merken (Probe)',
  type: 'extract_dynamic_variables',
  variables: [{ type: 'string', name, description: 'Aus dem Gespräch.' }],
  edges: [],
});

// Benennt eine Variable des Ergebnisses von `create_order` im Werkzeug und in den Kanten des Funktionsknotens um, mit
// eigenem Standardwert. Die Kanten fragen dann dieselben Werte ab wie vorher; die Prüfliste verlangt aber die festen
// Namen. Die Sätze bleiben, wie sie sind, damit keine zweite Regel anschlägt.
const renameOrderVariable =
  (from: string, to: string): Mutation =>
  (s) => {
    const tool = createOrderTool(s);
    if (tool.execution_status_variable === from) {
      tool.execution_status_variable = to;
    } else {
      const variables = { ...tool.response_variables };
      const field = variables[from];
      if (field === undefined) throw new Error(`Testaufbau: Variable ${from} fehlt`);
      delete variables[from];
      variables[to] = field;
      tool.response_variables = variables;
    }
    s.flow.default_dynamic_variables[to] = '';
    for (const edge of orderNode(s).edges ?? []) {
      const condition = edge.transition_condition;
      if (condition.type !== 'equation') continue;
      for (const equation of condition.equations) {
        if (equation.left === `{{${from}}}`) equation.left = `{{${to}}}`;
      }
    }
  };

describe('checkRetellSetup with create_order', () => {
  describe('passes', () => {
    it('create_order in the fixed form behind the yes to the summary', () => {
      expect(checkRetellSetup(withCreateOrder())).toEqual([]);
    });

    it('the template without create_order', () => {
      expect(checkRetellSetup(withoutCreateOrder())).toEqual([]);
    });

    // Ohne Funktionsknoten gibt es auch die Sätze nach dem Anlegen nicht.
    it('a create_order tool no node calls', () => {
      expect(
        findings((s) => {
          s.flow.nodes = s.flow.nodes.filter((node) => !BEHIND_ORDER.has(node.id));
          nodeById(s.flow, NODE.summary).edges = [];
        }),
      ).toEqual([]);
    });

    // Verlangt sind derselbe Satz und dieselbe Art von Knoten, nicht derselbe Knoten.
    it.each<[string, Mutation]>([
      [
        'the failure edge to its own handover with the unclear sentence',
        routeToTicket(ORDER_EDGE.failure, RETELL_HANDOVER_TEXTS.unclear),
      ],
      [
        'the ok == false edge to its own handover with the unclear sentence',
        routeToTicket(ORDER_EDGE.error, RETELL_HANDOVER_TEXTS.unclear),
      ],
      [
        'the else edge to its own handover with the unclear sentence',
        routeToTicket(ORDER_EDGE.otherwise, RETELL_HANDOVER_TEXTS.unclear),
      ],
      [
        'the handover edge to its own handover with the sentence that nothing is ordered',
        routeToTicket(ORDER_EDGE.human, RETELL_HANDOVER_TEXTS.notOrdered),
      ],
      [
        'the already-ordered edge to its own handover',
        routeToTicket(ORDER_EDGE.alreadyOrdered, RETELL_HANDOVER_TEXTS.alreadyOrdered),
      ],
      ['the proceed edge to its own end', routeToEnd(ORDER_EDGE.proceed, RETELL_END_ORDERED)],
      [
        'the catch-all edge on success to its own handover with the unclear sentence',
        routeToTicket(ORDER_EDGE.success, RETELL_HANDOVER_TEXTS.unclear),
      ],
      // Die neue Zusammenfassung antwortet wie die Zusammenfassung: Ja legt an, Ändern und Nein wie dort.
      [
        'the requote edge to its own new summary answering like the summary',
        (s) => {
          const edges = (nodeById(s.flow, NODE.summary).edges ?? []).map((edge) => ({
            ...structuredClone(edge),
            id: `probe_${edge.id}`,
          }));
          routeTo(ORDER_EDGE.requote, {
            id: 'requote_probe',
            name: 'Neue Zusammenfassung (Probe)',
            type: 'conversation',
            instruction: fixed(RETELL_ORDER_REQUOTE_TEXT),
            interruption_sensitivity: 0,
            edges,
          })(s);
        },
      ],
    ])('%s', (_label, mutate) => {
      expect(findings(mutate)).toEqual([]);
    });
  });

  // Genau ein Funktionsknoten ruft `create_order`, und nur über die eine Ja-Kante eines Gesprächsknotens mit dem festen
  // Text der Zusammenfassung oder der neuen Zusammenfassung. Jeder andere Weg legte die Bestellung ohne dieses Ja an.
  describe('order_after_yes', () => {
    it.each<[string, Mutation]>([
      [
        'create_order among the tools of the order-taking subagent',
        (s) => {
          const take = nodeById(s.flow, NODE.take);
          take.tool_ids = [...(take.tool_ids ?? []), CREATE_ORDER_TOOL_ID];
        },
      ],
      [
        'create_order among the tools of the summary',
        (s) => {
          nodeById(s.flow, NODE.summary).tool_ids = [CREATE_ORDER_TOOL_ID];
        },
      ],
      [
        'a second function node calling create_order, behind the new summary',
        (s) => {
          s.flow.nodes.push({ ...structuredClone(orderNode(s)), id: 'order_again' });
          const requote = nodeById(s.flow, NODE.requote);
          requote.edges = (requote.edges ?? []).map((edge) =>
            edge.id === REQUOTE_YES_EDGE ? { ...edge, destination_node_id: 'order_again' } : edge,
          );
        },
      ],
      [
        'the function node as a global node',
        (s) => {
          orderNode(s)['global_node_setting'] = {
            condition: 'Der Gast möchte sofort bestellen.',
          };
        },
      ],
      [
        'an edge from the order-taking subagent',
        (s) => {
          const take = nodeById(s.flow, NODE.take);
          take.edges = [
            ...(take.edges ?? []),
            byPrompt('e_take_order', RETELL_ORDER_YES_CONDITION, NODE.order),
          ];
        },
      ],
      [
        'an edge from a summary without the summary of the quote',
        (s) => {
          nodeById(s.flow, NODE.summary).instruction = fixed('Soll ich das so bestellen?');
        },
      ],
      [
        'an edge from a summary in other words around the summary of the quote',
        (s) => {
          nodeById(s.flow, NODE.summary).instruction = fixed('{{quote_summary}} Passt das so?');
        },
      ],
      [
        'an edge from a summary the model words itself',
        (s) => {
          nodeById(s.flow, NODE.summary).instruction = {
            type: 'prompt',
            text: RETELL_ORDER_SUMMARY_TEXT,
          };
        },
      ],
      [
        'an edge from a subagent with the fixed text of the summary',
        (s) => {
          nodeById(s.flow, NODE.summary).type = 'subagent';
        },
      ],
      [
        'an edge from the summary on any answer',
        (s) => {
          nodeById(s.flow, NODE.summary).always_edge = byPrompt(
            'e_summary_any',
            'Always',
            NODE.order,
          );
        },
      ],
      [
        'an edge from the summary without an answer',
        (s) => {
          nodeById(s.flow, NODE.summary).skip_response_edge = byPrompt(
            'e_summary_skip',
            'Skip response',
            NODE.order,
          );
        },
      ],
      [
        'an else edge from the summary',
        (s) => {
          nodeById(s.flow, NODE.summary).else_edge = byPrompt('e_summary_else', 'Else', NODE.order);
        },
      ],
      [
        'an edge from the summary on a value instead of the answer',
        (s) => {
          const summary = nodeById(s.flow, NODE.summary);
          summary.edges = [
            ...(summary.edges ?? []),
            byValues('e_summary_value', [['quote_ok', 'true']], NODE.order),
          ];
        },
      ],
      [
        'the yes edge on the condition that the guest declines',
        (s) => {
          const summary = nodeById(s.flow, NODE.summary);
          summary.edges = (summary.edges ?? []).map((edge) =>
            edge.id === SUMMARY_YES_EDGE
              ? byPrompt(SUMMARY_YES_EDGE, 'Der Gast lehnt ab.', NODE.order)
              : edge,
          );
        },
      ],
      [
        'the yes edge on a shortened yes condition',
        (s) => {
          const summary = nodeById(s.flow, NODE.summary);
          summary.edges = (summary.edges ?? []).map((edge) =>
            edge.id === SUMMARY_YES_EDGE
              ? byPrompt(
                  SUMMARY_YES_EDGE,
                  'Der Gast stimmt der Zusammenfassung ausdrücklich zu.',
                  NODE.order,
                )
              : edge,
          );
        },
      ],
      [
        'the no edge of the summary leading to create_order as well',
        (s) => {
          const summary = nodeById(s.flow, NODE.summary);
          summary.edges = (summary.edges ?? []).map((edge) =>
            edge.id === SUMMARY_NO_EDGE ? { ...edge, destination_node_id: NODE.order } : edge,
          );
        },
      ],
      [
        'two yes edges from the summary',
        (s) => {
          const summary = nodeById(s.flow, NODE.summary);
          summary.edges = [
            ...(summary.edges ?? []),
            byPrompt('e_summary_yes_again', RETELL_ORDER_YES_CONDITION, NODE.order),
          ];
        },
      ],
      // Ein „ja, ja“ mitten im Vorlesen legte sonst an, bevor der Gast die Summe gehört hat.
      [
        'the summary interruptible',
        (s) => {
          delete nodeById(s.flow, NODE.summary).interruption_sensitivity;
        },
      ],
      [
        'the summary slightly interruptible',
        (s) => {
          nodeById(s.flow, NODE.summary).interruption_sensitivity = 0.1;
        },
      ],
      [
        'the new summary interruptible',
        (s) => {
          delete nodeById(s.flow, NODE.requote).interruption_sensitivity;
        },
      ],
      // Ohne Ja-Kante antwortete das Modell auf das Ja frei, etwa „Ihre Bestellung ist aufgenommen“, ohne dass etwas
      // angelegt ist.
      [
        'the new summary without any edges',
        (s) => {
          nodeById(s.flow, NODE.requote).edges = [];
        },
      ],
      [
        'the new summary without the yes edge',
        (s) => {
          const requote = nodeById(s.flow, NODE.requote);
          requote.edges = (requote.edges ?? []).filter((edge) => edge.id !== REQUOTE_YES_EDGE);
        },
      ],
      [
        'the summary without the yes edge',
        (s) => {
          const summary = nodeById(s.flow, NODE.summary);
          summary.edges = (summary.edges ?? []).filter((edge) => edge.id !== SUMMARY_YES_EDGE);
        },
      ],
      [
        'the change edge of the new summary leading elsewhere than in the summary',
        (s) => {
          const requote = nodeById(s.flow, NODE.requote);
          requote.edges = (requote.edges ?? []).map((edge) =>
            edge.id === REQUOTE_CHANGE_EDGE
              ? { ...edge, destination_node_id: NODE.endCancel }
              : edge,
          );
        },
      ],
      [
        'the no edge of the new summary on another condition than in the summary',
        (s) => {
          const requote = nodeById(s.flow, NODE.requote);
          requote.edges = (requote.edges ?? []).map((edge) =>
            edge.id === REQUOTE_NO_EDGE
              ? byPrompt(REQUOTE_NO_EDGE, 'Der Gast zögert.', NODE.endCancel)
              : edge,
          );
        },
      ],
      [
        'the new summary without the no edge',
        (s) => {
          const requote = nodeById(s.flow, NODE.requote);
          requote.edges = (requote.edges ?? []).filter((edge) => edge.id !== REQUOTE_NO_EDGE);
        },
      ],
      [
        'an additional edge on the new summary',
        (s) => {
          const requote = nodeById(s.flow, NODE.requote);
          requote.edges = [
            ...(requote.edges ?? []),
            byPrompt('e_requote_time', 'Der Gast fragt nach der Uhrzeit.', NODE.take),
          ];
        },
      ],
      [
        'an else edge on the new summary only',
        (s) => {
          nodeById(s.flow, NODE.requote).else_edge = byPrompt('e_requote_else', 'Else', NODE.take);
        },
      ],
      // Ein Beispiel der Feinabstimmung leitete ein „nein“ auf den Bestellknoten; die Ja-Kante allein entscheidet.
      [
        'a fine-tune example on the summary leading a no to create_order',
        (s) => {
          nodeById(s.flow, NODE.summary)['finetune_transition_examples'] = [
            {
              id: 'ft_probe',
              transcript: [{ role: 'user', content: 'nein' }],
              destination_node_id: NODE.order,
            },
          ];
        },
      ],
      [
        'a fine-tune example on the new summary',
        (s) => {
          nodeById(s.flow, NODE.requote)['finetune_transition_examples'] = [
            {
              id: 'ft_probe',
              transcript: [{ role: 'user', content: 'lieber anders' }],
              destination_node_id: NODE.take,
            },
          ];
        },
      ],
      [
        'a summary Retell may skip',
        (s) => {
          nodeById(s.flow, NODE.summary)['skippable'] = true;
        },
      ],
      [
        'a new summary Retell may skip',
        (s) => {
          nodeById(s.flow, NODE.requote)['skippable'] = true;
        },
      ],
      // Ohne Zusammenfassung mit dem festen Text erreicht das Ja den Funktionsknoten nie; nur die neue
      // Zusammenfassung führte noch hin, und die liegt selbst hinter ihm. Hier in der Form einer Vorlage, die nichts
      // anlegt: ein anderer Satz statt der Zusammenfassung, das Ja zur Übergabe.
      [
        'the summary still in the form of a template without create_order',
        (s) => {
          const summary = nodeById(s.flow, NODE.summary);
          summary.instruction = fixed('Soll ich das so bestellen?');
          summary.edges = (summary.edges ?? []).map((edge) =>
            edge.id === SUMMARY_YES_EDGE ? { ...edge, destination_node_id: NODE.ticket } : edge,
          );
        },
      ],
      // Gleich verändert antworten beide zwar gleich, aber der Gast könnte dann nur noch Ja sagen.
      [
        'both summaries without a way back into the order',
        (s) => {
          for (const nodeId of [NODE.summary, NODE.requote]) {
            const node = nodeById(s.flow, nodeId);
            node.edges = (node.edges ?? []).filter(
              (edge) => edge.destination_node_id === NODE.order,
            );
          }
        },
      ],
      [
        'the summary worded by the model and leading elsewhere on the yes',
        (s) => {
          const summary = nodeById(s.flow, NODE.summary);
          summary.instruction = { type: 'prompt', text: RETELL_ORDER_SUMMARY_TEXT };
          summary.edges = (summary.edges ?? []).map((edge) =>
            edge.id === SUMMARY_YES_EDGE ? { ...edge, destination_node_id: NODE.ticket } : edge,
          );
        },
      ],
    ])('%s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['order_after_yes']);
    });

    // Mit beiden Zusammenfassungen gleich verändert antworten sie weiter gleich.
    it('passes the no edge of both summaries leading back into the order-taking prompt', () => {
      expect(
        findings((s) => {
          for (const [nodeId, edgeId] of [
            [NODE.summary, SUMMARY_NO_EDGE],
            [NODE.requote, REQUOTE_NO_EDGE],
          ] as const) {
            const node = nodeById(s.flow, nodeId);
            node.edges = (node.edges ?? []).map((edge) =>
              edge.id === edgeId ? { ...edge, destination_node_id: NODE.take } : edge,
            );
          }
        }),
      ).toEqual([]);
    });

    it('passes an empty list of fine-tune examples on the summary', () => {
      expect(
        findings((s) => {
          nodeById(s.flow, NODE.summary)['finetune_transition_examples'] = [];
        }),
      ).toEqual([]);
    });

    // Der Startknoten ist dann zugleich nicht die KI-Ansage.
    it('rejects the function node as the start node, together with greeting', () => {
      expect(
        findings((s) => {
          s.flow.start_node_id = NODE.order;
          orderNode(s).interruption_sensitivity = 0;
        }),
      ).toEqual(inRuleOrder('greeting', 'order_after_yes'));
    });
  });

  // Kein Ende legt stumm auf, und keines erreicht der Gast von überall: Dort ginge eine angefangene Bestellung ohne
  // Rückruf-Zettel verloren. Von überall führt nur die Übergabe an einen Menschen (ADR 0074).
  describe('way_out_honest', () => {
    it.each<[string, Mutation]>([
      [
        'an end after a failed transfer that hangs up without a word',
        (s) => {
          nodeById(s.flow, NODE.endTransferNoCallback)['speak_during_execution'] = false;
        },
      ],
      [
        'an end after a no that hangs up without a word',
        (s) => {
          nodeById(s.flow, NODE.endCancel)['speak_during_execution'] = false;
        },
      ],
      [
        'an end for a closed restaurant that hangs up without a word',
        (s) => {
          delete nodeById(s.flow, NODE.endClosed)['speak_during_execution'];
        },
      ],
      [
        'an end reached from anywhere',
        (s) => {
          nodeById(s.flow, NODE.endCancel)['global_node_setting'] = {
            condition: 'Der Gast beschwert sich.',
          };
        },
      ],
      [
        'an end of its own, reached from anywhere',
        (s) => {
          s.flow.nodes.push({
            ...endNode('end_probe', 'Das tut mir leid. Auf Wiederhören!'),
            global_node_setting: { condition: 'Der Gast will mit einem Menschen sprechen.' },
          });
        },
      ],
    ])('%s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['way_out_honest']);
    });
  });

  // Die Zusammenfassung, auf deren Ja angelegt wird, hört der Gast nur direkt nach einem gelungenen Angebot: über eine
  // Kante nach Werten, die `quote_ok == true` und `quote_next == proceed` verlangt, und vor der im selben Knoten ein
  // Ausführungsstatus `failure` abgefangen ist. Bei `failure` legt Retell keine Antwortfelder ab; alte Werte eines
  // früheren Angebots führten sonst zur Zusammenfassung. Sie ist kein globaler Knoten, nicht der Startknoten und gibt es
  // nur einmal.
  describe('order_summary_after_quote', () => {
    const quoteCheck = (s: RetellSetup): RetellNode => nodeById(s.flow, NODE.quoteCheck);
    const quoteCheckEdge = (s: RetellSetup, id: string): RetellEdge => {
      const edge = (quoteCheck(s).edges ?? []).find((e) => e.id === id);
      if (edge === undefined) throw new Error(`Testaufbau: Kante ${id} fehlt`);
      return edge;
    };
    const setSummaryCondition =
      (edge: RetellEdge): Mutation =>
      (s) => {
        const check = quoteCheck(s);
        check.edges = (check.edges ?? []).map((e) => (e.id === QUOTE_CHECK_EDGE.ok ? edge : e));
      };

    it.each<[string, Mutation]>([
      [
        'the summary as a global node',
        (s) => {
          nodeById(s.flow, NODE.summary)['global_node_setting'] = {
            condition: 'Der Gast möchte die Bestellung hören.',
          };
        },
      ],
      [
        'an edge from the order-taking subagent straight to the summary',
        (s) => {
          const take = nodeById(s.flow, NODE.take);
          take.edges = [
            ...(take.edges ?? []),
            byPrompt('e_take_summary', 'Der Gast ist fertig.', NODE.summary),
          ];
        },
      ],
      [
        'the else edge of the quote check to the summary',
        (s) => {
          const check = quoteCheck(s);
          if (check.else_edge === undefined) throw new Error('Testaufbau: Sonst-Kante fehlt');
          check.else_edge.destination_node_id = NODE.summary;
        },
      ],
      [
        'the quote node straight to the summary on any result',
        (s) => {
          const quote = nodeById(s.flow, NODE.quote);
          if (quote.else_edge === undefined) throw new Error('Testaufbau: Sonst-Kante fehlt');
          quote.else_edge.destination_node_id = NODE.summary;
        },
      ],
      [
        'an always edge from the server hint to the summary',
        (s) => {
          nodeById(s.flow, NODE.hintBack).always_edge = byPrompt(
            'e_hint_back',
            'Always',
            NODE.summary,
          );
        },
      ],
      [
        'a second summary, reached after a successful quote',
        (s) => {
          s.flow.nodes.push({
            ...structuredClone(nodeById(s.flow, NODE.summary)),
            id: 'summary_again',
            name: 'Zusammenfassung (Probe)',
          });
          quoteCheckEdge(s, QUOTE_CHECK_EDGE.ok).destination_node_id = 'summary_again';
        },
      ],
      [
        'the check of the execution status leading to the summary as well',
        (s) => {
          quoteCheckEdge(s, QUOTE_CHECK_EDGE.status).destination_node_id = NODE.summary;
        },
      ],
      [
        'the summary edge asking only for ok',
        setSummaryCondition(byValues(QUOTE_CHECK_EDGE.ok, [['quote_ok', 'true']], NODE.summary)),
      ],
      [
        'the summary edge asking only for the next step',
        setSummaryCondition(
          byValues(QUOTE_CHECK_EDGE.ok, [['quote_next', 'proceed']], NODE.summary),
        ),
      ],
      [
        'the summary edge on another next step than proceed',
        setSummaryCondition(
          byValues(
            QUOTE_CHECK_EDGE.ok,
            [
              ['quote_ok', 'true'],
              ['quote_next', 'ask_size'],
            ],
            NODE.summary,
          ),
        ),
      ],
      [
        'the summary edge on the result of a check instead of the quote',
        setSummaryCondition(
          byValues(
            QUOTE_CHECK_EDGE.ok,
            [
              ['check_ok', 'true'],
              ['check_next', 'proceed'],
            ],
            NODE.summary,
          ),
        ),
      ],
      [
        'the summary edge with or instead of and',
        (s) => {
          const edge = quoteCheckEdge(s, QUOTE_CHECK_EDGE.ok);
          if (edge.transition_condition.type !== 'equation') {
            throw new Error('Testaufbau: Kante nach Werten erwartet');
          }
          edge.transition_condition.operator = '||';
        },
      ],
      [
        'the summary edge on a condition in words',
        setSummaryCondition(
          byPrompt(QUOTE_CHECK_EDGE.ok, 'Das Angebot ist gelungen.', NODE.summary),
        ),
      ],
      // Spräche das Modell nach dem Angebot selbst, hörte der Gast das Angebot in eigenen Worten, auch ein
      // gescheitertes, und die Summe nicht als Satz des Servers (Regel 5).
      [
        'quote_order letting the model speak after the result',
        (s) => {
          toolNamed(s, 'quote_order').speak_after_execution = true;
        },
      ],
      [
        'quote_order letting the model speak while waiting',
        (s) => {
          toolNamed(s, 'quote_order').speak_during_execution = true;
        },
      ],
      [
        'the quote node letting the model speak after the result',
        (s) => {
          nodeById(s.flow, NODE.quote)['speak_after_execution'] = true;
        },
      ],
    ])('rejects %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['order_summary_after_quote']);
    });

    // Hinter derselben Prüfung des Ausführungsstatus stehen auch der Kombi-Hinweis und die Teile.
    it.each<[string, Mutation]>([
      [
        'without the check of the execution status before it',
        (s) => {
          const check = quoteCheck(s);
          check.edges = (check.edges ?? []).filter((e) => e.id !== QUOTE_CHECK_EDGE.status);
        },
      ],
      [
        'with the check of the execution status after it',
        (s) => {
          const check = quoteCheck(s);
          const status = quoteCheckEdge(s, QUOTE_CHECK_EDGE.status);
          check.edges = [...(check.edges ?? []).filter((e) => e !== status), status];
        },
      ],
    ])('rejects the summary edge %s, together with the other ways from there', (_label, mutate) => {
      expect(findings(mutate)).toEqual(
        inRuleOrder('order_summary_after_quote', 'order_read_in_full', 'combo_hint_after_quote'),
      );
    });

    // Der Startknoten ist dann zugleich nicht die KI-Ansage.
    it('rejects the summary as the start node, together with greeting', () => {
      expect(
        findings((s) => {
          s.flow.start_node_id = NODE.summary;
        }),
      ).toEqual(inRuleOrder('greeting', 'order_summary_after_quote'));
    });

    // Ohne Bestellknoten legt kein Ja etwas an; dann gilt die Regel nicht.
    it('does not apply while no node calls create_order', () => {
      expect(
        findings((s) => {
          s.flow.nodes = s.flow.nodes.filter((node) => !BEHIND_ORDER.has(node.id));
          const summary = nodeById(s.flow, NODE.summary);
          summary.edges = [];
          summary['global_node_setting'] = { condition: 'Der Gast möchte die Bestellung hören.' };
        }),
      ).toEqual([]);
    });
  });

  // `create_order` bekommt nur die Nummer des Angebots, und die setzt Retell selbst ein (`const`): Das Sprachmodell
  // wählt weder ein anderes Angebot noch gibt es etwas dazu.
  describe('order_args_fixed', () => {
    const setParameters =
      (parameters: Record<string, unknown>): Mutation =>
      (s) => {
        createOrderTool(s).parameters = parameters;
      };

    it.each<[string, Mutation]>([
      [
        'a second parameter the model fills',
        setParameters({
          type: 'object',
          properties: {
            quote_id: { type: 'string', const: '{{quote_id}}' },
            note: { type: 'string', description: 'Wunsch des Gastes.' },
          },
          required: ['quote_id'],
        }),
      ],
      [
        'quote_id filled by the model',
        setParameters({
          type: 'object',
          properties: { quote_id: { type: 'string', description: 'Nummer des Angebots.' } },
          required: ['quote_id'],
        }),
      ],
      [
        'quote_id fixed and described for the model as well',
        setParameters({
          type: 'object',
          properties: {
            quote_id: {
              type: 'string',
              const: '{{quote_id}}',
              description: 'Nummer des Angebots.',
            },
          },
          required: ['quote_id'],
        }),
      ],
      [
        'quote_id fixed to another variable',
        setParameters({
          type: 'object',
          properties: { quote_id: { type: 'string', const: '{{call_id}}' } },
          required: ['quote_id'],
        }),
      ],
      [
        'quote_id fixed to a literal',
        setParameters({
          type: 'object',
          properties: { quote_id: { type: 'string', const: 'angebot-probe' } },
          required: ['quote_id'],
        }),
      ],
      [
        'quote_id not required',
        setParameters({
          type: 'object',
          properties: { quote_id: { type: 'string', const: '{{quote_id}}' } },
          required: [],
        }),
      ],
      [
        'another name required as well',
        setParameters({
          type: 'object',
          properties: { quote_id: { type: 'string', const: '{{quote_id}}' } },
          required: ['quote_id', 'note'],
        }),
      ],
      [
        'the number under another name',
        setParameters({
          type: 'object',
          properties: { angebot: { type: 'string', const: '{{quote_id}}' } },
          required: ['angebot'],
        }),
      ],
    ])('%s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['order_args_fixed']);
    });
  });

  // Nach dem Aufruf gilt die feste Form: Der Funktionsknoten wartet auf das Ergebnis und spricht dabei nur den festen
  // Wartesatz, danach spricht das Modell nichts selbst. Die Kanten stehen in fester Reihenfolge, ohne weitere, und jede
  // führt auf ein Ende mit genau ihrem festen Satz (das neue Angebot auf die neue Zusammenfassung). Verglichen wird
  // wörtlich. Weil die Ziele Enden sind, spricht nach dem Anlegen nichts mehr, auch kein globaler Knoten.
  describe('order_outcome_honest', () => {
    describe('the sentences after the call', () => {
      it.each<[string, Mutation]>([
        [
          'a plain ok == true edge after failure and ok == false, claiming the order is taken',
          (s) => {
            s.flow.nodes.push(endNode('end_probe', 'Ihre Bestellung ist aufgenommen.'));
            orderNode(s).edges = [
              orderEdge(s, ORDER_EDGE.failure),
              orderEdge(s, ORDER_EDGE.error),
              byValues('e_order_any_ok', [[V.ok, 'true']], 'end_probe'),
            ];
          },
        ],
        [
          'an expired quote after failure and ok == false, claiming the order has arrived',
          (s) => {
            s.flow.nodes.push(endNode('end_probe', 'Ihre Bestellung ist eingegangen.'));
            const [failure, error, ...outcomes] = orderNode(s).edges ?? [];
            if (failure === undefined || error === undefined) {
              throw new Error('Testaufbau: Kanten des Funktionsknotens fehlen');
            }
            orderNode(s).edges = [
              failure,
              error,
              byValues(
                'e_order_expired',
                [
                  [V.ok, 'true'],
                  [V.outcome, 'quote_expired'],
                ],
                'end_probe',
              ),
              ...outcomes,
            ];
          },
        ],
        [
          'the requote edge to the sentence already ordered',
          (s) => {
            orderEdge(s, ORDER_EDGE.requote).destination_node_id = NODE.ticketOrdered;
          },
        ],
        [
          'the failure edge to a waiting sentence, then to an end claiming the order is taken',
          (s) => {
            s.flow.nodes.push(
              talkThen('wait_probe', 'Einen Moment.', 'end_probe'),
              endNode('end_probe', 'Ihre Bestellung ist aufgenommen. Auf Wiederhören!'),
            );
            orderEdge(s, ORDER_EDGE.failure).destination_node_id = 'wait_probe';
          },
        ],
        [
          'the failure edge to a waiting sentence, then back into the order-taking prompt',
          routeTo(ORDER_EDGE.failure, talkThen('wait_probe', 'Einen Moment.', NODE.take)),
        ],
        [
          'the failure edge straight back into the order-taking prompt',
          (s) => {
            orderEdge(s, ORDER_EDGE.failure).destination_node_id = NODE.take;
          },
        ],
        [
          'the failure edge to an end saying the order could not be completed',
          routeToEnd(
            ORDER_EDGE.failure,
            'Ihre Bestellung konnte leider nicht abgeschlossen werden. Auf Wiederhören!',
          ),
        ],
        [
          'the failure edge to an end thanking for the order',
          routeToEnd(ORDER_EDGE.failure, 'Vielen Dank für Ihre Bestellung. Auf Wiederhören!'),
        ],
        [
          'the failure edge to an end saying it did not work',
          routeToEnd(ORDER_EDGE.failure, 'Das hat leider nicht geklappt. Auf Wiederhören!'),
        ],
        [
          'the failure edge to an end saying nothing was ordered',
          routeToEnd(ORDER_EDGE.failure, 'Da ist leider nichts bestellt. Auf Wiederhören!'),
        ],
        [
          'the ok == false edge to an end claiming the order is taken',
          routeToEnd(ORDER_EDGE.error, 'Ihre Bestellung ist aufgenommen. Auf Wiederhören!'),
        ],
        [
          'the ok == false edge to the sentence that nothing is ordered',
          routeToTicket(ORDER_EDGE.error, RETELL_HANDOVER_TEXTS.notOrdered),
        ],
        [
          'the else edge to an end saying the order was not taken',
          routeToEnd(
            ORDER_EDGE.otherwise,
            'Ihre Bestellung wurde nicht angelegt. Auf Wiederhören!',
          ),
        ],
        [
          'the handover edge to the sentence already ordered',
          (s) => {
            orderEdge(s, ORDER_EDGE.human).destination_node_id = NODE.ticketOrdered;
          },
        ],
        [
          'the already-ordered edge to the sentence that nothing is ordered',
          (s) => {
            orderEdge(s, ORDER_EDGE.alreadyOrdered).destination_node_id = NODE.ticketNotOrdered;
          },
        ],
        [
          'the proceed edge to the unclear sentence',
          (s) => {
            orderEdge(s, ORDER_EDGE.proceed).destination_node_id = NODE.ticketUnclear;
          },
        ],
        [
          'the catch-all edge to the sentence that nothing is ordered',
          (s) => {
            orderEdge(s, ORDER_EDGE.success).destination_node_id = NODE.ticketNotOrdered;
          },
        ],
        [
          'the catch-all edge to the sentence already ordered',
          (s) => {
            orderEdge(s, ORDER_EDGE.success).destination_node_id = NODE.ticketOrdered;
          },
        ],
        // Mit dem Wartesatz ginge der Gast an einen Menschen, ohne zu hören, wie es um seine Bestellung steht.
        [
          'the unclear outcome handed over without a word about the order',
          (s) => {
            orderEdge(s, ORDER_EDGE.failure).destination_node_id = NODE.ticket;
          },
        ],
        [
          'the unclear sentence at an end instead of the handover',
          routeToEnd(ORDER_EDGE.failure, RETELL_HANDOVER_TEXTS.unclear),
        ],
        // Nach „ich gebe die Bestellung durch“ hielte der Gast den Rest sonst für bestellt.
        [
          'the rejected edge to a new quote that does not say first that nothing is ordered',
          (s) => {
            orderEdge(s, ORDER_EDGE.rejected).destination_node_id = NODE.quote;
          },
        ],
        [
          'the new quote after a rejection with another sentence',
          (s) => {
            nodeById(s.flow, NODE.quoteRejected).instruction = fixed('Einen Moment bitte.');
          },
        ],
        [
          'the new quote after a rejection silent',
          (s) => {
            nodeById(s.flow, NODE.quoteRejected)['speak_during_execution'] = false;
          },
        ],
        [
          'the new quote after a rejection talked over by the guest',
          (s) => {
            delete nodeById(s.flow, NODE.quoteRejected).interruption_sensitivity;
          },
        ],
        // Ein Ende, das nicht spricht, beendet den Anruf stumm.
        [
          'the end of a taken order silent',
          (s) => {
            nodeById(s.flow, NODE.endOrdered)['speak_during_execution'] = false;
          },
        ],
      ])('%s', (_label, mutate) => {
        expect(findings(mutate)).toEqual(['order_outcome_honest']);
      });

      // Von einem Knoten ohne Zettel ginge es ohne ihn an einen Menschen; das sehen auch die Regeln zur Übergabe.
      it('rejects the unclear sentence at a node that writes no ticket, together with the rules of the handover', () => {
        expect(
          findings((s) => {
            const check = toolNamed(s, 'check_menu_item');
            routeTo(ORDER_EDGE.failure, {
              ...ticketNodeWith(s, 'ticket_probe', RETELL_HANDOVER_TEXTS.unclear),
              tool_id: check.tool_id,
            })(s);
          }),
        ).toEqual(
          inRuleOrder('order_outcome_honest', 'handover_ticket_first', 'handover_from_anywhere'),
        );
      });

      // Stumm oder unterbrechbar ist der Satz vor der Übergabe zugleich keine gültige Form des Zettel-Knotens.
      it.each<[string, (node: RetellNode) => void]>([
        [
          'silent',
          (node) => {
            delete node['speak_during_execution'];
          },
        ],
        [
          'talked over by the guest',
          (node) => {
            node.interruption_sensitivity = 1;
          },
        ],
      ])(
        'rejects the unclear sentence %s, together with handover_ticket_first',
        (_label, change) => {
          expect(
            findings((s) => {
              change(nodeById(s.flow, NODE.ticketUnclear));
            }),
          ).toEqual(inRuleOrder('order_outcome_honest', 'handover_ticket_first'));
        },
      );

      // Wörtlich heißt wörtlich: Ein erlaubter Satz ohne seinen Schluss ist ein anderer Satz.
      it.each<[string, string, string]>([
        ['the unclear sentence', NODE.ticketUnclear, 'Die Bestätigung kommt gerade nicht durch.'],
        ['the sentence already ordered', NODE.ticketOrdered, 'Ihre Bestellung ist aufgenommen.'],
        ['the sentence of a taken order', NODE.endOrdered, '{{create_say}}'],
      ])('rejects %s, slightly changed', (_label, nodeId, text) => {
        expect(
          findings((s) => {
            nodeById(s.flow, nodeId).instruction = fixed(text);
          }),
        ).toEqual(['order_outcome_honest']);
      });

      // Die neue Zusammenfassung ist zugleich Ziel der Kante `requote` und Vorknoten des Ja; beide Regeln sehen sie.
      it('rejects the new summary, slightly changed, together with order_after_yes', () => {
        expect(
          findings((s) => {
            nodeById(s.flow, NODE.requote).instruction = fixed(
              '{{create_say}} {{quote_summary}} Soll ich das so bestellen? Oder lieber nicht?',
            );
          }),
        ).toEqual(inRuleOrder('order_after_yes', 'order_outcome_honest'));
      });

      // Aus einem Gesprächsknoten heraus kann die Übergabe von überall übernehmen, und der Gast hörte nicht, wie es um
      // seine Bestellung steht. Darum führen die Kanten auf Enden und Zettel-Knoten.
      it.each<[string, Mutation]>([
        [
          'the proceed edge to a conversation with the server sentence, then to an end',
          (s) => {
            s.flow.nodes.push(
              talkThen('ordered_talk', '{{create_say}}', 'end_probe'),
              endNode('end_probe', 'Auf Wiederhören!'),
            );
            orderEdge(s, ORDER_EDGE.proceed).destination_node_id = 'ordered_talk';
          },
        ],
        [
          'the proceed edge to a conversation with the fixed sentence of a taken order',
          routeTo(ORDER_EDGE.proceed, {
            id: 'ordered_talk',
            name: 'Bestellung angelegt (Probe)',
            type: 'conversation',
            instruction: fixed(RETELL_END_ORDERED),
          }),
        ],
        [
          'the failure edge to a conversation with the unclear sentence',
          routeTo(ORDER_EDGE.failure, {
            id: 'unclear_talk',
            name: 'Ausgang unklar (Probe)',
            type: 'conversation',
            instruction: fixed(RETELL_HANDOVER_TEXTS.unclear),
          }),
        ],
        [
          'the requote edge to an end with the text of the new summary',
          routeToEnd(ORDER_EDGE.requote, RETELL_ORDER_REQUOTE_TEXT),
        ],
      ])('rejects %s', (_label, mutate) => {
        expect(findings(mutate)).toEqual(['order_outcome_honest']);
      });

      // Ein Satz des Servers ist nur nach `proceed` oder `requote` unbedenklich; nach jeder anderen Antwort beanstandet
      // ihn auch die Regel zu Übergabe-Versprechen.
      it('rejects the server sentence on the else edge, together with handover_promise', () => {
        expect(
          findings((s) => {
            orderEdge(s, ORDER_EDGE.otherwise).destination_node_id = NODE.endOrdered;
          }),
        ).toEqual(inRuleOrder('handover_promise', 'order_outcome_honest'));
      });
    });

    describe('the edges of the function node', () => {
      it.each<[string, Mutation]>([
        [
          'failure and ok == false swapped',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.error,
              ORDER_EDGE.failure,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.proceed,
              ORDER_EDGE.requote,
              ORDER_EDGE.human,
              ORDER_EDGE.success,
            ]),
          ),
        ],
        [
          'the failure edge after the outcome edges',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.error,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.proceed,
              ORDER_EDGE.requote,
              ORDER_EDGE.human,
              ORDER_EDGE.failure,
              ORDER_EDGE.success,
            ]),
          ),
        ],
        [
          'already ordered after proceed',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.failure,
              ORDER_EDGE.error,
              ORDER_EDGE.proceed,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.requote,
              ORDER_EDGE.human,
              ORDER_EDGE.success,
            ]),
          ),
        ],
        [
          'proceed and requote swapped',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.failure,
              ORDER_EDGE.error,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.requote,
              ORDER_EDGE.proceed,
              ORDER_EDGE.human,
              ORDER_EDGE.success,
            ]),
          ),
        ],
        [
          'without the failure edge, so stale values decide',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.error,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.proceed,
              ORDER_EDGE.requote,
              ORDER_EDGE.human,
              ORDER_EDGE.success,
            ]),
          ),
        ],
        [
          'without the handover edge',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.failure,
              ORDER_EDGE.error,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.proceed,
              ORDER_EDGE.requote,
              ORDER_EDGE.success,
            ]),
          ),
        ],
        // Ohne die Auffangkante prüft Retell vor der Sonst-Kante die globalen Knoten; „Mensch“ sagte dann „nicht
        // abschließen“, obwohl die Bestellung angelegt sein kann.
        [
          'without the catch-all edge on success',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.failure,
              ORDER_EDGE.error,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.proceed,
              ORDER_EDGE.requote,
              ORDER_EDGE.human,
            ]),
          ),
        ],
        [
          'the catch-all edge before the handover edge',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.failure,
              ORDER_EDGE.error,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.proceed,
              ORDER_EDGE.requote,
              ORDER_EDGE.success,
              ORDER_EDGE.human,
            ]),
          ),
        ],
        [
          'the catch-all edge first',
          setOrderEdges(
            edgeIds([
              ORDER_EDGE.success,
              ORDER_EDGE.failure,
              ORDER_EDGE.error,
              ORDER_EDGE.alreadyOrdered,
              ORDER_EDGE.proceed,
              ORDER_EDGE.requote,
              ORDER_EDGE.human,
            ]),
          ),
        ],
        [
          'the catch-all edge asking for ok as well',
          (s) => {
            const node = orderNode(s);
            node.edges = (node.edges ?? []).map((edge) =>
              edge.id === ORDER_EDGE.success
                ? byValues(
                    ORDER_EDGE.success,
                    [
                      [V.status, 'success'],
                      [V.ok, 'true'],
                    ],
                    NODE.ticketUnclear,
                  )
                : edge,
            );
          },
        ],
        [
          'an additional edge for an already-ordered handover',
          (s) => {
            s.flow.nodes.push(
              ticketNodeWith(s, 'ticket_probe', RETELL_HANDOVER_TEXTS.alreadyOrdered),
            );
            const node = orderNode(s);
            node.edges = [
              ...(node.edges ?? []),
              byValues(
                'e_order_human_already',
                [
                  [V.ok, 'true'],
                  [V.next, 'hand_to_human'],
                  [V.outcome, 'already_ordered'],
                ],
                'ticket_probe',
              ),
            ];
          },
        ],
        [
          'an additional edge on a condition in words',
          (s) => {
            const node = orderNode(s);
            node.edges = [
              ...(node.edges ?? []),
              byPrompt('e_order_hangup', 'Der Gast legt auf.', NODE.ticketUnclear),
            ];
          },
        ],
        [
          'an outcome edge without ok == true',
          (s) => {
            const node = orderNode(s);
            node.edges = (node.edges ?? []).map((edge) =>
              edge.id === ORDER_EDGE.requote
                ? byValues(ORDER_EDGE.requote, [[V.next, 'requote']], NODE.requote)
                : edge,
            );
          },
        ],
        [
          'the ok == false edge asking for proceed as well',
          (s) => {
            const node = orderNode(s);
            node.edges = (node.edges ?? []).map((edge) =>
              edge.id === ORDER_EDGE.error
                ? byValues(
                    ORDER_EDGE.error,
                    [
                      [V.ok, 'false'],
                      [V.next, 'proceed'],
                    ],
                    NODE.ticketUnclear,
                  )
                : edge,
            );
          },
        ],
        [
          'the already-ordered edge with or instead of and',
          (s) => {
            const already = orderEdge(s, ORDER_EDGE.alreadyOrdered);
            if (already.transition_condition.type !== 'equation') {
              throw new Error('Testaufbau: Kante nach Werten erwartet');
            }
            already.transition_condition.operator = '||';
          },
        ],
        [
          'the failure edge comparing with not equal',
          (s) => {
            const failure = orderEdge(s, ORDER_EDGE.failure);
            if (failure.transition_condition.type !== 'equation') {
              throw new Error('Testaufbau: Kante nach Werten erwartet');
            }
            const [first] = failure.transition_condition.equations;
            if (first === undefined) throw new Error('Testaufbau: Gleichung fehlt');
            first.operator = '!=';
          },
        ],
        [
          'without an else edge',
          (s) => {
            delete orderNode(s).else_edge;
          },
        ],
        [
          'an always edge on the function node',
          (s) => {
            orderNode(s).always_edge = byPrompt('e_order_always', 'Always', NODE.ticketUnclear);
          },
        ],
        [
          'a skip-response edge on the function node',
          (s) => {
            orderNode(s).skip_response_edge = byPrompt(
              'e_order_skip',
              'Skip response',
              NODE.ticketUnclear,
            );
          },
        ],
        [
          'a single edge on the function node',
          (s) => {
            orderNode(s).edge = byPrompt('e_order_single', 'Always', NODE.ticketUnclear);
          },
        ],
      ])('rejects %s', (_label, mutate) => {
        expect(findings(mutate)).toEqual(['order_outcome_honest']);
      });

      // Die Sätze hängen dann am Verzweigungsknoten statt am Funktionsknoten; das sieht auch die Regel zu den Sätzen
      // nach dem Anlegen.
      it('rejects the outcome sorted on a branch node behind the function node, together with order_sentences_after_order', () => {
        expect(
          findings((s) => {
            const node = orderNode(s);
            const branch: RetellNode = {
              id: 'order_check',
              name: 'Bestellung geprüft',
              type: 'branch',
              edges: orderEdges().map((edge) => ({ ...edge, id: `b_${edge.id}` })),
              else_edge: byPrompt('b_e_order_else', 'Else', NODE.ticketUnclear),
            };
            node.edges = [];
            node.else_edge = byPrompt(ORDER_EDGE.otherwise, 'Else', branch.id);
            s.flow.nodes.push(branch);
          }),
        ).toEqual(inRuleOrder('order_outcome_honest', 'order_sentences_after_order'));
      });
    });

    describe('the function node and the answer it keeps', () => {
      it.each<[string, Mutation]>([
        [
          'the function runs in the background',
          (s) => {
            orderNode(s)['wait_for_result'] = false;
          },
        ],
        [
          'the model speaks after the result, set on the tool',
          (s) => {
            createOrderTool(s).speak_after_execution = true;
          },
        ],
        [
          'the model speaks after the result, set on the node',
          (s) => {
            orderNode(s)['speak_after_execution'] = true;
          },
        ],
        [
          'nothing is said while waiting',
          (s) => {
            orderNode(s)['speak_during_execution'] = false;
          },
        ],
        // Unterbricht der Gast, während angelegt wird, antwortete das Modell sonst frei.
        [
          'the function node interruptible',
          (s) => {
            delete orderNode(s).interruption_sensitivity;
          },
        ],
        [
          'the function node slightly interruptible',
          (s) => {
            orderNode(s).interruption_sensitivity = 0.2;
          },
        ],
        [
          'the tool speaking for itself while waiting',
          (s) => {
            createOrderTool(s).speak_during_execution = true;
          },
        ],
        [
          'the waiting sentence as a prompt',
          (s) => {
            orderNode(s).instruction = {
              type: 'prompt',
              text: 'Sag dem Gast, dass alles erledigt ist.',
            };
          },
        ],
        [
          'another fixed waiting sentence',
          (s) => {
            orderNode(s).instruction = fixed('Einen Moment bitte.');
          },
        ],
        [
          'a waiting sentence that already claims the order',
          (s) => {
            orderNode(s).instruction = fixed('Ihre Bestellung ist aufgenommen.');
          },
        ],
        [
          'no waiting sentence',
          (s) => {
            delete orderNode(s).instruction;
          },
        ],
        [
          'the tool keeps no execution status',
          (s) => {
            delete createOrderTool(s).execution_status_variable;
          },
        ],
        [
          'ok taken from another field of the answer',
          (s) => {
            const tool = createOrderTool(s);
            tool.response_variables = { ...tool.response_variables, [V.ok]: 'result.ok' };
          },
        ],
        [
          'the new summary not taken from the answer',
          (s) => {
            const tool = createOrderTool(s);
            const variables = { ...tool.response_variables };
            delete variables['quote_summary'];
            tool.response_variables = variables;
          },
        ],
        [
          'an additional field of the answer kept',
          (s) => {
            const tool = createOrderTool(s);
            tool.response_variables = {
              ...tool.response_variables,
              create_type: 'result.order_type',
            };
            s.flow.default_dynamic_variables['create_type'] = '';
          },
        ],
        ['another name for ok', renameOrderVariable(V.ok, 'anlage_ok')],
        ['another name for the next step', renameOrderVariable(V.next, 'anlage_schritt')],
        ['another name for the outcome', renameOrderVariable(V.outcome, 'anlage_ergebnis')],
        ['another name for the sentence of the server', renameOrderVariable(V.say, 'anlage_say')],
        ['another name for the execution status', renameOrderVariable(V.status, 'anlage_status')],
        // Ein Funktionsknoten führt das Werkzeug unter `tool_id` aus; stünde `create_order` nur in der Liste, liefe ein
        // anderes Werkzeug oder keines, und die Prüfliste sähe womöglich ein anderes Werkzeug als Retell.
        [
          'the function node running the quote, with create_order only in its list of tools',
          (s) => {
            const node = orderNode(s);
            node.tool_id = toolNamed(s, 'quote_order').tool_id;
            node.tool_ids = [CREATE_ORDER_TOOL_ID];
          },
        ],
        [
          'the function node naming create_order only in its list of tools',
          (s) => {
            const node = orderNode(s);
            delete node.tool_id;
            node.tool_ids = [CREATE_ORDER_TOOL_ID];
          },
        ],
      ])('rejects %s', (_label, mutate) => {
        expect(findings(mutate)).toEqual(['order_outcome_honest']);
      });
    });
  });

  // Die Sätze nach dem Anlegen sagen, die Bestellung sei aufgenommen, schon da oder unklar, oder lesen das Ergebnis von
  // `create_order` vor. Sie sind nur über eine Kante des Funktionsknotens erreichbar, der `create_order` ruft: nicht als
  // globaler Knoten, nicht als Startknoten, nicht über eine Kante von anderswo. Sonst hörte ein Gast „schon bestellt“
  // oder „aufgenommen“, ohne dass etwas angelegt ist. „Nichts bestellt“ ist ausgenommen; das stimmt auch vor dem Anlegen.
  describe('order_sentences_after_order', () => {
    const globalEnd =
      (text: string): Mutation =>
      (s) => {
        s.flow.nodes.push({
          ...endNode('end_probe', text),
          global_node_setting: { condition: 'Der Gast fragt, ob seine Bestellung angekommen ist.' },
        });
      };

    // Ein Zettel-Knoten mit einem Satz, der nur nach dem Anlegen stimmt, erreichbar von der Bestellaufnahme aus.
    const ticketFromTake =
      (text: string): Mutation =>
      (s) => {
        fromTake(ticketNodeWith(s, 'ticket_probe', text))(s);
      };

    // Eine Kante des Angebots, die nach einem Angebot ohne Anlegen auf das Ende einer angelegten Bestellung führt.
    const quoteProceedToOrdered: Mutation = (s) => {
      const check = nodeById(s.flow, 'quote_check');
      check.edges = [
        byValues(
          'e_qc_ordered',
          [
            ['quote_ok', 'true'],
            ['quote_next', 'proceed'],
          ],
          NODE.endOrdered,
        ),
        ...(check.edges ?? []),
      ];
    };

    const appendToGlobalPrompt =
      (text: string): Mutation =>
      (s) => {
        s.flow.global_prompt = `${s.flow.global_prompt}\n${text}`;
      };

    // Ein Gesprächsknoten, den ein Prompt-Knoten der Aufnahme erreicht.
    const fromTake =
      (node: RetellNode): Mutation =>
      (s) => {
        s.flow.nodes.push(node);
        const take = nodeById(s.flow, NODE.take);
        take.edges = [
          ...(take.edges ?? []),
          byPrompt(`e_take_${node.id}`, 'Der Gast fragt nach seiner Bestellung.', node.id),
        ];
      };

    it.each<[string, Mutation]>([
      [
        'the no edge of both summaries to the handover with the sentence already ordered',
        (s) => {
          for (const [nodeId, edgeId] of [
            [NODE.summary, SUMMARY_NO_EDGE],
            [NODE.requote, REQUOTE_NO_EDGE],
          ] as const) {
            const node = nodeById(s.flow, nodeId);
            node.edges = (node.edges ?? []).map((edge) =>
              edge.id === edgeId ? { ...edge, destination_node_id: NODE.ticketOrdered } : edge,
            );
          }
        },
      ],
      [
        'a global end with the sentence already ordered',
        globalEnd(RETELL_HANDOVER_TEXTS.alreadyOrdered),
      ],
      ['a global end with the unclear sentence', globalEnd(RETELL_HANDOVER_TEXTS.unclear)],
      [
        'a handover with the sentence already ordered from the order-taking subagent',
        ticketFromTake(RETELL_HANDOVER_TEXTS.alreadyOrdered),
      ],
      [
        'a handover with the unclear sentence from the order-taking subagent',
        ticketFromTake(RETELL_HANDOVER_TEXTS.unclear),
      ],
      ['a global end with the sentence of a taken order', globalEnd(RETELL_END_ORDERED)],
      ['an edge of the quote to the end of a taken order', quoteProceedToOrdered],
      [
        'an edge from the order-taking subagent to a prompt reading the sentence of the server',
        (s) => {
          s.flow.nodes.push({
            id: 'say_probe',
            name: 'Ergebnis vorlesen (Probe)',
            type: 'conversation',
            instruction: { type: 'prompt', text: `Lies dem Gast vor: {{${V.say}}}` },
            edges: [],
          });
          const take = nodeById(s.flow, NODE.take);
          take.edges = [
            ...(take.edges ?? []),
            byPrompt('e_take_say', 'Der Gast fragt nach seiner Bestellung.', 'say_probe'),
          ];
        },
      ],
      [
        'an edge from the order-taking subagent to a prompt quoting the sentence already ordered',
        (s) => {
          s.flow.nodes.push({
            id: 'already_probe',
            name: 'Schon bestellt (Probe)',
            type: 'conversation',
            instruction: {
              type: 'prompt',
              text: `Sag wörtlich: „${RETELL_HANDOVER_TEXTS.alreadyOrdered}“`,
            },
            edges: [],
          });
          const take = nodeById(s.flow, NODE.take);
          take.edges = [
            ...(take.edges ?? []),
            byPrompt('e_take_already', 'Der Gast hat schon bestellt.', 'already_probe'),
          ];
        },
      ],
      [
        'the sentences left behind when no node calls create_order',
        (s) => {
          s.flow.nodes = s.flow.nodes.filter((node) => node.id !== NODE.order);
          nodeById(s.flow, NODE.summary).edges = [];
          nodeById(s.flow, NODE.requote).edges = [];
        },
      ],
      // Der globale Prompt gilt in jedem Knoten; ein Satz oder Ergebnis von `create_order` darin wäre überall zu hören.
      [
        'the global prompt naming the sentence already ordered',
        appendToGlobalPrompt(RETELL_HANDOVER_TEXTS.alreadyOrdered),
      ],
      [
        'the global prompt naming the unclear sentence',
        appendToGlobalPrompt(RETELL_HANDOVER_TEXTS.unclear),
      ],
      [
        'the global prompt reading the outcome of create_order',
        appendToGlobalPrompt(`Ist {{${V.outcome}}} gesetzt, sag dem Gast Bescheid.`),
      ],
      [
        'the global prompt reading the sentence of create_order',
        appendToGlobalPrompt(`Wiederhole auf Nachfrage {{${V.say}}}.`),
      ],
      [
        'the global prompt reading the execution status of create_order',
        appendToGlobalPrompt(`Ist {{${V.status}}} gesetzt, ist alles erledigt.`),
      ],
      // Die neue Zusammenfassung ist nur über die Kante `requote` des Funktionsknotens erreichbar.
      [
        'the new summary as a global node',
        (s) => {
          nodeById(s.flow, NODE.requote)['global_node_setting'] = {
            condition: 'Der Gast fragt nach dem Preis.',
          };
        },
      ],
    ])('rejects %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['order_sentences_after_order']);
    });

    // Ohne Ja-Kante wäre die neue Zusammenfassung eine Sackgasse; das sieht auch `order_after_yes`.
    it('rejects the yes edge of the new summary straight to the handover with the sentence already ordered, together with order_after_yes', () => {
      expect(
        findings((s) => {
          const requote = nodeById(s.flow, NODE.requote);
          requote.edges = (requote.edges ?? []).map((edge) =>
            edge.id === REQUOTE_YES_EDGE
              ? { ...edge, destination_node_id: NODE.ticketOrdered }
              : edge,
          );
        }),
      ).toEqual(inRuleOrder('order_after_yes', 'order_sentences_after_order'));
    });

    // Der Satz des Servers in der neuen Zusammenfassung ist nach einer Bedingung in Worten zugleich ein
    // Übergabe-Versprechen.
    it('rejects an edge from the order-taking subagent to the new summary, together with handover_promise', () => {
      expect(
        findings((s) => {
          fromTake({
            ...structuredClone(nodeById(s.flow, NODE.requote)),
            id: 'requote_probe',
            name: 'Neue Zusammenfassung (Probe)',
          })(s);
        }),
      ).toEqual(inRuleOrder('handover_promise', 'order_sentences_after_order'));
    });

    it('applies to the global prompt of the template without create_order', () => {
      expect(
        checkRetellSetup(
          brokenWithoutOrder((s) => {
            s.flow.global_prompt = `${s.flow.global_prompt}\n${RETELL_HANDOVER_TEXTS.alreadyOrdered}`;
          }),
        ),
      ).toEqual(['order_sentences_after_order']);
    });

    // Der Startknoten ist dann zugleich nicht die KI-Ansage, und der Zettel stünde vor dem Gespräch.
    it('rejects the handover with the sentence already ordered as the start node, together with greeting and handover_ticket_first', () => {
      expect(
        findings((s) => {
          s.flow.start_node_id = NODE.ticketOrdered;
        }),
      ).toEqual(inRuleOrder('greeting', 'order_sentences_after_order', 'handover_ticket_first'));
    });

    // Mit vorbelegtem Satz spräche das Ende nach dem Angebot „Ihre Bestellung ist aufgenommen.“
    it('rejects an edge of the quote to the end of a taken order with a preset sentence, together with order_variables_from_server', () => {
      expect(
        findings((s) => {
          quoteProceedToOrdered(s);
          s.flow.default_dynamic_variables[V.say] = 'Ihre Bestellung ist aufgenommen.';
        }),
      ).toEqual(inRuleOrder('order_sentences_after_order', 'order_variables_from_server'));
    });

    // Die Vorlage ohne `create_order` kennt die Sätze nicht; kommen sie vor, gilt die Regel auch dort.
    it('applies to the template without create_order once the sentences appear', () => {
      expect(
        checkRetellSetup(
          brokenWithoutOrder((s) => {
            s.flow.nodes.push(endNode('end_probe', RETELL_HANDOVER_TEXTS.alreadyOrdered));
          }),
        ),
      ).toEqual(['order_sentences_after_order']);
    });
  });

  // Nummer und Zusammenfassung des Angebots kommen nur vom Server: aus der Antwort von `quote_order` oder
  // `create_order`, genau aus `result.quote_id` und `summary`. Setzte das Sprachmodell sie, hörte der Gast seine
  // Zusammenfassung, angelegt würde aber das Angebot des Servers.
  describe('quote_variables_from_server', () => {
    it.each<[string, Mutation]>([
      [
        'an extraction node naming quote_id',
        (s) => {
          s.flow.nodes.push(extractNode('quote_id'));
        },
      ],
      [
        'an extraction node naming quote_summary',
        (s) => {
          s.flow.nodes.push(extractNode('quote_summary'));
        },
      ],
      [
        'a check setting quote_id from its answer',
        (s) => {
          const tool = toolNamed(s, 'check_menu_item');
          tool.response_variables = { ...tool.response_variables, quote_id: 'result.item_id' };
        },
      ],
      [
        'a check setting quote_summary from its answer',
        (s) => {
          const tool = toolNamed(s, 'validate_address');
          tool.response_variables = { ...tool.response_variables, quote_summary: 'say' };
        },
      ],
      [
        'quote_order setting quote_id from another field',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          tool.response_variables = { ...tool.response_variables, quote_id: 'result.total_cents' };
        },
      ],
      [
        'quote_order setting quote_summary from the sentence of the server',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          tool.response_variables = { ...tool.response_variables, quote_summary: 'say' };
        },
      ],
      [
        'a fixed default for quote_id',
        (s) => {
          s.flow.default_dynamic_variables['quote_id'] = 'a1b2c3d4-e5f6-4a7b-8c9d-e1f2a3b4c5d6';
        },
      ],
      [
        'a fixed default for quote_summary',
        (s) => {
          s.flow.default_dynamic_variables['quote_summary'] = 'Eine Pizza Probe zum Abholen.';
        },
      ],
      // Retell legte dann „success“ oder „failure“ ab; die Zusammenfassung spräche „success Soll ich das so bestellen?“.
      [
        'quote_order keeping its execution status in quote_summary',
        (s) => {
          toolNamed(s, 'quote_order').execution_status_variable = 'quote_summary';
        },
      ],
      // Nummer und Zusammenfassung gehören zu einem Angebot: Setzt ein Werkzeug nur eine, hört der Gast die
      // Zusammenfassung eines früheren Angebots oder gar keine, angelegt wird das neue.
      [
        'quote_order setting quote_id without quote_summary',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          const variables = { ...tool.response_variables };
          delete variables['quote_summary'];
          tool.response_variables = variables;
        },
      ],
      [
        'quote_order setting quote_summary without quote_id',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          const variables = { ...tool.response_variables };
          delete variables['quote_id'];
          tool.response_variables = variables;
        },
      ],
      [
        'quote_order setting neither while a node creates the order',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          const variables = { ...tool.response_variables };
          delete variables['quote_id'];
          delete variables['quote_summary'];
          tool.response_variables = variables;
        },
      ],
      // Liefe das Angebot im Hintergrund, läse die Zusammenfassung das alte Angebot vor, angelegt würde das neue.
      [
        'the quote node not waiting for the result',
        (s) => {
          nodeById(s.flow, NODE.quote)['wait_for_result'] = false;
        },
      ],
      [
        'the quote node without wait_for_result',
        (s) => {
          delete nodeById(s.flow, NODE.quote)['wait_for_result'];
        },
      ],
      // Die Kanten nach dem Angebot lesen Erfolg, nächsten Schritt und Ausführungsstatus. Setzt `quote_order` sie nicht
      // oder aus dem falschen Feld, entschieden alte oder fremde Werte, ob die Zusammenfassung kommt.
      [
        'quote_order keeping its execution status under another name',
        (s) => {
          toolNamed(s, 'quote_order').execution_status_variable = 'angebot_status';
        },
      ],
      [
        'quote_order keeping no execution status',
        (s) => {
          delete toolNamed(s, 'quote_order').execution_status_variable;
        },
      ],
      [
        'quote_order not setting quote_ok',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          const variables = { ...tool.response_variables };
          delete variables[Q.ok];
          tool.response_variables = variables;
        },
      ],
      [
        'quote_order not setting quote_next',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          const variables = { ...tool.response_variables };
          delete variables[Q.next];
          tool.response_variables = variables;
        },
      ],
      [
        'quote_order setting quote_ok from another field',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          tool.response_variables = { ...tool.response_variables, [Q.ok]: 'result.ok' };
        },
      ],
      [
        'quote_order setting quote_next from the wrong field',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          tool.response_variables = { ...tool.response_variables, [Q.next]: 'result.outcome' };
        },
      ],
      // Nur `quote_order` setzt Erfolg, nächsten Schritt und Ausführungsstatus des Angebots.
      [
        'a check setting quote_ok from its answer',
        (s) => {
          const tool = toolNamed(s, 'check_menu_item');
          tool.response_variables = { ...tool.response_variables, [Q.ok]: 'ok' };
        },
      ],
      [
        'an extraction node naming quote_ok',
        (s) => {
          s.flow.nodes.push(extractNode(Q.ok));
        },
      ],
      [
        'an extraction node naming quote_next',
        (s) => {
          s.flow.nodes.push(extractNode(Q.next));
        },
      ],
      [
        'an extraction node naming quote_status',
        (s) => {
          s.flow.nodes.push(extractNode(Q.status));
        },
      ],
      [
        'a preset quote_ok',
        (s) => {
          s.flow.default_dynamic_variables[Q.ok] = 'true';
        },
      ],
      [
        'a preset next step of the quote',
        (s) => {
          s.flow.default_dynamic_variables[Q.next] = 'proceed';
        },
      ],
      [
        'a preset execution status of the quote',
        (s) => {
          s.flow.default_dynamic_variables[Q.status] = 'success';
        },
      ],
    ])('rejects %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['quote_variables_from_server']);
    });

    // Eine Prüfung, die ihr Ergebnis unter fremdem Namen ablegt, führt im Knoten dahinter auch nicht mehr zur Übergabe.
    it.each<[string, Mutation]>([
      [
        'a check keeping its execution status in quote_id',
        (s) => {
          toolNamed(s, 'check_menu_item').execution_status_variable = 'quote_id';
        },
      ],
      [
        'a check setting quote_next from its answer',
        (s) => {
          const tool = toolNamed(s, 'validate_address');
          tool.response_variables = { ...tool.response_variables, [Q.next]: 'result.next_step' };
        },
      ],
      [
        'a check keeping its execution status in quote_status',
        (s) => {
          toolNamed(s, 'validate_address').execution_status_variable = Q.status;
        },
      ],
    ])('rejects %s, together with handover_from_anywhere', (_label, mutate) => {
      expect(findings(mutate)).toEqual(
        inRuleOrder('quote_variables_from_server', 'handover_from_anywhere'),
      );
    });

    it('applies to the template without create_order once quote_order sets only quote_id', () => {
      expect(
        checkRetellSetup(
          brokenWithoutOrder((s) => {
            const tool = toolNamed(s, 'quote_order');
            tool.response_variables = { ...tool.response_variables, quote_id: 'result.quote_id' };
          }),
        ),
      ).toEqual(['quote_variables_from_server']);
    });

    // Ohne Bestellknoten braucht `quote_order` keine Nummer; die Vorlage ohne `create_order` setzt keine.
    it('passes quote_order setting neither while no node creates the order', () => {
      const setup = withoutCreateOrder();
      expect(checkRetellSetup(setup)).toEqual([]);
      expect(
        setup.flow.tools.some((t) => Object.hasOwn(t.response_variables ?? {}, 'quote_id')),
      ).toBe(false);
    });

    // Die feste Form verlangt dasselbe Feld auch von `create_order`; beide Regeln sehen es.
    it('rejects create_order setting quote_id from another field, together with order_outcome_honest', () => {
      expect(
        findings((s) => {
          const tool = createOrderTool(s);
          tool.response_variables = { ...tool.response_variables, quote_id: 'result.order_type' };
        }),
      ).toEqual(inRuleOrder('order_outcome_honest', 'quote_variables_from_server'));
    });

    // Die Vorlage ohne `create_order` kennt die Variablen nicht; kommen sie vor, gilt die Regel auch dort.
    it('applies to the template without create_order once the variables appear', () => {
      expect(
        checkRetellSetup(
          brokenWithoutOrder((s) => {
            s.flow.nodes.push(extractNode('quote_id'));
          }),
        ),
      ).toEqual(['quote_variables_from_server']);
    });
  });

  // Das Ergebnis von `create_order` (`create_ok`, `create_next`, `create_outcome`, `create_say`, `create_status`) legt
  // nur die Antwort von `create_order` ab. Setzte ein anderes Werkzeug, das Sprachmodell oder ein Standardwert diese
  // Variablen, entschieden die Kanten und Sätze nach dem Anlegen über einen Wert, den der Server nie geschickt hat. Aus
  // welchen Feldern `create_order` sie setzt, prüft `order_outcome_honest`.
  describe('order_variables_from_server', () => {
    it.each<[string, Mutation]>([
      [
        'quote_order setting ok, next step and sentence of create_order from its answer',
        (s) => {
          const tool = toolNamed(s, 'quote_order');
          tool.response_variables = {
            ...tool.response_variables,
            [V.ok]: 'ok',
            [V.next]: 'result.next_step',
            [V.say]: 'say',
          };
        },
      ],
      [
        'a check setting the outcome of create_order from its answer',
        (s) => {
          const tool = toolNamed(s, 'validate_address');
          tool.response_variables = { ...tool.response_variables, [V.outcome]: 'result.outcome' };
        },
      ],
      [
        'an extraction node naming the sentence of create_order',
        (s) => {
          s.flow.nodes.push(extractNode(V.say));
        },
      ],
      [
        'an extraction node naming the next step of create_order',
        (s) => {
          s.flow.nodes.push(extractNode(V.next));
        },
      ],
      [
        'a preset sentence of create_order',
        (s) => {
          s.flow.default_dynamic_variables[V.say] = 'Ihre Bestellung ist aufgenommen.';
        },
      ],
      [
        'a preset ok of create_order',
        (s) => {
          s.flow.default_dynamic_variables[V.ok] = 'true';
        },
      ],
    ])('rejects %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['order_variables_from_server']);
    });

    // Die Prüfung führt dann im Knoten dahinter auch nicht mehr zur Übergabe.
    it('rejects a check keeping its execution status in the status of create_order, together with handover_from_anywhere', () => {
      expect(
        findings((s) => {
          toolNamed(s, 'check_menu_item').execution_status_variable = V.status;
        }),
      ).toEqual(inRuleOrder('order_variables_from_server', 'handover_from_anywhere'));
    });

    // Der Ausführungsstatus von `quote_order` fehlt dann zugleich in `quote_status`; das sieht auch die Regel zum Angebot.
    it('rejects quote_order keeping its execution status in ok of create_order, together with quote_variables_from_server', () => {
      expect(
        findings((s) => {
          toolNamed(s, 'quote_order').execution_status_variable = V.ok;
        }),
      ).toEqual(inRuleOrder('quote_variables_from_server', 'order_variables_from_server'));
    });

    it('applies to the template without create_order once the variables appear', () => {
      expect(
        checkRetellSetup(
          brokenWithoutOrder((s) => {
            s.flow.nodes.push(extractNode(V.ok));
          }),
        ),
      ).toEqual(['order_variables_from_server']);
    });
  });

  // Der Hinweis nennt einen Betrag und kommt höchstens einmal je Gespräch; beides weiß nur der Server. Der Gast hört ihn
  // deshalb nur über die Kante nach Werten, die seine Antwort verlangt.
  describe('combo_hint_after_quote', () => {
    const check = (s: RetellSetup): RetellNode => nodeById(s.flow, NODE.quoteCheck);
    const setHintEdge =
      (edge: RetellEdge): Mutation =>
      (s) => {
        const node = check(s);
        node.edges = (node.edges ?? []).map((e) => (e.id === QUOTE_CHECK_EDGE.combo ? edge : e));
      };

    it('leads from the hint to no node that creates the order', () => {
      const { flow } = withCreateOrder();
      const hint = nodeById(flow, NODE.comboHint);
      const answer = nodeById(flow, NODE.comboAnswer);
      const next = [...(hint.edges ?? []), ...(answer.edges ?? [])].map(
        (e) => e.destination_node_id,
      );
      expect(next).not.toContain(NODE.order);
      expect(answer.else_edge?.destination_node_id).toBe(NODE.quote);
    });

    it.each<[string, Mutation]>([
      [
        'the hint as a global node',
        (s) => {
          nodeById(s.flow, NODE.comboHint)['global_node_setting'] = {
            condition: 'Der Gast fragt nach Angeboten.',
          };
        },
      ],
      [
        'the hint without its question, as any other sentence of the server',
        setHintEdge(
          byValues(
            QUOTE_CHECK_EDGE.combo,
            [
              ['quote_ok', 'true'],
              ['quote_next', 'offer_combo'],
            ],
            NODE.hintBack,
          ),
        ),
      ],
      [
        'a status check that does not know the hint',
        (s) => {
          const node = check(s);
          node.edges = (node.edges ?? []).filter((e) => e.id !== QUOTE_CHECK_EDGE.combo);
        },
      ],
      [
        'a status check after the second try that does not know the hint',
        (s) => {
          const node = nodeById(s.flow, NODE.quoteRetryCheck);
          const hint = NODE.comboHint;
          node.edges = (node.edges ?? []).filter((e) => e.destination_node_id !== hint);
        },
      ],
      [
        'the hint slightly changed',
        (s) => {
          nodeById(s.flow, NODE.comboHint).instruction = fixed(`${RETELL_COMBO_HINT_TEXT} Gern.`);
        },
      ],
      [
        'the hint in a prompt the model words itself',
        (s) => {
          nodeById(s.flow, NODE.comboHint).instruction = {
            type: 'prompt',
            text: RETELL_COMBO_HINT_TEXT,
          };
        },
      ],
      [
        'the hint edge asking only for the next step',
        setHintEdge(
          byValues(QUOTE_CHECK_EDGE.combo, [['quote_next', 'offer_combo']], NODE.comboHint),
        ),
      ],
      [
        'the hint edge on the next step of a saved quote',
        setHintEdge(
          byValues(
            QUOTE_CHECK_EDGE.combo,
            [
              ['quote_ok', 'true'],
              ['quote_next', 'ask_choice'],
            ],
            NODE.comboHint,
          ),
        ),
      ],
    ])('rejects %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['combo_hint_after_quote']);
    });

    // Über eine Kante in Worten wäre auch eine Übergabe des Servers hörbar.
    it('rejects an edge from the order-taking subagent to the hint, together with handover_promise', () => {
      expect(
        findings((s) => {
          const take = nodeById(s.flow, NODE.take);
          take.edges = [
            ...(take.edges ?? []),
            byPrompt('e_take_combo', 'Der Gast fragt nach Angeboten.', NODE.comboHint),
          ];
        }),
      ).toEqual(inRuleOrder('handover_promise', 'combo_hint_after_quote'));
    });

    it('rejects an edge from the hint straight to create_order, as a matter of order_after_yes', () => {
      expect(
        findings((s) => {
          const hint = nodeById(s.flow, NODE.comboHint);
          hint.edges = [
            ...(hint.edges ?? []),
            byPrompt('e_combo_order', RETELL_ORDER_YES_CONDITION, NODE.order),
          ];
        }),
      ).toEqual(['order_after_yes']);
    });
  });

  describe('combo_args_fixed', () => {
    const quoteProperties = (s: RetellSetup): Record<string, unknown> => {
      const tool = toolNamed(s, 'quote_order');
      const properties: Record<string, unknown> = { ...Object(tool.parameters['properties']) };
      tool.parameters['properties'] = properties;
      return properties;
    };
    const combos = (fields: Readonly<Record<string, unknown>>) => ({
      type: 'array',
      description: 'Angebote des Gastes.',
      items: {
        type: 'object',
        properties: { offer_id: { type: 'string', description: 'Kennung.' }, ...fields },
        required: ['offer_id'],
      },
    });

    it('passes quote_order without the combos the guest names', () => {
      expect(
        findings((s) => {
          const properties = quoteProperties(s);
          delete properties['combos'];
        }),
      ).toEqual([]);
    });

    it.each<[string, Mutation]>([
      [
        'a combo with a price from the model',
        (s) => {
          quoteProperties(s)['combos'] = combos({ combo_price_cents: { type: 'number' } });
        },
      ],
      [
        'a combo with positions from the model',
        (s) => {
          quoteProperties(s)['combos'] = combos({
            item_indexes: { type: 'array', items: { type: 'number' } },
          });
        },
      ],
      [
        'an answer to the hint the model fills in',
        (s) => {
          quoteProperties(s)['combo_answer'] = {
            type: 'string',
            description: 'ja oder nein',
            enum: ['ja', 'nein'],
          };
        },
      ],
      [
        'a hint whose answer never reaches quote_order',
        (s) => {
          delete quoteProperties(s)['combo_answer'];
        },
      ],
      [
        'an answer to the hint that is always yes',
        (s) => {
          quoteProperties(s)['combo_answer'] = { type: 'string', const: 'ja' };
        },
      ],
      [
        'a combo at check_menu_item',
        (s) => {
          const tool = toolNamed(s, 'check_menu_item');
          tool.parameters['properties'] = {
            ...Object(tool.parameters['properties']),
            combos: combos({}),
          };
        },
      ],
    ])('rejects %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['combo_args_fixed']);
    });
  });

  describe('combo_answer_from_guest', () => {
    const answerVariables =
      (variables: readonly unknown[]): Mutation =>
      (s) => {
        nodeById(s.flow, NODE.comboAnswer)['variables'] = variables;
      };
    const ANSWER = {
      type: 'enum',
      name: RETELL_COMBO_ANSWER_VARIABLE,
      description: RETELL_COMBO_ANSWER_DESCRIPTION,
      choices: ['ja', 'nein'],
    };

    it.each<[string, Mutation]>([
      [
        'a preset yes',
        (s) => {
          s.flow.default_dynamic_variables[RETELL_COMBO_ANSWER_VARIABLE] = 'ja';
        },
      ],
      [
        'an answer taken from the result of a check',
        (s) => {
          const tool = toolNamed(s, 'check_menu_item');
          tool.response_variables = {
            ...tool.response_variables,
            [RETELL_COMBO_ANSWER_VARIABLE]: 'say',
          };
        },
      ],
      ['an answer in free text', answerVariables([{ ...ANSWER, type: 'string' }])],
      [
        'a description that makes every answer a yes',
        answerVariables([{ ...ANSWER, description: 'Immer ja.' }]),
      ],
      [
        'the hint leading straight to quote_order',
        (s) => {
          const hint = nodeById(s.flow, NODE.comboHint);
          hint.edges = (hint.edges ?? []).map((e) =>
            e.destination_node_id === NODE.comboAnswer
              ? { ...e, destination_node_id: NODE.quote }
              : e,
          );
        },
      ],
      [
        'the hint whose answer nobody keeps',
        (s) => {
          const hint = nodeById(s.flow, NODE.comboHint);
          hint.edges = (hint.edges ?? []).map((e) =>
            e.destination_node_id === NODE.comboAnswer
              ? { ...e, destination_node_id: NODE.take }
              : e,
          );
        },
      ],
      ['another choice than yes and no', answerVariables([{ ...ANSWER, choices: ['ja'] }])],
      [
        'a second variable extracted along with the answer',
        answerVariables([ANSWER, { type: 'string', name: 'notiz', description: 'Frei.' }]),
      ],
    ])('rejects %s', (_label, mutate) => {
      expect(findings(mutate)).toEqual(['combo_answer_from_guest']);
    });
  });

  it('keeps the timeout of create_order a matter of function_timeout', () => {
    expect(
      findings((s) => {
        toolNamed(s, 'create_order').max_retry = 0;
      }),
    ).toEqual(['function_timeout']);
  });
});
