import {
  RETELL_ORDER_VARIABLES,
  RETELL_QUOTE_VARIABLE_FIELDS,
  type RetellCustomTool,
  type RetellEdge,
  type RetellFlow,
  type RetellNode,
  type RetellSetup,
} from '@fluvo/schemas';
import { edgesOf, generated } from './retell-setup.js';

// Die Vorlage nimmt die Bestellung bis zum Anlegen auf: Nach dem Ja auf die Zusammenfassung ruft ein Funktionsknoten
// `create_order` mit der festen Nummer des Angebots. Seine Kanten stehen in fester Reihenfolge (Ausführungsstatus,
// `ok == false`, schon bestellt, angelegt, neues Angebot, abgelehnt, Übergabe, Auffangkante auf `success`, sonst) und
// führen je auf ein Ende mit einem festen Satz; nur das neue Angebot und die Ablehnung, nach der neu gerechnet wird,
// gehen weiter. Die Hilfe kennt die Kennungen der Knoten und Kanten, an denen die Tests der Prüfliste genau eine Stelle
// verderben; die gültige Form selbst baut die Vorlage.

export const CREATE_ORDER_TOOL_ID = 't_create_order';

// Knoten der Vorlage.
export const NODE = {
  take: 'take',
  quote: 'quote',
  quoteCheck: 'quote_check',
  quoteRetry: 'quote_retry',
  quoteRetryCheck: 'quote_retry_check',
  quoteAgain: 'quote_again',
  quoteAsk: 'quote_ask',
  quoteRejected: 'quote_rejected',
  hintBack: 'hint_back',
  comboHint: 'combo_hint',
  comboAnswer: 'combo_answer',
  summary: 'summary',
  part1: 'part_1',
  part2: 'part_2',
  part3: 'part_3',
  part4: 'part_4',
  part5: 'part_5',
  part6: 'part_6',
  endCancel: 'end_cancel',
  endClosed: 'end_closed',
  endHuman: 'end_human',
  endExistingOrder: 'end_existing_order',
  endComplaint: 'end_complaint',
  endNotUnderstood: 'end_not_understood',
  endNotCompleted: 'end_not_completed',
  order: 'order',
  endOrdered: 'end_ordered',
  requote: 'requote',
  endUnclear: 'end_unclear',
  endAlreadyOrdered: 'end_already_ordered',
} as const;

// Die Knoten hinter dem Funktionsknoten, die nur nach dem Anlegen sprechen.
const BEHIND_ORDER: ReadonlySet<string> = new Set([
  NODE.order,
  NODE.quoteRejected,
  NODE.endOrdered,
  NODE.requote,
  NODE.endUnclear,
  NODE.endAlreadyOrdered,
]);

// Kanten des Funktionsknotens in ihrer Reihenfolge; Retell prüft sie der Reihe nach, die erste zutreffende gewinnt.
export const ORDER_EDGE = {
  failure: 'e_order_failure',
  error: 'e_order_error',
  alreadyOrdered: 'e_order_already',
  proceed: 'e_order_proceed',
  requote: 'e_order_requote',
  rejected: 'e_order_rejected',
  human: 'e_order_human',
  success: 'e_order_success',
  otherwise: 'e_order_else',
} as const;

// Kanten des Verzweigungsknotens nach dem Angebot.
export const QUOTE_CHECK_EDGE = {
  status: 'e_qc_status',
  ok: 'e_qc_ok',
  combo: 'e_qc_combo',
  otherwise: 'e_qc_else',
} as const;

export const SUMMARY_YES_EDGE = 'e_summary_yes';
export const SUMMARY_CHANGE_EDGE = 'e_summary_change';
export const SUMMARY_NO_EDGE = 'e_summary_no';
export const REQUOTE_YES_EDGE = 'e_requote_yes';
export const REQUOTE_CHANGE_EDGE = 'e_requote_change';
export const REQUOTE_NO_EDGE = 'e_requote_no';

export const QUOTE_ID_PARAMETERS = {
  type: 'object',
  properties: { quote_id: { type: 'string', const: '{{quote_id}}' } },
  required: ['quote_id'],
};

type Equation = readonly [variable: string, value: string];

export const byValues = (
  id: string,
  equations: readonly Equation[],
  destination: string,
): RetellEdge => ({
  id,
  transition_condition: {
    type: 'equation',
    operator: '&&',
    equations: equations.map(([variable, value]) => ({
      left: `{{${variable}}}`,
      operator: '==',
      right: value,
    })),
  },
  destination_node_id: destination,
});

export const byPrompt = (id: string, prompt: string, destination: string): RetellEdge => ({
  id,
  transition_condition: { type: 'prompt', prompt },
  destination_node_id: destination,
});

export const fixed = (text: string) => ({ type: 'static_text' as const, text });

export const endNode = (id: string, text: string): RetellNode => ({
  id,
  name: `Ende (${id})`,
  type: 'end',
  speak_during_execution: true,
  instruction: fixed(text),
});

export function nodeById(flow: RetellFlow, id: string): RetellNode {
  const node = flow.nodes.find((n) => n.id === id);
  if (node === undefined) throw new Error(`Testaufbau: Knoten ${id} fehlt`);
  return node;
}

export function toolNamed(setup: RetellSetup, name: string): RetellCustomTool {
  const tool = setup.flow.tools.find((t) => t.name === name);
  if (tool === undefined) throw new Error(`Testaufbau: Werkzeug ${name} fehlt`);
  return tool;
}

export const orderNode = (setup: RetellSetup): RetellNode => nodeById(setup.flow, NODE.order);
export const createOrderTool = (setup: RetellSetup): RetellCustomTool =>
  toolNamed(setup, 'create_order');

export function orderEdge(setup: RetellSetup, id: string): RetellEdge {
  const edge = edgesOf(orderNode(setup)).find((e) => e.id === id);
  if (edge === undefined) throw new Error(`Testaufbau: Kante ${id} fehlt`);
  return edge;
}

// Die Kanten des Funktionsknotens in der festen Reihenfolge, unabhängig von der Vorlage aufgeschrieben: erst der
// Ausführungsstatus (bei `failure` legt Retell keine Antwortfelder ab, alte Werte bleiben stehen), dann `ok == false`,
// dann die Ergebnisse, nur zusammen mit `ok == true`, zuletzt die Auffangkante auf `success`. Sie greift vor den
// Bedingungen globaler Knoten, die Retell vor der Sonst-Kante prüft. `ok` ist ein Text, verglichen mit "true" bzw.
// "false".
export function orderEdges(): RetellEdge[] {
  const v = RETELL_ORDER_VARIABLES;
  return [
    byValues(ORDER_EDGE.failure, [[v.status, 'failure']], NODE.endUnclear),
    byValues(ORDER_EDGE.error, [[v.ok, 'false']], NODE.endUnclear),
    byValues(
      ORDER_EDGE.alreadyOrdered,
      [
        [v.ok, 'true'],
        [v.outcome, 'already_ordered'],
      ],
      NODE.endAlreadyOrdered,
    ),
    byValues(
      ORDER_EDGE.proceed,
      [
        [v.ok, 'true'],
        [v.next, 'proceed'],
      ],
      NODE.endOrdered,
    ),
    byValues(
      ORDER_EDGE.requote,
      [
        [v.ok, 'true'],
        [v.next, 'requote'],
      ],
      NODE.requote,
    ),
    byValues(
      ORDER_EDGE.rejected,
      [
        [v.ok, 'true'],
        [v.outcome, 'order_rejected'],
      ],
      NODE.quoteRejected,
    ),
    byValues(
      ORDER_EDGE.human,
      [
        [v.ok, 'true'],
        [v.next, 'hand_to_human'],
      ],
      NODE.endNotCompleted,
    ),
    byValues(ORDER_EDGE.success, [[v.status, 'success']], NODE.endUnclear),
  ];
}

// Die Einrichtung der Vorlage mit `create_order` in der festen Form.
export function withCreateOrder(): RetellSetup {
  return structuredClone(generated());
}

// Eine Kopie der Einrichtung mit `create_order`, an der ein Test genau eine Stelle verdirbt.
export function brokenOrder(mutate: (setup: RetellSetup) => void): RetellSetup {
  const setup = withCreateOrder();
  mutate(setup);
  return setup;
}

// Die Einrichtung der Vorlage ohne die Strecke des Anlegens: kein Funktionsknoten und kein Werkzeug `create_order`,
// keine Sätze dahinter, und `quote_order` legt weder Nummer noch Zusammenfassung ab. Das Ja auf die Zusammenfassung
// endet im ehrlichen Endsatz. Für die Regeln, die nur gelten, solange kein Knoten anlegt, und für die, die auch dann
// gelten.
export function withoutCreateOrder(): RetellSetup {
  const setup = withCreateOrder();
  const { flow } = setup;
  flow.nodes = flow.nodes.filter((node) => !BEHIND_ORDER.has(node.id));
  flow.tools = flow.tools.filter((t) => t.name !== 'create_order');
  const summary = nodeById(flow, NODE.summary);
  summary.edges = (summary.edges ?? []).map((edge) =>
    edge.id === SUMMARY_YES_EDGE ? { ...edge, destination_node_id: NODE.endNotCompleted } : edge,
  );
  const quote = toolNamed(setup, 'quote_order');
  quote.response_variables = Object.fromEntries(
    Object.entries(quote.response_variables ?? {}).filter(
      ([name]) => !Object.hasOwn(RETELL_QUOTE_VARIABLE_FIELDS, name),
    ),
  );
  for (const name of Object.values(RETELL_ORDER_VARIABLES)) {
    delete flow.default_dynamic_variables[name];
  }
  return setup;
}

// Eine Kopie der Einrichtung ohne `create_order`, an der ein Test genau eine Stelle verdirbt.
export function brokenWithoutOrder(mutate: (setup: RetellSetup) => void): RetellSetup {
  const setup = withoutCreateOrder();
  mutate(setup);
  return setup;
}
