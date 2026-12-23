import {
  ComboAnswerSchema,
  RETELL_AGENT_NAME,
  RETELL_COMBO_ANSWER_DESCRIPTION,
  RETELL_COMBO_ANSWER_VARIABLE,
  RETELL_COMBO_HINT_TEXT,
  RETELL_END_ALREADY_ORDERED,
  RETELL_END_ORDER_UNCLEAR,
  RETELL_END_ORDERED,
  RETELL_EVENTS_PATH,
  RETELL_FUNCTIONS_PATH,
  RETELL_GREETING,
  RETELL_MENU_DISH_PREFIX,
  RETELL_MENU_NAMES_PROMPT_MAX_CHARS,
  RETELL_MENU_SIZE_PREFIX,
  RETELL_ORDER_REQUOTE_TEXT,
  RETELL_ORDER_RESPONSE_VARIABLES,
  RETELL_ORDER_SUMMARY_TEXT,
  RETELL_ORDER_VARIABLES,
  RETELL_ORDER_WAIT_TEXT,
  RETELL_PATIENT_RECOGNITION_NODE_IDS,
  RETELL_PRIVACY_TEXT,
  RETELL_QUOTE_OUTCOME_FIELDS,
  RETELL_QUOTE_VARIABLE_FIELDS,
  RETELL_QUOTE_VARIABLES,
  RETELL_SETUP_LIMITS,
  type AgentSpec,
  type NextStep,
  type RetellDisplayPosition,
  type RetellAgentSettings,
  type RetellCustomTool,
  type RetellEdge,
  type RetellFlow,
  type RetellNode,
  type RetellSetup,
} from '@fluvo/schemas';
import { hearingWordsOf } from './hearing-words.js';
import {
  CONDITIONS,
  DELIVERY_PROMPT,
  END_NOT_COMPLETED,
  END_WITHOUT_ORDER,
  GLOBAL_PROMPT,
  HUMAN_CONDITION,
  HUMAN_EXAMPLES,
  MENU_NAMES_INTRO,
  NOT_HUMAN_EXAMPLES,
  QUOTE_AGAIN,
  SERVER_HINT,
  TAKE_PROMPT,
  TOOL_TEXT,
} from './texts.js';
import { RETELL_MODEL, TEMPLATE_VERSION } from './version.js';

// Die Retell-Einrichtung eines Restaurants aus der Vorlage (ADR 0068 Punkt 1): Gesprächsablauf nach Variante A des
// Studios (Prüfliste) und Agent-Einstellungen nach den Leitplanken. Rein und ohne Netz; dieselbe Spezifikation ergibt
// dieselbe Einrichtung. Eine Spezifikation einer anderen Vorlagen-Version ist ein Fehler des Aufrufers. Die festen Werte
// (Grenzen, KI-Ansage, Pfade, die Sätze rund um das Anlegen) kommen aus `packages/schemas`, gegen die auch die
// Prüfliste prüft.
//
// Umfang dieser Version (ADR 0070): Aufnahme mit den Prüf-Funktionen des Servers, Extras und „ohne“ eingeschlossen,
// Angebot mit Name und Adresse, die Zusammenfassung des Servers, auf das ausdrückliche Ja `create_order` mit der
// Nummer des Angebots, danach genau ein freigegebener Endsatz. Kombis (ADR 0065): Die KI nennt nur die Kennung eines
// Angebots, das der Gast will; den Hinweis auf eine günstigere Kombi gibt der Server. Rückruf-Zettel und Durchstellen an die zweite Nummer gibt
// es noch nicht. Auf jedem Weg zum Menschen und über den globalen Ausweg endet das Gespräch deshalb in einem Endknoten
// mit einem festen Satz, der kein Verbinden ankündigt. Will der Server übergeben, wird sein Satz nicht gesprochen, denn
// er kündigt ein Verbinden an.
//
// Die gemerkte Adresse (`get_customer_by_phone`) bietet diese Version nicht an.

// Wo der Gast Gerichte, Namen und Adresse sagt (`RETELL_LISTENING_NODE_IDS`), wartet die KI, nachdem er aufgehört hat
// zu sprechen, damit sie in eine Pause nicht hineinspricht („Mein Name ist … Meier“). Überall sonst antwortet sie ohne
// feste Pause. Werte in `packages/schemas`.
const LISTENING_RESPONSIVENESS = RETELL_SETUP_LIMITS.listeningResponsiveness;

// Dort und wo der Gast ebenso frei antwortet (`RETELL_PATIENT_RECOGNITION_NODE_IDS`), wartet auch die Spracherkennung
// auf weitere Worte, sonst zerfällt ein Satz mit einer Pause in Bruchstücke. Derselbe Anbieter wie ohne die
// Einstellung; die genauere Erkennung (`stt_mode: accurate`) wählte womöglich einen anderen, also einen neuen
// Unterauftragsverarbeiter (ADR 0068, Nachtrag „Version 11“).
const PATIENT_RECOGNITION: ReadonlySet<string> = new Set(RETELL_PATIENT_RECOGNITION_NODE_IDS);
const withRecognition = (node: RetellNode): RetellNode =>
  PATIENT_RECOGNITION.has(node.id)
    ? {
        ...node,
        stt_mode: 'custom',
        custom_stt_config: { ...RETELL_SETUP_LIMITS.patientRecognition },
      }
    : node;

// Stimme wie im Prüfstand; gewählt wird sie mit E9.
const VOICE_ID = 'cartesia-Lina';
const TIMEZONE = 'Europe/Berlin';

// Was Retell aus einer Antwort der Prüf-Funktionen ablegt. Fehlt ein Feld in einer Antwort, bleibt vermutlich der alte
// Wert stehen. Abgelegt wird deshalb nur, was in jeder Antwort steht (`ok`, `say`), oder was in jeder Antwort mit
// demselben `ok` steht (`result.next_step` bei `ok` true, `error` bei `ok` false); diese Werte liest eine Kante nur
// zusammen mit diesem `ok`.
const CHECK_RESPONSE_VARIABLES = {
  check_ok: 'ok',
  check_next: 'result.next_step',
  check_error: 'error',
};
const QUOTE = RETELL_QUOTE_VARIABLES;
const ORDER = RETELL_ORDER_VARIABLES;
// Dazu legt `quote_order` Nummer und Zusammenfassung des Angebots ab, `create_order` nach einer Preisänderung dieselben
// Variablen mit dem neuen Angebot. Beide stehen nur in einer Antwort mit neuem Angebot (`next_step` `proceed` bzw.
// `requote`). Die Nummer liest `create_order` (fest eingesetzt über `const`), die Zusammenfassung lesen die
// Zusammenfassung und die neue Zusammenfassung nach einer Preisänderung; beide erreicht nur die Kante mit genau diesem
// Schritt.
const QUOTE_RESPONSE_VARIABLES = {
  ...RETELL_QUOTE_OUTCOME_FIELDS,
  [QUOTE.error]: 'error',
  [QUOTE.say]: 'say',
  ...RETELL_QUOTE_VARIABLE_FIELDS,
};
const RESPONSE_VARIABLE_NAMES = [
  ...new Set([
    ...Object.keys(CHECK_RESPONSE_VARIABLES),
    'check_status',
    ...Object.keys(QUOTE_RESPONSE_VARIABLES),
    QUOTE.status,
    ...Object.keys(RETELL_ORDER_RESPONSE_VARIABLES),
    ORDER.status,
  ]),
];

// Die Variable mit der Nummer des Angebots; `create_order` bekommt sie fest eingesetzt, nie vom Sprachmodell.
const QUOTE_ID_VARIABLE: keyof typeof RETELL_QUOTE_VARIABLE_FIELDS = 'quote_id';

// Der Server gibt statt des Angebots einen Kombi-Hinweis.
const COMBO_HINT_STEP: NextStep = 'offer_combo';

// Rückfragen des Angebots nach Name oder Straße: Die KI spricht den Satz des Servers und legt das Angebot gleich nach
// der Antwort des Gastes neu an.
const ASK_STEPS = ['ask_name', 'ask_street'] as const satisfies readonly NextStep[];

// Nächste Schritte des Angebots, nach denen die KI den Satz des Servers spricht und in die Aufnahme zurückgeht: alle,
// die diese Vorlagen-Version kennt, außer der Zusammenfassung (`proceed`), dem Kombi-Hinweis (`offer_combo`), den
// Rückfragen nach Name und Straße (`ASK_STEPS`), der Übergabe (`hand_to_human`) und dem neuen Angebot nach einer Preisänderung (`requote`, nur bei
// `create_order`). Fest aufgezählt statt aus dem Schema gelesen: Ein neuer Schritt des Servers ändert die Vorlage erst
// mit einer neuen Version (ADR 0068), sonst schriebe der Abgleich-Takt die Einrichtung bei Retell still um. Einen
// Schritt, den sie nicht kennt, beendet die Vorlage ohne Satz des Servers.
const HINT_STEPS = [
  'retry_call',
  'ask_size',
  'ask_choice',
  'ask_which_item',
  'ask_postal_code',
  'ask_district',
  'offer_alternative',
  'inform_closed',
] as const satisfies readonly NextStep[];

const TOOL_IDS = {
  checkMenuItem: 't_check_menu_item',
  validateAddress: 't_validate_address',
  quoteOrder: 't_quote_order',
  createOrder: 't_create_order',
} as const;

const text = (description: string) => ({ type: 'string', description });
const ids = (description: string) => ({
  type: 'array',
  items: { type: 'string' },
  description,
});
// Namen, wie der Gast sie sagt; im Schema dieselbe Form wie Kennungen, aber fuer den Leser getrennt.
const texts = (description: string) => ({
  type: 'array',
  items: { type: 'string' },
  description,
});
const orderType = (description: string) => ({
  type: 'string',
  enum: ['pickup', 'delivery'],
  description,
});

interface ToolDraft {
  readonly toolId: string;
  readonly name: string;
  readonly description: string;
  readonly properties: Record<string, unknown>;
  readonly required: readonly string[];
  readonly variables: Record<string, string>;
  readonly statusVariable: string;
  // Spricht die KI nach dem Ergebnis selbst? Beim Angebot und beim Anlegen nicht: Die Summe kommt nur über den festen
  // Text der Zusammenfassung, das Ergebnis des Anlegens nur über die festen Endsätze (Regel 5).
  readonly speakAfter: boolean;
  // Wie lange Retell je Versuch wartet und wie oft es wiederholt; ohne Angabe die Grenzen einer Prüfung.
  readonly limits?: { readonly timeoutMs: number; readonly maxRetry: number };
}

function tool(spec: AgentSpec, draft: ToolDraft): RetellCustomTool {
  return {
    tool_id: draft.toolId,
    type: 'custom',
    name: draft.name,
    url: `${spec.server_base_url}${RETELL_FUNCTIONS_PATH}`,
    method: 'POST',
    description: draft.description,
    parameters: {
      type: 'object',
      properties: draft.properties,
      required: [...draft.required],
    },
    response_variables: draft.variables,
    execution_status_variable: draft.statusVariable,
    speak_during_execution: false,
    speak_after_execution: draft.speakAfter,
    timeout_ms: draft.limits?.timeoutMs ?? RETELL_SETUP_LIMITS.functionTimeoutMs,
    max_retry: draft.limits?.maxRetry ?? RETELL_SETUP_LIMITS.functionMaxRetry,
  };
}

// Die Argumente folgen den Schemas der Prüf-Funktionen (`order-checks.ts`); der Server prüft sie dort noch einmal.
function toolsOf(spec: AgentSpec): RetellCustomTool[] {
  return [
    tool(spec, {
      toolId: TOOL_IDS.checkMenuItem,
      name: 'check_menu_item',
      description: TOOL_TEXT.checkMenuItem,
      properties: {
        query: text(TOOL_TEXT.query),
        item_id: text(TOOL_TEXT.itemId),
        size: text(TOOL_TEXT.size),
        variant_id: text(TOOL_TEXT.variantId),
        choice_ids: ids(TOOL_TEXT.choiceIds),
        extras: texts(TOOL_TEXT.extras),
        without: texts(TOOL_TEXT.without),
        option_ids: ids(TOOL_TEXT.optionIds),
        removed_ingredient_ids: ids(TOOL_TEXT.removedIngredientIds),
        order_type: orderType(TOOL_TEXT.orderType),
      },
      required: [],
      variables: CHECK_RESPONSE_VARIABLES,
      statusVariable: 'check_status',
      speakAfter: true,
    }),
    tool(spec, {
      toolId: TOOL_IDS.validateAddress,
      name: 'validate_address',
      description: TOOL_TEXT.validateAddress,
      properties: {
        street: text(TOOL_TEXT.street),
        house_number: text(TOOL_TEXT.houseNumber),
        postal_code: text(TOOL_TEXT.postalCode),
        city_district: text(TOOL_TEXT.cityDistrict),
      },
      required: [],
      variables: CHECK_RESPONSE_VARIABLES,
      statusVariable: 'check_status',
      speakAfter: true,
    }),
    // Name und bei Lieferung die volle Adresse gehören zum Angebot (ADR 0070); nie die Rufnummer, die setzt der Server,
    // und nie ein Betrag oder eine Kennung des Servers.
    tool(spec, {
      toolId: TOOL_IDS.quoteOrder,
      name: 'quote_order',
      description: TOOL_TEXT.quoteOrder,
      properties: {
        order_type: orderType(TOOL_TEXT.quoteOrderType),
        items: {
          type: 'array',
          description: TOOL_TEXT.items,
          items: {
            type: 'object',
            properties: {
              item_id: text(TOOL_TEXT.quoteItemId),
              variant_id: text(TOOL_TEXT.quoteVariantId),
              quantity: { type: 'integer', description: TOOL_TEXT.quantity },
              choice_ids: ids(TOOL_TEXT.choiceIds),
              option_ids: ids(TOOL_TEXT.quoteOptionIds),
              removed_ingredient_ids: ids(TOOL_TEXT.quoteRemovedIngredientIds),
            },
            required: ['item_id', 'variant_id', 'quantity'],
          },
        },
        combos: {
          type: 'array',
          description: TOOL_TEXT.combos,
          items: {
            type: 'object',
            properties: { offer_id: text(TOOL_TEXT.offerId) },
            required: ['offer_id'],
          },
        },
        // Fest eingesetzt wie die Nummer des Angebots, ohne Beschreibung: Das Modell füllt die Antwort nicht aus.
        [RETELL_COMBO_ANSWER_VARIABLE]: {
          type: 'string',
          const: `{{${RETELL_COMBO_ANSWER_VARIABLE}}}`,
        },
        contact_name: text(TOOL_TEXT.contactName),
        delivery_address: {
          type: 'object',
          description: TOOL_TEXT.deliveryAddress,
          properties: {
            street: text(TOOL_TEXT.street),
            house_number: text(TOOL_TEXT.houseNumber),
            postal_code: text(TOOL_TEXT.postalCode),
            city_district: text(TOOL_TEXT.cityDistrict),
            floor: text(TOOL_TEXT.floor),
          },
          required: ['postal_code'],
        },
      },
      required: ['order_type', 'items', RETELL_COMBO_ANSWER_VARIABLE],
      variables: QUOTE_RESPONSE_VARIABLES,
      statusVariable: QUOTE.status,
      speakAfter: false,
    }),
    // Einziges Argument ist die Nummer des vorgelesenen Angebots, von Retell aus der Variable eingesetzt (`const`, ohne
    // Beschreibung): Das Sprachmodell wählt kein anderes Angebot und gibt nichts dazu. Länger warten und einmal
    // wiederholen: Bei unklarem Ausgang antwortet der Server 503, die Wiederholung findet die Bestellung über die Nummer.
    tool(spec, {
      toolId: TOOL_IDS.createOrder,
      name: 'create_order',
      description: TOOL_TEXT.createOrder,
      properties: {
        quote_id: { type: 'string', const: `{{${QUOTE_ID_VARIABLE}}}` },
      },
      required: [QUOTE_ID_VARIABLE],
      variables: { ...RETELL_ORDER_RESPONSE_VARIABLES },
      statusVariable: ORDER.status,
      speakAfter: false,
      limits: {
        timeoutMs: RETELL_SETUP_LIMITS.createOrderTimeoutMs,
        maxRetry: RETELL_SETUP_LIMITS.createOrderMaxRetry,
      },
    }),
  ];
}

// ---------- Kanten ----------

const NODE = {
  start: 'start',
  take: 'take',
  delivery: 'delivery',
  quote: 'quote',
  quoteCheck: 'quote_check',
  quoteRetry: 'quote_retry',
  quoteRetryCheck: 'quote_retry_check',
  quoteAgain: 'quote_again',
  quoteAsk: 'quote_ask',
  hintBack: 'hint_back',
  comboHint: 'combo_hint',
  comboAnswer: 'combo_answer',
  summary: 'summary',
  order: 'order',
  requote: 'requote',
  endOrdered: 'end_ordered',
  endAlreadyOrdered: 'end_already_ordered',
  endUnclear: 'end_unclear',
  endCancel: 'end_cancel',
  endNotCompleted: 'end_not_completed',
} as const;

type Equation = readonly [variable: string, value: string];

const byPrompt = (id: string, prompt: string, destination: string): RetellEdge => ({
  id,
  transition_condition: { type: 'prompt', prompt },
  destination_node_id: destination,
});
// Alle Gleichungen müssen gelten.
const byValues = (id: string, equations: readonly Equation[], destination: string): RetellEdge => ({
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
const always = (id: string, destination: string) => byPrompt(id, 'Always', destination);
const otherwise = (id: string, destination: string) => byPrompt(id, 'Else', destination);

// Aus einem Aufnahme-Schritt zum Ende, wenn der Server übergeben will, eine Funktion nicht kennt, eine Prüfung
// scheitert oder Retell keine Antwort bekommt. Den Satz des Servers spricht die KI dann nicht (Prompt).
const toEnd = (prefix: string): RetellEdge[] => [
  byValues(
    `e_${prefix}_human`,
    [
      ['check_ok', 'true'],
      ['check_next', 'hand_to_human'],
    ],
    NODE.endNotCompleted,
  ),
  byValues(
    `e_${prefix}_failed`,
    [
      ['check_ok', 'false'],
      ['check_error', 'check_failed'],
    ],
    NODE.endNotCompleted,
  ),
  byValues(
    `e_${prefix}_unknown`,
    [
      ['check_ok', 'false'],
      ['check_error', 'unknown_tool'],
    ],
    NODE.endNotCompleted,
  ),
  byValues(`e_${prefix}_status`, [['check_status', 'failure']], NODE.endNotCompleted),
];

// Auf die Zusammenfassung und auf die neue Zusammenfassung nach einer Preisänderung antwortet der Gast gleich: Nur das
// ausdrückliche Ja legt an, Ändern geht zurück in die Aufnahme, Nein endet ohne Bestellung. Will der Gast nur das
// Angebot nicht mehr, gilt das wie ein Nein auf den Hinweis, und der Server rechnet neu.
const yesChangeNo = (prefix: string): RetellEdge[] => [
  byPrompt(`e_${prefix}_yes`, CONDITIONS.yes, NODE.order),
  byPrompt(`e_${prefix}_combo_off`, CONDITIONS.comboOff, NODE.comboAnswer),
  byPrompt(`e_${prefix}_change`, CONDITIONS.change, NODE.take),
  byPrompt(`e_${prefix}_no`, CONDITIONS.no, NODE.endCancel),
];

// Nach dem Anlegen, in dieser Reihenfolge; Retell prüft die Gleichungen der Reihe nach, die erste zutreffende gewinnt.
// Erst der Ausführungsstatus: Bei `failure` (Zeitüberschreitung, 503 auch nach der Wiederholung) legt Retell keine
// Antwortfelder ab, alte Werte blieben stehen. Dann `ok == false`, dann die Ergebnisse nur zusammen mit `ok == true`,
// „schon bestellt“ vor allen anderen. Zuletzt die Auffangkante auf `success`: Sie greift vor den Bedingungen globaler
// Knoten, die Retell vor der Sonst-Kante abwägt; „Mensch“ sagte sonst „nicht abschließen“, obwohl die Bestellung
// angelegt sein kann. Jeder unklare Ausgang endet im Satz „unklar“, nie in „nicht angelegt“ (ADR 0070 Punkt 4).
const ORDER_EDGES: readonly RetellEdge[] = [
  byValues('e_order_failure', [[ORDER.status, 'failure']], NODE.endUnclear),
  byValues('e_order_error', [[ORDER.ok, 'false']], NODE.endUnclear),
  byValues(
    'e_order_already',
    [
      [ORDER.ok, 'true'],
      [ORDER.outcome, 'already_ordered'],
    ],
    NODE.endAlreadyOrdered,
  ),
  byValues(
    'e_order_proceed',
    [
      [ORDER.ok, 'true'],
      [ORDER.next, 'proceed'],
    ],
    NODE.endOrdered,
  ),
  byValues(
    'e_order_requote',
    [
      [ORDER.ok, 'true'],
      [ORDER.next, 'requote'],
    ],
    NODE.requote,
  ),
  byValues(
    'e_order_human',
    [
      [ORDER.ok, 'true'],
      [ORDER.next, 'hand_to_human'],
    ],
    NODE.endNotCompleted,
  ),
  byValues('e_order_success', [[ORDER.status, 'success']], NODE.endUnclear),
];

const fixed = (textValue: string) => ({
  type: 'static_text' as const,
  text: textValue,
});
const prompted = (textValue: string) => ({
  type: 'prompt' as const,
  text: textValue,
});
const transcript = (content: string) => ({
  transcript: [{ role: 'user', content }],
});

// Ein Ende, das seinen Satz spricht, bevor es auflegt.
const endNode = (id: string, name: string, sentence: string): RetellNode => ({
  id,
  name,
  type: 'end',
  speak_during_execution: true,
  instruction: fixed(sentence),
});

// Das Angebot beim Server anlegen, ohne Wort an den Gast: Der Server antwortet schnell, ein Wartesatz hielte nur auf.
const quoteNode = (id: string, name: string, next: string): RetellNode => ({
  id,
  name,
  type: 'function',
  tool_id: TOOL_IDS.quoteOrder,
  tool_type: 'local',
  wait_for_result: true,
  speak_during_execution: false,
  // Nach dem Ausführungsstatus, nicht erst über die Sonst-Kante: Vor ihr wägt Retell die Bedingungen globaler Knoten
  // ab, und „Mensch“ beendete das Gespräch, obwohl der Server geantwortet hat.
  edges: [
    byValues(`e_${id}_success`, [[QUOTE.status, 'success']], next),
    byValues(`e_${id}_failure`, [[QUOTE.status, 'failure']], next),
  ],
  else_edge: otherwise(`e_${id}`, next),
});

// Wohin die Antwort des Servers führt. Erst die Fehler und die Übergabe, dann die Zusammenfassung; Retell prüft die
// Kanten der Reihe nach.
const quoteCheckNode = (
  id: string,
  name: string,
  prefix: string,
  onInvalidArguments: string,
): RetellNode => ({
  id,
  name,
  type: 'branch',
  edges: [
    byValues(`e_${prefix}_status`, [[QUOTE.status, 'failure']], NODE.endNotCompleted),
    byValues(
      `e_${prefix}_retry`,
      [
        [QUOTE.ok, 'false'],
        [QUOTE.error, 'invalid_arguments'],
      ],
      onInvalidArguments,
    ),
    byValues(`e_${prefix}_error`, [[QUOTE.ok, 'false']], NODE.endNotCompleted),
    byValues(
      `e_${prefix}_human`,
      [
        [QUOTE.ok, 'true'],
        [QUOTE.next, 'hand_to_human'],
      ],
      NODE.endNotCompleted,
    ),
    byValues(
      `e_${prefix}_ok`,
      [
        [QUOTE.ok, 'true'],
        [QUOTE.next, 'proceed'],
      ],
      NODE.summary,
    ),
    byValues(
      `e_${prefix}_combo`,
      [
        [QUOTE.ok, 'true'],
        [QUOTE.next, COMBO_HINT_STEP],
      ],
      NODE.comboHint,
    ),
    ...ASK_STEPS.map((step) =>
      byValues(
        `e_${prefix}_${step}`,
        [
          [QUOTE.ok, 'true'],
          [QUOTE.next, step],
        ],
        NODE.quoteAsk,
      ),
    ),
    // Der Satz des Servers nur bei einem bekannten nächsten Schritt, der keine Übergabe ist.
    ...HINT_STEPS.map((step) =>
      byValues(
        `e_${prefix}_${step}`,
        [
          [QUOTE.ok, 'true'],
          [QUOTE.next, step],
        ],
        NODE.hintBack,
      ),
    ),
  ],
  // Jede andere Antwort, auch eine, deren `ok` anders abgelegt ist als erwartet, endet ohne Satz des Servers: Er
  // könnte ein Verbinden ankündigen.
  else_edge: otherwise(`e_${prefix}_else`, NODE.endNotCompleted),
});

// Der Kombi-Hinweis und die Antwort des Gastes darauf.
function comboNodes(): RetellNode[] {
  return [
    {
      // Höchstens einmal je Gespräch; das merkt der Server. Angelegt wird hier nichts: Nach der Antwort rechnet der
      // Server neu, und der Gast hört die Zusammenfassung.
      id: NODE.comboHint,
      name: 'Kombi-Hinweis S4',
      type: 'conversation',
      instruction: fixed(RETELL_COMBO_HINT_TEXT),
      edges: [
        byPrompt('e_combo_cancel', CONDITIONS.cancel, NODE.endCancel),
        byPrompt('e_combo_answered', CONDITIONS.comboAnswered, NODE.comboAnswer),
        byPrompt('e_combo_neither', CONDITIONS.comboChangeOnly, NODE.take),
      ],
    },
    {
      // Die API kennt an einer Kante keine Zuweisung; deshalb ein eigener Knoten, der nicht spricht. „Ja, und noch eine
      // Cola“ geht mit festgehaltenem Ja zurück in die Aufnahme.
      id: NODE.comboAnswer,
      name: 'Kombi-Antwort festhalten',
      type: 'extract_dynamic_variables',
      variables: [
        {
          type: 'enum',
          name: RETELL_COMBO_ANSWER_VARIABLE,
          description: RETELL_COMBO_ANSWER_DESCRIPTION,
          choices: [ComboAnswerSchema.enum.ja, ComboAnswerSchema.enum.nein],
        },
      ],
      edges: [byPrompt('e_combo_change', CONDITIONS.comboAnsweredAndChange, NODE.take)],
      else_edge: otherwise('e_combo_else', NODE.quote),
    },
  ];
}

// Die Namen der Karte für die Aufnahme (ADR 0068 Nachtrag 2026-12-23): Gerichte und Größen als Daten, je in einer Zeile
// mit festem Anfang, damit die Prüfliste sie aus ihren Text-Regeln ausblendet. Der Einleitungstext steht nur davor, wenn
// es Namen gibt. Passt die Liste nicht in die Grenze, entfällt sie ganz — nie halb, sonst hielte die KI fehlende Gerichte
// für nicht vorhanden; der Aufnahme-Prompt ist dann wie ohne Liste. Steht nur im Aufnahme-Knoten, denn nur dort wird sie
// gebraucht; so bläht sie nicht jede Anfrage an anderen Knoten auf.
function menuNamesSection(spec: AgentSpec): string {
  const data = menuNameLines(spec);
  if (data === '' || menuNamesLeftOut(spec)) return '';
  return `\n\n${MENU_NAMES_INTRO}\n${data}`;
}

type PromptNames = Pick<AgentSpec, 'prompt_dish_names' | 'prompt_size_names'>;

function menuNameLines(names: PromptNames): string {
  const lines: string[] = [];
  if (names.prompt_dish_names.length > 0) {
    lines.push(`${RETELL_MENU_DISH_PREFIX}${names.prompt_dish_names.join(', ')}`);
  }
  if (names.prompt_size_names.length > 0) {
    lines.push(`${RETELL_MENU_SIZE_PREFIX}${names.prompt_size_names.join(', ')}`);
  }
  return lines.join('\n');
}

// Wie viele Zeichen die Namen der Karte in den Anweisungen brauchen.
export const menuNamesPromptChars = (names: PromptNames): number => menuNameLines(names).length;

// Die Karte ist zu groß, die Namen fehlen in den Anweisungen ganz. Eine leere Karte lässt nichts weg. Der Betrieb meldet
// es (`voice:measure-menu`, `voice:sync-agent`, Takt), sonst fiele es niemandem auf.
export const menuNamesLeftOut = (names: PromptNames): boolean =>
  menuNamesPromptChars(names) > RETELL_MENU_NAMES_PROMPT_MAX_CHARS;

// Von der KI-Ansage bis zur Zusammenfassung, dazu die Enden ohne Bestellung.
function takingNodes(spec: AgentSpec): RetellNode[] {
  return [
    {
      id: NODE.start,
      name: 'KI-Ansage S1',
      type: 'conversation',
      instruction: fixed(RETELL_GREETING),
      interruption_sensitivity: 0,
      always_edge: always('e_start', NODE.take),
    },
    {
      id: NODE.take,
      name: 'Bestellung aufnehmen',
      type: 'subagent',
      instruction: prompted(`${TAKE_PROMPT}${menuNamesSection(spec)}`),
      tool_ids: [TOOL_IDS.checkMenuItem],
      responsiveness: LISTENING_RESPONSIVENESS,
      edges: [
        ...toEnd('take'),
        byPrompt('e_take_cancel', CONDITIONS.cancel, NODE.endCancel),
        byPrompt('e_take_done', CONDITIONS.takeDone, NODE.quote),
        byPrompt('e_take_deliver', CONDITIONS.takeDeliver, NODE.delivery),
      ],
    },
    {
      id: NODE.delivery,
      name: 'Lieferung',
      type: 'subagent',
      instruction: prompted(DELIVERY_PROMPT),
      tool_ids: [TOOL_IDS.validateAddress],
      responsiveness: LISTENING_RESPONSIVENESS,
      edges: [
        ...toEnd('delivery'),
        byPrompt('e_delivery_done', CONDITIONS.deliveryDone, NODE.quote),
        byPrompt('e_delivery_switch', CONDITIONS.deliverySwitch, NODE.take),
        byPrompt('e_delivery_cancel', CONDITIONS.cancel, NODE.endCancel),
      ],
    },
    // Ungültige Argumente: Die KI berichtigt ihren Aufruf einmal still, mit der Antwort des Servers vor Augen. Beim
    // zweiten Mal bittet sie den Gast, die Bestellung zu wiederholen; ohne sein Wort geht es nicht weiter.
    quoteNode(NODE.quote, 'Angebot anlegen', NODE.quoteCheck),
    quoteCheckNode(NODE.quoteCheck, 'Angebot geprüft', 'qc', NODE.quoteRetry),
    quoteNode(NODE.quoteRetry, 'Angebot berichtigen', NODE.quoteRetryCheck),
    quoteCheckNode(NODE.quoteRetryCheck, 'Berichtigung geprüft', 'qr', NODE.quoteAgain),
    {
      id: NODE.quoteAgain,
      name: 'Bestellung noch einmal',
      type: 'conversation',
      instruction: fixed(QUOTE_AGAIN),
      edges: [byPrompt('e_quote_again_cancel', CONDITIONS.cancel, NODE.endCancel)],
      else_edge: otherwise('e_quote_again_else', NODE.take),
    },
    {
      // Die Rückfrage nach Name oder Straße ist der Satz des Servers. Auf die Antwort des Gastes legt die KI das Angebot
      // neu an; die Argumente erzeugt sie dort aus dem ganzen Gespräch. Keine Kante „immer“: Sie überginge auch einen
      // Gast, der doch nichts bestellen will oder einen Menschen verlangt (globaler Knoten).
      id: NODE.quoteAsk,
      name: 'Angabe für das Angebot S5',
      type: 'conversation',
      instruction: fixed(SERVER_HINT),
      responsiveness: LISTENING_RESPONSIVENESS,
      edges: [byPrompt('e_quote_ask_cancel', CONDITIONS.cancel, NODE.endCancel)],
      else_edge: otherwise('e_quote_ask_else', NODE.quote),
    },
    {
      id: NODE.hintBack,
      name: 'Server-Hinweis (zurück) S5',
      type: 'conversation',
      instruction: fixed(SERVER_HINT),
      always_edge: always('e_hint_back', NODE.take),
    },
    ...comboNodes(),
    {
      // Nicht unterbrechbar: Ein „ja, ja“ mitten im Vorlesen legte sonst an, bevor der Gast die Summe gehört hat.
      id: NODE.summary,
      name: 'Zusammenfassung S2',
      type: 'conversation',
      instruction: fixed(RETELL_ORDER_SUMMARY_TEXT),
      interruption_sensitivity: 0,
      edges: yesChangeNo('summary'),
    },
    endNode(NODE.endCancel, 'Ende ohne Bestellung S10', END_WITHOUT_ORDER),
    {
      // Zugleich der globale Ausweg (Studio-Knoten `ticket`): Will der Gast einen Menschen oder beschwert er sich,
      // endet das Gespräch von überall hier. Auch die Übergabe nach `create_order` endet hier; angelegt ist dann nichts.
      ...endNode(NODE.endNotCompleted, 'Ende, nicht abgeschlossen', END_NOT_COMPLETED),
      global_node_setting: {
        condition: HUMAN_CONDITION,
        positive_finetune_examples: HUMAN_EXAMPLES.map(transcript),
        negative_finetune_examples: NOT_HUMAN_EXAMPLES.map(transcript),
      },
    },
  ];
}

// Hinter dem Ja: das Anlegen, die neue Zusammenfassung nach einer Preisänderung und die Sätze danach.
function orderingNodes(): RetellNode[] {
  return [
    {
      // Nur über das Ja auf eine der beiden Zusammenfassungen. Nicht unterbrechbar und beim Warten nur der feste Satz;
      // danach spricht das Modell nichts selbst, nur das Ende, auf das die Kante führt.
      id: NODE.order,
      name: 'Bestellung anlegen',
      type: 'function',
      tool_id: TOOL_IDS.createOrder,
      tool_type: 'local',
      wait_for_result: true,
      speak_during_execution: true,
      interruption_sensitivity: 0,
      instruction: fixed(RETELL_ORDER_WAIT_TEXT),
      edges: [...ORDER_EDGES],
      else_edge: otherwise('e_order_else', NODE.endUnclear),
    },
    {
      // Der Preis hat sich geändert, der Server hat ein neues Angebot abgelegt: der Satz des Servers, die neue
      // Zusammenfassung und wieder die Frage nach dem Ja.
      id: NODE.requote,
      name: 'Neue Zusammenfassung S3',
      type: 'conversation',
      instruction: fixed(RETELL_ORDER_REQUOTE_TEXT),
      interruption_sensitivity: 0,
      edges: yesChangeNo('requote'),
    },
    endNode(NODE.endOrdered, 'Abschluss S9', RETELL_END_ORDERED),
    endNode(NODE.endAlreadyOrdered, 'Ende, schon aufgenommen', RETELL_END_ALREADY_ORDERED),
    endNode(NODE.endUnclear, 'Ende, Ausgang unklar', RETELL_END_ORDER_UNCLEAR),
  ];
}

// Platz jedes Knotens in der Ansicht des Dashboards, als Spalte und Zeile: der gerade Weg einer Bestellung in Zeile 0 von
// links nach rechts, Rückfragen darüber, Umwege darunter, die Enden rechts. Ohne Angabe legt Retell alle Knoten
// übereinander. Auf das Gespräch wirkt das nicht.
const PLACES: Readonly<Record<(typeof NODE)[keyof typeof NODE], readonly [number, number]>> = {
  start: [0, 0],
  take: [1, 0],
  delivery: [2, 1],
  quote: [3, 0],
  quote_check: [4, 0],
  quote_retry: [4, 1],
  quote_retry_check: [5, 1],
  quote_again: [5, 2],
  quote_ask: [5, -1],
  hint_back: [4, -1],
  combo_hint: [6, 1],
  combo_answer: [7, 1],
  summary: [5, 0],
  order: [6, 0],
  requote: [7, -1],
  end_ordered: [8, 0],
  end_already_ordered: [8, -1],
  end_unclear: [8, 1],
  end_cancel: [9, 0],
  end_not_completed: [9, 1],
};
const COLUMN_WIDTH = 640;
// Hoch genug für den längsten Knoten, die Verzweigung nach dem Angebot.
const ROW_HEIGHT = 1400;
const BEGIN_TAG: RetellDisplayPosition = { x: -320, y: 0 };

const placed = (node: RetellNode): RetellNode => {
  const place = Object.entries(PLACES).find(([id]) => id === node.id)?.[1];
  if (place === undefined) throw new Error(`buildRetellSetup: node ${node.id} has no place`);
  const [column, row] = place;
  return { ...node, display_position: { x: column * COLUMN_WIDTH, y: row * ROW_HEIGHT } };
};

const nodes = (spec: AgentSpec): RetellNode[] =>
  [...takingNodes(spec), ...orderingNodes()].map(withRecognition).map(placed);

// Ein Platzhalter in einem Standardwert wird nicht ersetzt; der Name steht deshalb schon im Text.
const withRestaurantName = (textValue: string, restaurantName: string): string =>
  textValue.replace('{{restaurant_name}}', () => restaurantName);

function flowOf(spec: AgentSpec): RetellFlow {
  return {
    start_speaker: 'agent',
    start_node_id: NODE.start,
    begin_tag_display_position: BEGIN_TAG,
    flex_mode: false,
    global_prompt: GLOBAL_PROMPT,
    model_config: { type: 'cascading', primary: { model: RETELL_MODEL }, temperature: 0 },
    tools: toolsOf(spec),
    default_dynamic_variables: {
      restaurant_name: spec.restaurant_name,
      // S27 aus, bis der Anwalt entschieden hat (texte.md S27).
      privacy_notice: '',
      privacy_answer: withRestaurantName(RETELL_PRIVACY_TEXT, spec.restaurant_name),
      ...Object.fromEntries(RESPONSE_VARIABLE_NAMES.map((name) => [name, ''])),
      [RETELL_COMBO_ANSWER_VARIABLE]: '',
    },
    nodes: nodes(spec),
  };
}

function agentOf(spec: AgentSpec): RetellAgentSettings {
  const limits = RETELL_SETUP_LIMITS;
  return {
    agent_name: RETELL_AGENT_NAME,
    voice_id: VOICE_ID,
    language: limits.language,
    timezone: TIMEZONE,
    data_storage_setting: limits.dataStorageSetting,
    data_storage_retention_days: limits.dataStorageRetentionDays,
    contact_memory_config: { enable_read: false, enable_update: false },
    enable_dnc_detection: false,
    webhook_url: `${spec.server_base_url}${RETELL_EVENTS_PATH}`,
    webhook_events: [...limits.webhookEvents],
    max_call_duration_ms: limits.maxCallDurationMs,
    reminder_trigger_ms: limits.reminderTriggerMs,
    reminder_max_count: limits.reminderMaxCount,
    end_call_after_silence_ms: limits.endCallAfterSilenceMs,
    enable_dynamic_responsiveness: limits.dynamicResponsiveness,
    boosted_keywords: hearingWordsOf(spec),
    guardrail_config: {
      input_topics: [...limits.guardrailInputTopics],
      output_topics: [...limits.guardrailOutputTopics],
    },
  };
}

export function buildRetellSetup(spec: AgentSpec): RetellSetup {
  if (spec.template_version !== TEMPLATE_VERSION) {
    throw new Error('buildRetellSetup: spec was made for another template version');
  }
  return { flow: flowOf(spec), agent: agentOf(spec) };
}
