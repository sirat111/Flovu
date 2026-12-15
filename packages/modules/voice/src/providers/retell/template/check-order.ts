import {
  type NextStep,
  ORDER_NOT_CREATED_OUTCOMES,
  RETELL_COMBO_ANSWER_VARIABLE,
  RETELL_COMBO_HINT_TEXT,
  RETELL_END_ALREADY_ORDERED,
  RETELL_END_NOT_COMPLETED,
  RETELL_END_ORDER_UNCLEAR,
  RETELL_END_ORDERED,
  RETELL_ORDER_REQUOTE_TEXT,
  RETELL_ORDER_RESPONSE_VARIABLES,
  RETELL_ORDER_SUMMARY_TEXT,
  RETELL_ORDER_VARIABLES,
  RETELL_ORDER_WAIT_TEXT,
  RETELL_ORDER_YES_CONDITION,
  RETELL_QUOTE_OUTCOME_FIELDS,
  RETELL_QUOTE_VARIABLE_FIELDS,
  RETELL_QUOTE_VARIABLES,
  RetellComboAnswerParameterSchema,
  RetellComboAnswerVariableSchema,
  RetellCreateOrderParametersSchema,
  RetellQuoteCombosParameterSchema,
  type RetellCustomTool,
  type RetellEdge,
  type RetellFlow,
  type RetellNode,
  type RetellNodeType,
  type RetellSetupRule,
  type VoiceFunctionName,
} from '@fluvo/schemas';
import { type Check, edgesOf, stringsOf, toolRefsOf, VARIABLE } from './check-shared.js';

// Die Regeln der Prüfliste zu Angebot und Anlegen (ADR 0070): `create_order` nur nach dem Ja auf die vorgelesene
// Zusammenfassung, nur mit der festen Nummer des Angebots, danach nur feste Sätze in fester Form; Angebot und Ergebnis
// setzt nur der Server. Die Reihenfolge der Befunde legt `RETELL_SETUP_RULES` fest, nicht diese Datei.

// ---------- Kurznamen der festen Werte ----------

// Die Variablen des Ergebnisses von `create_order` und des Angebots.
const ORDER = RETELL_ORDER_VARIABLES;
const QUOTE = RETELL_QUOTE_VARIABLES;
// Als Wörterbuch gelesen, damit nach beliebigen Namen gefragt werden kann.
const ORDER_RESPONSE_VARIABLES: Readonly<Record<string, string>> = RETELL_ORDER_RESPONSE_VARIABLES;
const QUOTE_VARIABLE_FIELDS: Readonly<Record<string, string>> = RETELL_QUOTE_VARIABLE_FIELDS;
const QUOTE_OUTCOME_FIELDS: Readonly<Record<string, string>> = RETELL_QUOTE_OUTCOME_FIELDS;

const proceed: NextStep = 'proceed';
const requote: NextStep = 'requote';
const offerCombo: NextStep = 'offer_combo';
const handToHuman: NextStep = 'hand_to_human';
const alreadyOrdered: (typeof ORDER_NOT_CREATED_OUTCOMES)[number] = 'already_ordered';

// ---------- `create_order` ----------

// Gelesen wird der Name des Werkzeugs, nicht die Kennung der Vorlage: Jedes Werkzeug dieses Namens legt an.
const createOrderToolsOf = (flow: RetellFlow): RetellCustomTool[] =>
  flow.tools.filter((t) => t.name === 'create_order');

// Erkannt wird weit, an `tool_id` und an `tool_ids`: Jeder Knoten, der `create_order` irgendwie nennt, fällt unter die
// Regeln. Dass der Bestellknoten das Werkzeug eindeutig unter `tool_id` führt, verlangt `inFixedForm`.
function createOrderToolsCalledBy(flow: RetellFlow, node: RetellNode): RetellCustomTool[] {
  const refs = toolRefsOf(node);
  return createOrderToolsOf(flow).filter((t) => refs.includes(t.tool_id));
}

// Die Knoten, die `create_order` rufen, welcher Art auch immer.
const orderCallersOf = (flow: RetellFlow): RetellNode[] =>
  flow.nodes.filter((node) => createOrderToolsCalledBy(flow, node).length > 0);

const createsOrder = (flow: RetellFlow): boolean => orderCallersOf(flow).length > 0;

const nodeOf = (flow: RetellFlow, id: string): RetellNode | undefined =>
  flow.nodes.find((node) => node.id === id);

// ---------- Die beiden Fragen nach dem Ja ----------

// Die Sätze, auf die das Ja folgt, nach dem angelegt wird: die Zusammenfassung und die neue Zusammenfassung nach einer
// Preisänderung.
const YES_QUESTIONS: ReadonlySet<string> = new Set([
  RETELL_ORDER_SUMMARY_TEXT,
  RETELL_ORDER_REQUOTE_TEXT,
]);

// Ein Knoten mit einer der beiden Fragen wird streng oder weit erkannt. Streng, wo eine Regel ihm etwas zugesteht oder
// abverlangt, das nur ein echter Frageknoten tragen darf, die Ja-Kante zum Bestellknoten: Ein Knoten, der den Satz
// anders spricht, darf diese Kante nie haben, also verlangt sie ihm auch niemand ab. Weit, wo eine Regel etwas
// verbietet: Jeder Knoten mit dem Satz fällt darunter, gleich in welcher Form, damit keine abweichende Form am Verbot
// vorbeikommt.

// Streng: ein Gesprächsknoten, der genau diesen Satz fest spricht.
const speaksFixed = (node: RetellNode, text: string): boolean =>
  node.type === 'conversation' &&
  node.instruction?.type === 'static_text' &&
  node.instruction.text === text;

// Streng, eine der beiden Fragen: Nur von hier kann ein Ja anlegen (`onlyTheYesFrom`).
const asksForTheYes = (node: RetellNode): boolean =>
  [...YES_QUESTIONS].some((question) => speaksFixed(node, question));

// Weit: Der Knoten trägt den Satz, welcher Art auch immer, fest oder als Prompt.
const carriesText = (node: RetellNode, text: string): boolean => node.instruction?.text === text;

// Weit, eine der beiden Fragen.
const carriesAYesQuestion = (node: RetellNode): boolean =>
  [...YES_QUESTIONS].some((question) => carriesText(node, question));

// Beispiele der Feinabstimmung leiten Antworten auf Kanten, auch an der Bedingung der Kante vorbei. Eine leere Liste
// leitet nichts.
function hasFinetuneExamples(node: RetellNode): boolean {
  const examples = node['finetune_transition_examples'];
  return examples !== undefined && !(Array.isArray(examples) && examples.length === 0);
}

// Die einzige Kante von `from` zum Bestellknoten ist die Ja-Kante eines Gesprächsknotens, der eine der beiden
// Zusammenfassungen wörtlich spricht. Nur in `edges` antwortet der Gast; immer, sonst, ohne Antwort oder nach einem Wert
// legte die Bestellung ohne dieses Ja an. Die Zusammenfassung ist nicht unterbrechbar: Ein „ja, ja“ mitten im Vorlesen
// legte sonst an, bevor der Gast die Summe gehört hat.
function onlyTheYesFrom(from: RetellNode, orderNodeId: string): boolean {
  const incoming = edgesOf(from).filter((edge) => edge.destination_node_id === orderNodeId);
  const [edge] = incoming;
  if (edge === undefined) return true;
  return (
    incoming.length === 1 &&
    (from.edges ?? []).includes(edge) &&
    edge.transition_condition.type === 'prompt' &&
    edge.transition_condition.prompt === RETELL_ORDER_YES_CONDITION &&
    from.interruption_sensitivity === 0 &&
    asksForTheYes(from)
  );
}

// Dieselbe Bedingung: gleiche Art, gleicher Wortlaut bzw. gleiche Gleichungen in gleicher Reihenfolge.
function sameCondition(a: RetellEdge, b: RetellEdge): boolean {
  const x = a.transition_condition;
  const y = b.transition_condition;
  if (x.type === 'prompt') return y.type === 'prompt' && x.prompt === y.prompt;
  return (
    y.type === 'equation' &&
    x.operator === y.operator &&
    x.equations.length === y.equations.length &&
    x.equations.every((eq, index) => {
      const other = y.equations[index];
      return (
        other !== undefined &&
        eq.left === other.left &&
        eq.operator === other.operator &&
        eq.right === other.right
      );
    })
  );
}

// Die Antworten eines Knotens außer denen zum Bestellknoten, je Art der Kante in fester Reihenfolge. Die Kennungen der
// Kanten zählen nicht.
function answersBesides(node: RetellNode, orderNodeId: string): RetellEdge[][] {
  const besides = (edges: readonly (RetellEdge | undefined)[]): RetellEdge[] =>
    edges
      .filter((edge) => edge !== undefined)
      .filter((edge) => edge.destination_node_id !== orderNodeId);
  return [
    besides(node.edges ?? []),
    besides([node.else_edge]),
    besides([node.always_edge]),
    besides([node.skip_response_edge]),
    besides([node.edge]),
  ];
}

// Antworten beide Knoten gleich, abgesehen vom Ja? Wie das Ja aussieht, prüft `onlyTheYesFrom`.
function answersAlike(a: RetellNode, b: RetellNode, orderNodeId: string): boolean {
  const other = answersBesides(b, orderNodeId);
  return answersBesides(a, orderNodeId).every((edges, kind) => {
    const counterparts = other[kind] ?? [];
    return (
      edges.length === counterparts.length &&
      edges.every((edge, index) => {
        const counterpart = counterparts[index];
        return (
          counterpart !== undefined &&
          edge.destination_node_id === counterpart.destination_node_id &&
          sameCondition(edge, counterpart)
        );
      })
    );
  });
}

// ---------- Kanten nach Werten ----------

type Equation = readonly [variable: string, value: string];

// Genau diese Gleichungen, in dieser Reihenfolge, alle mit `==` und durch „und“ verbunden.
function asksExactly(edge: RetellEdge, when: readonly Equation[]): boolean {
  const condition = edge.transition_condition;
  return (
    condition.type === 'equation' &&
    condition.operator === '&&' &&
    condition.equations.length === when.length &&
    when.every(([variable, value], index) => {
      const equation = condition.equations[index];
      return (
        equation !== undefined &&
        equation.left === `{{${variable}}}` &&
        equation.operator === '==' &&
        equation.right === value
      );
    })
  );
}

// ---------- Die feste Form des Funktionsknotens ----------

// Ein Knoten, auf den eine Kante nach dem Anlegen führen muss: seine Art und sein fester Satz, wörtlich.
interface Destination {
  readonly type: RetellNodeType;
  readonly text: string;
}

const endWith = (text: string): Destination => ({ type: 'end', text });

// Die Kanten des Funktionsknotens in fester Reihenfolge; Retell prüft sie der Reihe nach, die erste zutreffende gewinnt.
// - Erst der Ausführungsstatus: Bei `failure` legt Retell keine Antwortfelder ab, alte Werte bleiben stehen.
// - Dann `ok == false`: Die Felder des Ergebnisses fehlen dann.
// - Dann die Ergebnisse, nur zusammen mit `ok == true`; „schon bestellt“ vor allen anderen, denn auch das ist eine
//   Übergabe.
// - Zuletzt die Auffangkante auf `success`: Trifft keine Kante, prüft Retell vor der Sonst-Kante noch die Bedingungen
//   globaler Knoten (Doku-Spiegel `transition-condition.md` §Evaluation order). „Mensch“ sagte dort „nicht
//   abschließen“, obwohl die Bestellung angelegt sein kann. Nach einer Antwort steht der Status immer auf `success`,
//   also endet jede unerwartete Antwort hier im Satz „unklar“. Die Sonst-Kante bleibt für alles Übrige, ebenfalls auf
//   „unklar“.
// `ok` legt Retell als Text ab, verglichen wird mit "true" bzw. "false".
const ORDER_EDGES: readonly { readonly when: readonly Equation[]; readonly to: Destination }[] = [
  { when: [[ORDER.status, 'failure']], to: endWith(RETELL_END_ORDER_UNCLEAR) },
  { when: [[ORDER.ok, 'false']], to: endWith(RETELL_END_ORDER_UNCLEAR) },
  {
    when: [
      [ORDER.ok, 'true'],
      [ORDER.outcome, alreadyOrdered],
    ],
    to: endWith(RETELL_END_ALREADY_ORDERED),
  },
  {
    when: [
      [ORDER.ok, 'true'],
      [ORDER.next, proceed],
    ],
    to: endWith(RETELL_END_ORDERED),
  },
  {
    when: [
      [ORDER.ok, 'true'],
      [ORDER.next, requote],
    ],
    to: { type: 'conversation', text: RETELL_ORDER_REQUOTE_TEXT },
  },
  {
    // Darf auch der globale Knoten „Mensch“ sein: Er ist ein Ende mit genau diesem Satz.
    when: [
      [ORDER.ok, 'true'],
      [ORDER.next, handToHuman],
    ],
    to: endWith(RETELL_END_NOT_COMPLETED),
  },
  { when: [[ORDER.status, 'success']], to: endWith(RETELL_END_ORDER_UNCLEAR) },
];
const ORDER_ELSE: Destination = endWith(RETELL_END_ORDER_UNCLEAR);

function sameEntries(
  actual: Readonly<Record<string, string>> | undefined,
  expected: Readonly<Record<string, string>>,
): boolean {
  const entries = Object.entries(actual ?? {});
  return (
    entries.length === Object.keys(expected).length &&
    entries.every(([name, field]) => Object.hasOwn(expected, name) && expected[name] === field)
  );
}

// Das Ziel hat die verlangte Art und spricht den verlangten Satz wörtlich; ein Ende spricht ihn auch, sonst endete der
// Anruf stumm. Ein fehlendes Ziel meldet `dangling_reference`.
function leadsTo(flow: RetellFlow, edge: RetellEdge, destination: Destination): boolean {
  const target = nodeOf(flow, edge.destination_node_id);
  if (target === undefined) return true;
  return (
    target.type === destination.type &&
    (target.type !== 'end' || target['speak_during_execution'] === true) &&
    target.instruction?.type === 'static_text' &&
    target.instruction.text === destination.text
  );
}

// Ein Funktionsknoten führt das Werkzeug unter `tool_id` aus. Erkannt wird der Bestellknoten auch an `tool_ids`,
// verlangt ist hier das Eindeutige; sonst liefe womöglich ein anderes Werkzeug als das geprüfte, oder keines.
const runsExactly = (node: RetellNode, tool: RetellCustomTool): boolean =>
  node.tool_id === tool.tool_id && node.tool_ids === undefined;

// Liefe die Funktion im Hintergrund, spräche die KI weiter, bevor der Ausgang feststeht. Beim Warten spricht nur der
// feste Wartesatz, danach nichts.
const waitsWithFixedSentence = (node: RetellNode, tool: RetellCustomTool): boolean =>
  node['wait_for_result'] === true &&
  node.interruption_sensitivity === 0 &&
  tool.speak_during_execution === false &&
  tool.speak_after_execution === false &&
  node['speak_after_execution'] !== true &&
  node['speak_during_execution'] === true &&
  node.instruction?.type === 'static_text' &&
  node.instruction.text === RETELL_ORDER_WAIT_TEXT;

// Das Ergebnis landet genau in den festen Variablen, aus den festen Feldern der Antwort.
const keepsTheFixedAnswer = (tool: RetellCustomTool): boolean =>
  tool.execution_status_variable === ORDER.status &&
  sameEntries(tool.response_variables, ORDER_RESPONSE_VARIABLES);

// Genau die Kanten `ORDER_EDGES` in ihrer Reihenfolge und die Sonst-Kante, jede zu ihrem festen Satz; keine andere Art
// von Kante.
function leadsOnlyToFixedSentences(flow: RetellFlow, node: RetellNode): boolean {
  const listed = node.edges ?? [];
  const elseEdge = node.else_edge;
  return (
    node.always_edge === undefined &&
    node.skip_response_edge === undefined &&
    node.edge === undefined &&
    elseEdge !== undefined &&
    leadsTo(flow, elseEdge, ORDER_ELSE) &&
    listed.length === ORDER_EDGES.length &&
    ORDER_EDGES.every(({ when, to }, index) => {
      const edge = listed[index];
      return edge !== undefined && asksExactly(edge, when) && leadsTo(flow, edge, to);
    })
  );
}

// Die feste Form des Funktionsknotens. Nach dem Anlegen spricht nur noch einer der freigegebenen Sätze, dann endet der
// Anruf; nur das neue Angebot führt zurück zur Frage nach dem Ja. Weil die Ziele Enden sind, kann danach auch kein
// globaler Knoten mehr übernehmen und etwa „nicht abschließen“ sagen, obwohl die Bestellung angelegt ist. Das Modell
// spricht nichts selbst: nicht nach dem Ergebnis, und beim Warten nur den festen Wartesatz. Der Knoten ist nicht
// unterbrechbar; sonst antwortete das Modell auf eine Unterbrechung frei, während angelegt wird.
function inFixedForm(flow: RetellFlow, node: RetellNode, tool: RetellCustomTool): boolean {
  return (
    runsExactly(node, tool) &&
    waitsWithFixedSentence(node, tool) &&
    keepsTheFixedAnswer(tool) &&
    leadsOnlyToFixedSentences(flow, node)
  );
}

// ---------- Die Sätze nach dem Anlegen ----------

// Das Ergebnis von `create_order`: alle Variablen, die seine Antwort und sein Ausführungsstatus füllen.
const ORDER_VARIABLE_NAMES: ReadonlySet<string> = new Set(Object.values(ORDER));
const isOrderVariable = (name: string): boolean => ORDER_VARIABLE_NAMES.has(name);

// Die Sätze, die nur nach dem Anlegen stimmen: aufgenommen, schon aufgenommen, unklar, und die neue Zusammenfassung nach
// einer Preisänderung. „Nicht abschließen“ gehört nicht dazu; den Satz gibt es auch vor dem Anlegen.
const AFTER_ORDER_SENTENCES: readonly string[] = [
  RETELL_END_ORDERED,
  RETELL_END_ALREADY_ORDERED,
  RETELL_END_ORDER_UNCLEAR,
  RETELL_ORDER_REQUOTE_TEXT,
];

// Nennt der Text einen Satz, der nur nach dem Anlegen stimmt, oder liest er das Ergebnis von `create_order`? Ganz oder
// als Teil.
const mentionsAfterOrder = (text: string): boolean =>
  AFTER_ORDER_SENTENCES.some((sentence) => text.includes(sentence)) ||
  [...text.matchAll(VARIABLE)].some((match) => isOrderVariable(match[1] ?? ''));

// Spricht der Knoten einen solchen Satz, fest oder im Prompt?
function speaksAfterOrder(node: RetellNode): boolean {
  const text = node.instruction?.text;
  return text !== undefined && mentionsAfterOrder(text);
}

// ---------- Das Angebot ----------

// Das Angebot ist gelungen; nur danach folgt die Zusammenfassung (in der Vorlage die Kante `e_qc_ok`).
const QUOTE_SUCCEEDED: readonly Equation[] = [
  [QUOTE.ok, 'true'],
  [QUOTE.next, proceed],
];
// Der Server gibt statt des Angebots einen Kombi-Hinweis (in der Vorlage die Kante `e_qc_combo`).
const COMBO_HINTED: readonly Equation[] = [
  [QUOTE.ok, 'true'],
  [QUOTE.next, offerCombo],
];
// Der Ausführungsstatus des Angebots ist `failure`: Retell legt dann keine Antwortfelder ab, `ok` und `next` eines
// früheren Angebots blieben stehen (in der Vorlage die Kante `e_qc_status`).
const QUOTE_FAILED: readonly Equation[] = [[QUOTE.status, 'failure']];

// Eine Kante zu einem der Knoten `targetIds` (Zusammenfassung bzw. Kombi-Hinweis) verlangt genau `when` und steht in der Liste ihres Knotens hinter einer Kante,
// die `failure` abfängt und woandershin führt. Retell prüft der Reihe nach; davor rutschte ein gescheitertes Angebot mit
// alten Werten durch.
function afterQuote(
  from: RetellNode,
  edge: RetellEdge,
  targetIds: ReadonlySet<string>,
  when: readonly Equation[],
): boolean {
  const listed = from.edges ?? [];
  const index = listed.indexOf(edge);
  return (
    index >= 0 &&
    asksExactly(edge, when) &&
    listed
      .slice(0, index)
      .some(
        (earlier) =>
          asksExactly(earlier, QUOTE_FAILED) && !targetIds.has(earlier.destination_node_id),
      )
  );
}

// Wer ein gelungenes Angebot erkennt, erkennt auch den Kombi-Hinweis; an einer Stelle ohne ihn verstummte der Server.
const knowsTheHint = (node: RetellNode): boolean => {
  const edges = edgesOf(node);
  return (
    !edges.some((edge) => asksFor(edge, QUOTE.next, proceed)) ||
    edges.some((edge) => asksFor(edge, QUOTE.next, offerCombo))
  );
};

const QUOTE_VARIABLE_SETTERS: ReadonlySet<string> = new Set<VoiceFunctionName>([
  'quote_order',
  'create_order',
]);
const isQuoteVariable = (name: string): boolean => Object.hasOwn(QUOTE_VARIABLE_FIELDS, name);

// Die Werkzeuge, die eine Variable des Angebots setzen, und ob sie alle setzen.
const setsQuoteVariable = (t: RetellCustomTool): boolean =>
  Object.keys(t.response_variables ?? {}).some(isQuoteVariable);
const setsAllQuoteVariables = (t: RetellCustomTool): boolean =>
  Object.keys(QUOTE_VARIABLE_FIELDS).every((name) =>
    Object.hasOwn(t.response_variables ?? {}, name),
  );

// Jedes Werkzeug außer `create_order` setzt Nummer und Zusammenfassung zusammen oder keine von beiden. Für
// `create_order` prüft das `order_outcome_honest`.
const quoteToolsSetBothOrNone = (flow: RetellFlow): boolean =>
  flow.tools
    .filter((t) => t.name !== 'create_order')
    .every((t) => !setsQuoteVariable(t) || setsAllQuoteVariables(t));

// Ruft ein Knoten `create_order`, setzt `quote_order` beide; sonst gäbe es kein Angebot, zu dem das Ja gehört.
const quoteOrderSetsBoth = (flow: RetellFlow): boolean =>
  !createsOrder(flow) ||
  flow.tools.filter((t) => t.name === 'quote_order').every((t) => setsAllQuoteVariables(t));

// Ein Funktionsknoten, der ein Werkzeug mit Variablen des Angebots ruft, wartet auf das Ergebnis. Für `create_order`
// prüft das `order_outcome_honest`.
const quoteNodesWait = (flow: RetellFlow): boolean =>
  flow.nodes
    .filter((node) => node.type === 'function' && node['wait_for_result'] !== true)
    .every((node) =>
      flow.tools.every(
        (t) =>
          t.name === 'create_order' ||
          !toolRefsOf(node).includes(t.tool_id) ||
          !setsQuoteVariable(t),
      ),
    );

// Eine Variable des Angebots setzt nur die Antwort von `quote_order` oder `create_order`, und nur aus ihrem festen
// Feld; kein Ausführungsstatus.
const onlyServerSetsQuote = (flow: RetellFlow): boolean =>
  flow.tools.every(
    (t) =>
      !isQuoteVariable(t.execution_status_variable ?? '') &&
      Object.entries(t.response_variables ?? {}).every(
        ([name, field]) =>
          !isQuoteVariable(name) ||
          (QUOTE_VARIABLE_SETTERS.has(t.name) && QUOTE_VARIABLE_FIELDS[name] === field),
      ),
  );

// Das Sprachmodell legt keine Variable des Angebots aus dem Gespräch ab.
const modelSetsNoQuote = (flow: RetellFlow): boolean =>
  flow.nodes
    .filter((node) => node.type === 'extract_dynamic_variables')
    .every((node) => !stringsOf(node['variables']).some(isQuoteVariable));

// Kein Standardwert ist ein Angebot.
const quoteStartsEmpty = (flow: RetellFlow): boolean =>
  Object.keys(QUOTE_VARIABLE_FIELDS).every(
    (name) => (flow.default_dynamic_variables[name] ?? '') === '',
  );

// ---------- Ausgang des Angebots ----------

const quoteOrderToolsOf = (flow: RetellFlow): RetellCustomTool[] =>
  flow.tools.filter((t) => t.name === 'quote_order');

// Die Variablen, nach denen die Kanten hinter dem Angebot verzweigen (`QUOTE_SUCCEEDED`, `QUOTE_FAILED`): Erfolg,
// nächster Schritt und Ausführungsstatus.
const QUOTE_OUTCOME_NAMES: ReadonlySet<string> = new Set([
  ...Object.keys(QUOTE_OUTCOME_FIELDS),
  QUOTE.status,
]);
const isQuoteOutcome = (name: string): boolean => QUOTE_OUTCOME_NAMES.has(name);

// Ruft ein Knoten `create_order`, legt jedes `quote_order` seinen Ausführungsstatus, Erfolg und nächsten Schritt in den
// festen Variablen ab, aus den festen Feldern, den Status nur als Ausführungsstatus. Sonst fragten die Kanten nach dem
// Angebot Werte ab, die nie gesetzt werden oder noch von einem früheren Angebot stehen.
const quoteOrderSetsOutcome = (flow: RetellFlow): boolean =>
  !createsOrder(flow) ||
  quoteOrderToolsOf(flow).every(
    (t) =>
      t.execution_status_variable === QUOTE.status &&
      !Object.hasOwn(t.response_variables ?? {}, QUOTE.status) &&
      Object.entries(QUOTE_OUTCOME_FIELDS).every(
        ([name, field]) => t.response_variables?.[name] === field,
      ),
  );

// Ruft ein Knoten `create_order`, setzt kein anderes Werkzeug, kein Extraktionsknoten und kein Standardwert diese
// Variablen; ein fester Erfolg führte sonst ohne Angebot zur Zusammenfassung.
const onlyQuoteOrderSetsOutcome = (flow: RetellFlow): boolean =>
  !createsOrder(flow) ||
  (flow.tools
    .filter((t) => t.name !== 'quote_order')
    .every(
      (t) =>
        !isQuoteOutcome(t.execution_status_variable ?? '') &&
        !Object.keys(t.response_variables ?? {}).some(isQuoteOutcome),
    ) &&
    flow.nodes
      .filter((node) => node.type === 'extract_dynamic_variables')
      .every((node) => !stringsOf(node['variables']).some(isQuoteOutcome)) &&
    [...QUOTE_OUTCOME_NAMES].every((name) => (flow.default_dynamic_variables[name] ?? '') === ''));

// Ruft ein Knoten `create_order`, spricht das Modell rund um `quote_order` nichts selbst: nicht beim Warten und nicht
// nach dem Ergebnis, weder am Werkzeug noch am Knoten, der es ruft. Den Ausgang hört der Gast nur als festen Satz.
const quoteSpeaksNothingItself = (flow: RetellFlow): boolean => {
  if (!createsOrder(flow)) return true;
  const quoteTools = quoteOrderToolsOf(flow);
  return (
    quoteTools.every(
      (t) => t.speak_during_execution === false && t.speak_after_execution === false,
    ) &&
    flow.nodes
      .filter((node) => quoteTools.some((t) => toolRefsOf(node).includes(t.tool_id)))
      .every((node) => node['speak_after_execution'] !== true)
  );
};

// ---------- Kombis ----------

const isComboAnswer = (name: string): boolean => name === RETELL_COMBO_ANSWER_VARIABLE;

function asksFor(edge: RetellEdge, variable: string, value: string): boolean {
  const condition = edge.transition_condition;
  return (
    condition.type === 'equation' &&
    condition.equations.some((eq) => eq.left === `{{${variable}}}` && eq.right === value)
  );
}

function propertiesOf(tool: RetellCustomTool): Readonly<Record<string, unknown>> {
  const properties = tool.parameters['properties'];
  return typeof properties === 'object' && properties !== null ? { ...properties } : {};
}

const callsQuoteOrder = (flow: RetellFlow, nodeId: string): boolean => {
  const node = nodeOf(flow, nodeId);
  return (
    node !== undefined && quoteOrderToolsOf(flow).some((t) => toolRefsOf(node).includes(t.tool_id))
  );
};

// Ein Extraktionsknoten, der die Antwort auf den Hinweis nennt, legt nur sie ab, als „ja“ oder „nein“.
function extractsOnlyTheAnswer(node: RetellNode): boolean {
  const variables = node['variables'];
  return (
    Array.isArray(variables) &&
    variables.length === 1 &&
    RetellComboAnswerVariableSchema.safeParse(variables[0]).success
  );
}

// ---------- Die Regeln ----------

type OrderRule = Extract<
  RetellSetupRule,
  | 'order_after_yes'
  | 'order_summary_after_quote'
  | 'order_args_fixed'
  | 'order_outcome_honest'
  | 'order_sentences_after_order'
  | 'quote_variables_from_server'
  | 'order_variables_from_server'
  | 'combo_hint_after_quote'
  | 'combo_args_fixed'
  | 'combo_answer_from_guest'
>;

// Je Regel zu Angebot und Anlegen: Ist sie eingehalten?
export const ORDER_RULES: Readonly<Record<OrderRule, Check>> = {
  // Genau ein Funktionsknoten legt an, kein globaler Knoten und nicht der Startknoten, und er wird nur über die Ja-Kante
  // nach einer der beiden Zusammenfassungen erreicht. Ein Prompt-Knoten mit `create_order` unter seinen Werkzeugen
  // legte an, wann das Modell will.
  //
  // Jede der beiden Zusammenfassungen hat diese Ja-Kante; ohne sie antwortete das Modell auf das Ja frei, etwa
  // „aufgenommen“, ohne dass etwas angelegt ist. Die neue Zusammenfassung antwortet auf Ändern und Nein wie die
  // Zusammenfassung. An beiden leiten keine Beispiele der Feinabstimmung: Ein Beispiel „nein“ zum Bestellknoten legte
  // sonst an der Ja-Bedingung vorbei an.
  //
  // Die Zusammenfassung gibt es: Ohne sie (etwa noch mit dem Text der Vorlage ohne `create_order`) erreichte nur die
  // neue Zusammenfassung den Bestellknoten, und die liegt selbst hinter ihm. Höchstens eine verlangt
  // `order_summary_after_quote`.
  order_after_yes: ({ flow }) => {
    const callers = orderCallersOf(flow);
    const [node] = callers;
    if (node === undefined) return true;
    const summaries = flow.nodes.filter((n) => speaksFixed(n, RETELL_ORDER_SUMMARY_TEXT));
    const requotes = flow.nodes.filter((n) => speaksFixed(n, RETELL_ORDER_REQUOTE_TEXT));
    return (
      callers.length === 1 &&
      summaries.length > 0 &&
      node.type === 'function' &&
      node['global_node_setting'] === undefined &&
      node.id !== flow.start_node_id &&
      flow.nodes.every((from) => onlyTheYesFrom(from, node.id)) &&
      [...summaries, ...requotes].every((question) =>
        edgesOf(question).some((edge) => edge.destination_node_id === node.id),
      ) &&
      requotes.every((requote) =>
        summaries.every((summary) => answersAlike(summary, requote, node.id)),
      ) &&
      flow.nodes.filter(carriesAYesQuestion).every((n) => !hasFinetuneExamples(n))
    );
  },
  // Die Zusammenfassung hört der Gast nur direkt nach einem gelungenen Angebot (`afterQuote`), damit er Ja zu genau dem
  // Angebot sagt, das angelegt wird. Sie ist kein globaler Knoten, nicht der Startknoten und es gibt sie höchstens
  // einmal. Gilt nur, wenn ein Knoten `create_order` ruft; sonst legt kein Ja etwas an. Wer die neue Zusammenfassung
  // erreicht, prüfen `order_sentences_after_order` und `order_outcome_honest`.
  //
  // Vom Angebot hört der Gast nur diese Zusammenfassung (`quoteSpeaksNothingItself`): Spräche das Modell nach
  // `quote_order` selbst, nennte es das Angebot in eigenen Worten, auch ein gescheitertes, und die Summe nicht als Satz
  // des Servers (Regel 5).
  order_summary_after_quote: ({ flow }) => {
    if (!createsOrder(flow)) return true;
    const summaries = flow.nodes.filter((node) => carriesText(node, RETELL_ORDER_SUMMARY_TEXT));
    const summaryIds: ReadonlySet<string> = new Set(summaries.map((node) => node.id));
    return (
      quoteSpeaksNothingItself(flow) &&
      summaries.length <= 1 &&
      summaries.every(
        (node) => node['global_node_setting'] === undefined && node.id !== flow.start_node_id,
      ) &&
      flow.nodes.every((from) =>
        edgesOf(from)
          .filter((edge) => summaryIds.has(edge.destination_node_id))
          .every((edge) => afterQuote(from, edge, summaryIds, QUOTE_SUCCEEDED)),
      )
    );
  },
  order_args_fixed: ({ flow }) =>
    createOrderToolsOf(flow).every(
      (t) => RetellCreateOrderParametersSchema.safeParse(t.parameters).success,
    ),
  // Nach dem Aufruf die feste Form (`inFixedForm`). Die Vorlage kommt vom Server; verglichen wird wörtlich mit den
  // freigegebenen Sätzen, nicht nach Wörtern geraten. Ein Gast, dem „nicht angelegt“ gesagt wird, bestellt sonst ein
  // zweites Mal; einer, dem „aufgenommen“ gesagt wird, wartet vergeblich.
  order_outcome_honest: ({ flow }) =>
    flow.nodes
      .filter((node) => node.type === 'function')
      .every((node) =>
        createOrderToolsCalledBy(flow, node).every((t) => inFixedForm(flow, node, t)),
      ),
  // Die Sätze, die nur nach dem Anlegen stimmen, und jeder Satz mit dem Ergebnis von `create_order` sind nur über eine
  // Kante eines Knotens erreichbar, der `create_order` ruft: nicht als globaler Knoten, nicht als Startknoten, nicht über
  // eine Kante von anderswo. Sonst hörte der Gast „aufgenommen“ oder „schon aufgenommen“, ohne dass etwas angelegt ist.
  // Ruft kein Knoten `create_order`, gibt es keinen solchen Satz. Der globale Prompt gilt in jedem Knoten und nennt
  // keinen dieser Sätze und kein Ergebnis von `create_order`. Wohin die Kanten aus der neuen Zusammenfassung führen,
  // prüfen `order_after_yes` und die übrigen Regeln; welcher Satz auf welche Kante des Funktionsknotens folgt,
  // `order_outcome_honest`.
  order_sentences_after_order: ({ flow }) => {
    if (mentionsAfterOrder(flow.global_prompt)) return false;
    const callers = new Set(orderCallersOf(flow).map((node) => node.id));
    const speaking = flow.nodes.filter(speaksAfterOrder);
    if (callers.size === 0) return speaking.length === 0;
    const speakingIds = new Set(speaking.map((node) => node.id));
    return (
      speaking.every(
        (node) => node['global_node_setting'] === undefined && node.id !== flow.start_node_id,
      ) &&
      flow.nodes
        .filter((from) => !callers.has(from.id))
        .every((from) => edgesOf(from).every((edge) => !speakingIds.has(edge.destination_node_id)))
    );
  },
  // Nummer und Zusammenfassung des Angebots setzt nur die Antwort von `quote_order` oder `create_order`, genau aus
  // `result.quote_id` bzw. `summary` (ADR 0070). Setzte das Sprachmodell sie oder ein anderes Werkzeug, hörte der Gast
  // eine Zusammenfassung, angelegt würde aber das Angebot des Servers. Ein fester Standardwert wäre ein Angebot, das kein
  // Server abgelegt hat; ein Ausführungsstatus („success“) ebenso.
  //
  // Nummer und Zusammenfassung gehören zu einem Angebot: Jedes Werkzeug setzt beide oder keine, sonst hörte der Gast die
  // Zusammenfassung eines früheren Angebots oder keine. Ruft ein Knoten `create_order`, setzt `quote_order` beide. Ein
  // Funktionsknoten, der ein solches Werkzeug ruft, wartet auf das Ergebnis; im Hintergrund läse die Zusammenfassung
  // noch das alte Angebot vor, angelegt würde das neue. Für `create_order` prüft beides `order_outcome_honest`.
  //
  // Ruft ein Knoten `create_order`, setzt Erfolg, nächsten Schritt und Ausführungsstatus des Angebots nur `quote_order`,
  // aus `ok` und `result.next_step`; nach ihnen entscheiden die Kanten, ob die Zusammenfassung kommt.
  quote_variables_from_server: ({ flow }) =>
    quoteToolsSetBothOrNone(flow) &&
    quoteOrderSetsBoth(flow) &&
    quoteNodesWait(flow) &&
    onlyServerSetsQuote(flow) &&
    modelSetsNoQuote(flow) &&
    quoteStartsEmpty(flow) &&
    quoteOrderSetsOutcome(flow) &&
    onlyQuoteOrderSetsOutcome(flow),
  // Das Ergebnis von `create_order` setzt nur dessen Antwort. Legte ein anderes Werkzeug, das Sprachmodell oder ein
  // Standardwert es ab, entschieden die Kanten und Sätze nach dem Anlegen über einen Wert, den der Server zu dieser
  // Bestellung nie geschickt hat. Aus welchen Feldern `create_order` es setzt, prüft `order_outcome_honest`.
  order_variables_from_server: ({ flow }) =>
    flow.tools
      .filter((t) => t.name !== 'create_order')
      .every(
        (t) =>
          !isOrderVariable(t.execution_status_variable ?? '') &&
          !Object.keys(t.response_variables ?? {}).some(isOrderVariable),
      ) &&
    flow.nodes
      .filter((node) => node.type === 'extract_dynamic_variables')
      .every((node) => !stringsOf(node['variables']).some(isOrderVariable)) &&
    [...ORDER_VARIABLE_NAMES].every((name) => (flow.default_dynamic_variables[name] ?? '') === ''),
  // Den Kombi-Hinweis hört der Gast nur direkt nach einer Antwort des Servers, die ihn gibt (`afterQuote`), wörtlich und
  // fest: Die Ersparnis ist ein Betrag (Regel 5), und der Server zählt, dass es nur einen gibt. Er ist kein globaler und
  // nicht der Startknoten. Dass aus dem Hinweis nichts angelegt wird, prüft `order_after_yes`. Ruft ein Knoten
  // `create_order`, gibt es ihn: Der Server gibt den Hinweis auch dann, wenn die Vorlage ihn nicht kennt.
  combo_hint_after_quote: ({ flow }) => {
    // Auch der Knoten, zu dem eine Kante mit diesem Schritt führt: Dort spräche sonst ein anderer Satz.
    const offered = new Set(
      flow.nodes
        .flatMap(edgesOf)
        .filter((edge) => asksFor(edge, QUOTE.next, offerCombo))
        .map((edge) => edge.destination_node_id),
    );
    const hints = flow.nodes.filter(
      (node) => carriesText(node, RETELL_COMBO_HINT_TEXT) || offered.has(node.id),
    );
    const hintIds: ReadonlySet<string> = new Set(hints.map((node) => node.id));
    return (
      (!createsOrder(flow) || (offered.size > 0 && flow.nodes.every(knowsTheHint))) &&
      hints.every(
        (node) =>
          speaksFixed(node, RETELL_COMBO_HINT_TEXT) &&
          node['global_node_setting'] === undefined &&
          node.id !== flow.start_node_id,
      ) &&
      flow.nodes.every((from) =>
        edgesOf(from)
          .filter((edge) => hintIds.has(edge.destination_node_id))
          .every((edge) => afterQuote(from, edge, hintIds, COMBO_HINTED)),
      )
    );
  },
  // Gibt es die Argumente, dann in dieser Form; kein anderes Werkzeug nimmt sie. Spricht ein Knoten den Hinweis, hat
  // `quote_order` die Antwort darauf: Sonst bliebe ein Ja des Gastes ohne Wirkung.
  combo_args_fixed: ({ flow }) =>
    flow.tools.every((tool) => {
      const { combos, [RETELL_COMBO_ANSWER_VARIABLE]: answer } = propertiesOf(tool);
      if (tool.name !== 'quote_order') return combos === undefined && answer === undefined;
      return (
        (combos === undefined || RetellQuoteCombosParameterSchema.safeParse(combos).success) &&
        (answer === undefined
          ? !flow.nodes.some((node) => carriesText(node, RETELL_COMBO_HINT_TEXT))
          : RetellComboAnswerParameterSchema.safeParse(answer).success)
      );
    }),
  // Ein Standardwert „ja“ nähme eine Kombi ohne den Gast; ein Werkzeug als Quelle ebenso. Vom Hinweis führt eine
  // Kante zur Extraktion und keine an ihr vorbei zu `quote_order`: Das Ja ginge sonst verloren.
  combo_answer_from_guest: ({ flow }) =>
    (flow.default_dynamic_variables[RETELL_COMBO_ANSWER_VARIABLE] ?? '') === '' &&
    flow.tools.every(
      (tool) =>
        !isComboAnswer(tool.execution_status_variable ?? '') &&
        !Object.keys(tool.response_variables ?? {}).some(isComboAnswer),
    ) &&
    flow.nodes
      .filter((node) => node.type === 'extract_dynamic_variables')
      .filter((node) => stringsOf(node['variables']).some(isComboAnswer))
      .every(extractsOnlyTheAnswer) &&
    flow.nodes
      .filter((node) => carriesText(node, RETELL_COMBO_HINT_TEXT))
      .every((hint) => {
        const next = edgesOf(hint).map((edge) => edge.destination_node_id);
        return (
          next.some((id) => {
            const node = nodeOf(flow, id);
            return node?.type === 'extract_dynamic_variables' && extractsOnlyTheAnswer(node);
          }) && next.every((id) => !callsQuoteOrder(flow, id))
        );
      }),
};
