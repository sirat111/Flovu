import {
  type NextStep,
  RETELL_HANDOVER_RESPONSE_VARIABLES,
  RETELL_HANDOVER_VARIABLES,
  RETELL_HANDOVER_TEXTS,
  RETELL_QUOTE_VARIABLES,
  RETELL_SETUP_LIMITS,
  RETELL_HANDOVER,
  RetellHandoverParametersSchema,
  type RetellCustomTool,
  type RetellEdge,
  type RetellFlow,
  type RetellNode,
  type RetellSetupRule,
  type VoiceFunctionName,
} from '@fluvo/schemas';
import {
  asksExactly,
  asksFor,
  callsTicketTool,
  type Check,
  edgesOf,
  type Equation,
  nodeOf,
  runsExactly,
  sameEntries,
  speaksUninterrupted,
  stringsOf,
  ticketToolsOf,
  toolRefsOf,
} from './check-shared.js';

// Die Regeln der Prüfliste zur Übergabe an einen Menschen (ADR 0074): erst der Rückruf-Zettel, dann durchstellen, nach
// jedem Ergebnis; ein Rückruf wird nur zugesagt, wenn der Server ihn möglich macht. Die Reihenfolge der Befunde legt
// `RETELL_SETUP_RULES` fest, nicht diese Datei.

const TICKET = RETELL_HANDOVER_VARIABLES;
const handToHuman: NextStep = 'hand_to_human';

// ---------- Der Zettel-Knoten und das Durchstellen ----------

// Nur diese Antwort erlaubt, einen Rückruf zuzusagen: Der Zettel ist offen und trägt eine Rückrufnummer.
const CALLBACK: readonly Equation[] = [
  [TICKET.ok, 'true'],
  [TICKET.hasCallbackNumber, 'ja'],
];
// Die Kanten jedes Zettel-Knotens in fester Reihenfolge. Zuerst der Ausführungsstatus: Bei `failure` legt Retell keine
// Antwortfelder ab, und die Werte eines früheren Zettels blieben stehen. Zuletzt die Auffangkante auf `success`: Vor der
// Sonst-Kante wägt Retell die Bedingung der Übergabe von überall ab, und die träfe hier sofort wieder zu.
const TICKET_EDGES: readonly (readonly Equation[])[] = [
  [[TICKET.status, 'failure']],
  CALLBACK,
  [[TICKET.status, 'success']],
];

const ticketNodesOf = (flow: RetellFlow): RetellNode[] =>
  flow.nodes.filter((node) => callsTicketTool(flow, node));
const transferNodesOf = (flow: RetellFlow): RetellNode[] =>
  flow.nodes.filter((node) => node.type === 'transfer_call');
const isGlobal = (node: RetellNode): boolean => node['global_node_setting'] !== undefined;

// Ein fehlendes Ziel meldet `dangling_reference`.
const leadsToType = (flow: RetellFlow, edge: RetellEdge, type: RetellNode['type']): boolean => {
  const target = nodeOf(flow, edge.destination_node_id);
  return target === undefined || target.type === type;
};

// Ein Funktionsknoten, der auf den Zettel wartet und dabei nur seinen festen Satz spricht; danach führt jedes Ergebnis zum
// Durchstellen, auch ein gescheitertes. Riefe ein Prompt-Knoten das Werkzeug, legte das Modell den Zettel an, wann es
// will, und spräche dazu frei.
function ticketInFixedForm(flow: RetellFlow, node: RetellNode, tool: RetellCustomTool): boolean {
  const listed = node.edges ?? [];
  const elseEdge = node.else_edge;
  return (
    node.type === 'function' &&
    node.id !== flow.start_node_id &&
    runsExactly(node, tool) &&
    node['wait_for_result'] === true &&
    tool.speak_during_execution === false &&
    tool.speak_after_execution === false &&
    node['speak_after_execution'] !== true &&
    speaksUninterrupted(node, node.instruction?.text ?? '') &&
    node.always_edge === undefined &&
    node.skip_response_edge === undefined &&
    node.edge === undefined &&
    elseEdge !== undefined &&
    listed.length === TICKET_EDGES.length &&
    TICKET_EDGES.every((when, index) => {
      const edge = listed[index];
      return edge !== undefined && asksExactly(edge, when);
    }) &&
    edgesOf(node).every((edge) => leadsToType(flow, edge, 'transfer_call'))
  );
}

// Aus dem Durchstellen führt nur die Kante für den Fehlschlag, und die zu einem Ende.
function transferEndsTheCall(flow: RetellFlow, node: RetellNode): boolean {
  const { edge } = node;
  return (
    edge !== undefined &&
    edgesOf(node).length === 1 &&
    edge.transition_condition.type === 'prompt' &&
    edge.transition_condition.prompt === RETELL_HANDOVER.transferFailedCondition &&
    leadsToType(flow, edge, 'end')
  );
}

// Durchgestellt wird nur aus einem Zettel-Knoten heraus.
function transfersOnlyAfterTicket(flow: RetellFlow): boolean {
  const transfers = transferNodesOf(flow);
  const transferIds = new Set(transfers.map((node) => node.id));
  return (
    transfers.every(
      (node) =>
        node.id !== flow.start_node_id && !isGlobal(node) && transferEndsTheCall(flow, node),
    ) &&
    flow.nodes
      .filter((node) => !callsTicketTool(flow, node))
      .every((node) => edgesOf(node).every((edge) => !transferIds.has(edge.destination_node_id)))
  );
}

// ---------- Was der Gast über den Rückruf hört ----------

const announces = (node: RetellNode, text: string): boolean =>
  node['speak_during_execution'] === true &&
  node.instruction?.type === 'static_text' &&
  node.instruction.text === text;

// Das Durchstellen mit genau dieser Ankündigung; scheitert es, hört der Gast den Satz, der dazu passt.
function transfersWith(
  flow: RetellFlow,
  node: RetellNode,
  announcement: string,
  failed: string,
): boolean {
  const end = node.edge === undefined ? undefined : nodeOf(flow, node.edge.destination_node_id);
  return announces(node, announcement) && (end?.type !== 'end' || end.instruction?.text === failed);
}
const promisesCallback = (flow: RetellFlow, node: RetellNode): boolean =>
  transfersWith(
    flow,
    node,
    RETELL_HANDOVER_TEXTS.callback,
    RETELL_HANDOVER_TEXTS.transferFailedCallback,
  );
const promisesNothing = (flow: RetellFlow, node: RetellNode): boolean =>
  transfersWith(flow, node, RETELL_HANDOVER_TEXTS.noCallback, RETELL_HANDOVER_TEXTS.transferFailed);

// Die Zusage genau auf der einen Kante, auf jeder anderen keine. Führt eine Kante nicht zum Durchstellen, meldet das
// `handover_ticket_first`.
const promisesOnlyWithNumber = (flow: RetellFlow): boolean =>
  ticketNodesOf(flow).every((node) =>
    edgesOf(node).every((edge) => {
      const target = nodeOf(flow, edge.destination_node_id);
      if (target?.type !== 'transfer_call') return true;
      return asksExactly(edge, CALLBACK)
        ? promisesCallback(flow, target)
        : promisesNothing(flow, target);
    }),
  );

// Der Satz mit der Zusage nach einem gescheiterten Durchstellen kommt von nirgendwo sonst.
function callbackSentenceOnlyAfterTransfer(flow: RetellFlow): boolean {
  const promising = new Set(
    flow.nodes
      .filter((node) =>
        node.instruction?.text.includes(RETELL_HANDOVER_TEXTS.transferFailedCallback),
      )
      .map((node) => node.id),
  );
  return (
    !promising.has(flow.start_node_id) &&
    flow.nodes
      .filter((node) => node.type !== 'transfer_call')
      .every((node) => edgesOf(node).every((edge) => !promising.has(edge.destination_node_id)))
  );
}

// Ob es den Zettel und eine Nummer gibt, sagt nur der Server: kein anderes Werkzeug, nicht das Sprachmodell, kein
// Standardwert.
const TICKET_VARIABLES: ReadonlySet<string> = new Set(Object.values(TICKET));
const isTicketVariable = (name: string): boolean => TICKET_VARIABLES.has(name);
const onlyServerSetsTicket = (flow: RetellFlow): boolean =>
  flow.tools.every((t) =>
    t.name === 'escalate_to_human'
      ? t.execution_status_variable === TICKET.status &&
        sameEntries(t.response_variables, RETELL_HANDOVER_RESPONSE_VARIABLES)
      : !isTicketVariable(t.execution_status_variable ?? '') &&
        !Object.keys(t.response_variables ?? {}).some(isTicketVariable),
  ) &&
  flow.nodes
    .filter((node) => node.type === 'extract_dynamic_variables')
    .every((node) => !stringsOf(node['variables']).some(isTicketVariable)) &&
  [...TICKET_VARIABLES].every((name) => (flow.default_dynamic_variables[name] ?? '') === '');

// ---------- Die Wege zur Übergabe ----------

// Von überall, ohne Weg zurück ins Gespräch und mit der Pause, die nach einem gescheiterten Durchstellen die Schleife
// verhindert.
function reachedFromAnywhere(node: RetellNode): boolean {
  const setting: unknown = node['global_node_setting'];
  if (typeof setting !== 'object' || setting === null) return false;
  const condition: unknown = Reflect.get(setting, 'condition');
  return (
    typeof condition === 'string' &&
    condition.trim() !== '' &&
    Reflect.get(setting, 'cool_down') === RETELL_SETUP_LIMITS.handoverCoolDown &&
    !('go_back_conditions' in setting)
  );
}

const asksToWait = (node: RetellNode): boolean =>
  node.instruction?.type === 'static_text' && node.instruction.text === RETELL_HANDOVER_TEXTS.wait;

function hasOneWayFromAnywhere(flow: RetellFlow): boolean {
  const [node, ...others] = ticketNodesOf(flow).filter(isGlobal);
  return node !== undefined && others.length === 0 && reachedFromAnywhere(node) && asksToWait(node);
}

// Vor dem Anlegen führt die Übergabe zum Zettel-Knoten mit dem Wartesatz; die Sätze zum Stand der Bestellung stimmen nur
// hinter `create_order` (`order_outcome_honest`).
const leadsToHandover = (flow: RetellFlow, edge: RetellEdge): boolean => {
  const target = nodeOf(flow, edge.destination_node_id);
  return target === undefined || (callsTicketTool(flow, target) && asksToWait(target));
};

// Die Lagen, in denen ein Prüf-Werkzeug nicht weiterhilft: Der Server will übergeben, die Prüfung scheitert, er kennt die
// Funktion nicht, oder Retell bekam keine Antwort. Die Namen der Variablen liest die Regel am Werkzeug.
function handoverCasesOf(tool: RetellCustomTool): Equation[] {
  const variableFor = (field: string): string[] =>
    Object.entries(tool.response_variables ?? {})
      .filter(([, path]) => path === field)
      .map(([name]) => name);
  const status = tool.execution_status_variable;
  return [
    ...variableFor('result.next_step').map((name): Equation => [name, handToHuman]),
    ...variableFor('error').flatMap((name): Equation[] => [
      [name, 'check_failed'],
      [name, 'unknown_tool'],
    ]),
    ...(status === undefined ? [] : [[status, 'failure'] satisfies Equation]),
  ];
}

const CHECKS_BY_THE_MODEL: ReadonlySet<string> = new Set<VoiceFunctionName>([
  'check_menu_item',
  'validate_address',
]);

// Ruft ein Prompt-Knoten ein Prüf-Werkzeug, führt jede dieser Lagen von dort zur Übergabe; sonst redete die KI weiter, ohne
// dass es weitergeht.
const checkingNodesHandOver = (flow: RetellFlow): boolean =>
  flow.nodes.every((node) =>
    flow.tools
      .filter((t) => CHECKS_BY_THE_MODEL.has(t.name) && toolRefsOf(node).includes(t.tool_id))
      .flatMap(handoverCasesOf)
      .every(([variable, value]) => {
        const edges = edgesOf(node).filter((edge) => asksFor(edge, variable, value));
        return edges.length > 0 && edges.every((edge) => leadsToHandover(flow, edge));
      }),
  );

// Wer das Ergebnis des Angebots liest, kennt die Übergabe und führt dorthin.
const quoteChecksHandOver = (flow: RetellFlow): boolean =>
  flow.nodes.every((node) => {
    const edges = edgesOf(node);
    const reads = edges.some((edge) => asksFor(edge, RETELL_QUOTE_VARIABLES.next, 'proceed'));
    const handovers = edges.filter((edge) =>
      asksFor(edge, RETELL_QUOTE_VARIABLES.next, handToHuman),
    );
    return (
      (!reads || handovers.length > 0) && handovers.every((edge) => leadsToHandover(flow, edge))
    );
  });

// ---------- Die Regeln ----------

type HandoverRule = Extract<
  RetellSetupRule,
  | 'handover_ticket_first'
  | 'handover_callback_honest'
  | 'handover_from_anywhere'
  | 'handover_args_fixed'
>;

export const HANDOVER_RULES: Readonly<Record<HandoverRule, Check>> = {
  // Ohne Zettel wüsste im Restaurant niemand von dem Anruf, wenn keiner abnimmt. Deshalb führt zum Durchstellen nur der
  // Zettel-Knoten, und er immer, auch wenn der Zettel scheitert. Danach geht nichts zurück ins Gespräch.
  handover_ticket_first: ({ flow }) =>
    ticketNodesOf(flow).every((node) =>
      ticketToolsOf(flow)
        .filter((t) => toolRefsOf(node).includes(t.tool_id))
        .every((t) => ticketInFixedForm(flow, node, t)),
    ) && transfersOnlyAfterTicket(flow),
  // Verglichen wird wörtlich mit den freigegebenen Sätzen. Ein Gast, dem ein Rückruf zugesagt ist, ruft nicht noch einmal
  // an.
  handover_callback_honest: ({ flow }) =>
    promisesOnlyWithNumber(flow) &&
    callbackSentenceOnlyAfterTransfer(flow) &&
    onlyServerSetsTicket(flow),
  // Der Gast kommt von jeder Stelle zu einem Menschen, und jeder Weg, auf dem die KI heute nicht weiterkommt, führt dorthin.
  // Den Weg nach `create_order` prüft `order_outcome_honest`.
  handover_from_anywhere: ({ flow }) =>
    hasOneWayFromAnywhere(flow) && checkingNodesHandOver(flow) && quoteChecksHandOver(flow),
  handover_args_fixed: ({ flow }) =>
    ticketToolsOf(flow).every(
      (t) => RetellHandoverParametersSchema.safeParse(t.parameters).success,
    ),
};
