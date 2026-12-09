import {
  RETELL_AGENT_NAME,
  RETELL_EVENTS_PATH,
  RETELL_FUNCTIONS_PATH,
  RETELL_GREETING,
  RETELL_MAX_BOOSTED_KEYWORDS,
  RETELL_PRIVACY_TEXT,
  RETELL_SETUP_LIMITS,
  type AgentSpec,
  type NextStep,
  type RetellAgentSettings,
  type RetellCustomTool,
  type RetellEdge,
  type RetellFlow,
  type RetellNode,
  type RetellSetup,
} from '@fluvo/schemas';
import {
  CONDITIONS,
  DELIVERY_PROMPT,
  END_NOT_COMPLETED,
  END_WITHOUT_ORDER,
  GLOBAL_PROMPT,
  HUMAN_CONDITION,
  HUMAN_EXAMPLES,
  NOT_HUMAN_EXAMPLES,
  QUOTE_WAIT,
  SERVER_HINT,
  SUMMARY,
  TAKE_PROMPT,
  TOOL_TEXT,
} from './texts.js';
import { RETELL_MODEL, TEMPLATE_VERSION } from './version.js';

// Die Retell-Einrichtung eines Restaurants aus der Vorlage (ADR 0068 Punkt 1): Gesprächsablauf nach Variante A des
// Studios (Prüfliste) und Agent-Einstellungen nach den Leitplanken. Rein und ohne Netz; dieselbe Spezifikation ergibt
// dieselbe Einrichtung. Eine Spezifikation einer anderen Vorlagen-Version ist ein Fehler des Aufrufers. Die festen Werte
// (Grenzen, KI-Ansage, Pfade) kommen aus `packages/schemas`, gegen die auch die Prüfliste prüft.
//
// Umfang dieser Version: Aufnahme mit den Prüf-Funktionen des Servers bis zur Zusammenfassung mit Summe. Anlegen der
// Bestellung, Rückruf-Zettel und Durchstellen an die zweite Nummer gibt es noch nicht. Nach dem Ja des Gastes, auf jedem
// Weg zum Menschen und über den globalen Ausweg endet das Gespräch deshalb in einem Endknoten mit einem festen Satz,
// der nichts verspricht, was nicht geschieht: Er sagt nie, dass eine Bestellung angelegt ist, und kündigt kein
// Verbinden an. Will der Server übergeben, wird sein Satz nicht gesprochen, denn er kündigt ein Verbinden an.
//
// Die gemerkte Adresse (`get_customer_by_phone`) fehlt, solange nichts angelegt wird: Ohne Bestellung soll keine
// gemerkte Adresse vorgelesen werden.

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
const QUOTE_RESPONSE_VARIABLES = {
  quote_ok: 'ok',
  quote_next: 'result.next_step',
  quote_error: 'error',
  quote_say: 'say',
};
const RESPONSE_VARIABLE_NAMES = [
  ...Object.keys(CHECK_RESPONSE_VARIABLES),
  'check_status',
  ...Object.keys(QUOTE_RESPONSE_VARIABLES),
  'quote_status',
];

// Nächste Schritte des Angebots, nach denen die KI den Satz des Servers spricht und in die Aufnahme zurückgeht: alle,
// die diese Vorlagen-Version kennt, außer der Zusammenfassung (`proceed`) und der Übergabe (`hand_to_human`). Fest
// aufgezählt statt aus dem Schema gelesen: Ein neuer Schritt des Servers ändert die Vorlage erst mit einer neuen
// Version (ADR 0068), sonst schriebe der Abgleich-Takt die Einrichtung bei Retell still um. Einen Schritt, den sie
// nicht kennt, beendet die Vorlage ohne Satz des Servers.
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
} as const;

const text = (description: string) => ({ type: 'string', description });
const ids = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const ORDER_TYPE = {
  type: 'string',
  enum: ['pickup', 'delivery'],
  description: TOOL_TEXT.orderType,
};

interface ToolDraft {
  readonly toolId: string;
  readonly name: string;
  readonly description: string;
  readonly properties: Record<string, unknown>;
  readonly required: readonly string[];
  readonly variables: Record<string, string>;
  readonly statusVariable: string;
  // Spricht die KI nach dem Ergebnis selbst? Beim Angebot nicht: Die Summe kommt nur über den festen Text der
  // Zusammenfassung, nie in eigenen Worten (Regel 5).
  readonly speakAfter: boolean;
}

function tool(spec: AgentSpec, draft: ToolDraft): RetellCustomTool {
  return {
    tool_id: draft.toolId,
    type: 'custom',
    name: draft.name,
    url: `${spec.server_base_url}${RETELL_FUNCTIONS_PATH}`,
    method: 'POST',
    description: draft.description,
    parameters: { type: 'object', properties: draft.properties, required: [...draft.required] },
    response_variables: draft.variables,
    execution_status_variable: draft.statusVariable,
    speak_during_execution: false,
    speak_after_execution: draft.speakAfter,
    timeout_ms: RETELL_SETUP_LIMITS.functionTimeoutMs,
    max_retry: RETELL_SETUP_LIMITS.functionMaxRetry,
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
        order_type: ORDER_TYPE,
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
    tool(spec, {
      toolId: TOOL_IDS.quoteOrder,
      name: 'quote_order',
      description: TOOL_TEXT.quoteOrder,
      properties: {
        order_type: ORDER_TYPE,
        items: {
          type: 'array',
          description: TOOL_TEXT.items,
          items: {
            type: 'object',
            properties: {
              item_id: text(TOOL_TEXT.itemId),
              variant_id: text(TOOL_TEXT.variantId),
              quantity: { type: 'integer', description: TOOL_TEXT.quantity },
              choice_ids: ids(TOOL_TEXT.choiceIds),
            },
            required: ['item_id', 'variant_id', 'quantity'],
          },
        },
        delivery_address: {
          type: 'object',
          description: TOOL_TEXT.deliveryAddress,
          properties: {
            postal_code: text(TOOL_TEXT.postalCode),
            city_district: text(TOOL_TEXT.cityDistrict),
          },
          required: ['postal_code'],
        },
      },
      required: ['order_type', 'items'],
      variables: QUOTE_RESPONSE_VARIABLES,
      statusVariable: 'quote_status',
      speakAfter: false,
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
  hintBack: 'hint_back',
  summary: 'summary',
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

const fixed = (textValue: string) => ({ type: 'static_text' as const, text: textValue });
const prompted = (textValue: string) => ({ type: 'prompt' as const, text: textValue });
const transcript = (content: string) => ({ transcript: [{ role: 'user', content }] });

function nodes(): RetellNode[] {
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
      instruction: prompted(TAKE_PROMPT),
      tool_ids: [TOOL_IDS.checkMenuItem],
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
      edges: [
        ...toEnd('delivery'),
        byPrompt('e_delivery_done', CONDITIONS.deliveryDone, NODE.quote),
        byPrompt('e_delivery_switch', CONDITIONS.deliverySwitch, NODE.take),
        byPrompt('e_delivery_cancel', CONDITIONS.cancel, NODE.endCancel),
      ],
    },
    {
      id: NODE.quote,
      name: 'Angebot rechnen',
      type: 'function',
      tool_id: TOOL_IDS.quoteOrder,
      tool_type: 'local',
      wait_for_result: true,
      speak_during_execution: true,
      instruction: fixed(QUOTE_WAIT),
      else_edge: otherwise('e_quote', NODE.quoteCheck),
    },
    {
      // Erst die Fehler und die Übergabe, dann die Zusammenfassung; Retell prüft die Kanten der Reihe nach.
      id: NODE.quoteCheck,
      name: 'Angebot geprüft',
      type: 'branch',
      edges: [
        byValues('e_qc_status', [['quote_status', 'failure']], NODE.endNotCompleted),
        byValues(
          'e_qc_retry',
          [
            ['quote_ok', 'false'],
            ['quote_error', 'invalid_arguments'],
          ],
          NODE.take,
        ),
        byValues('e_qc_error', [['quote_ok', 'false']], NODE.endNotCompleted),
        byValues(
          'e_qc_human',
          [
            ['quote_ok', 'true'],
            ['quote_next', 'hand_to_human'],
          ],
          NODE.endNotCompleted,
        ),
        byValues(
          'e_qc_ok',
          [
            ['quote_ok', 'true'],
            ['quote_next', 'proceed'],
          ],
          NODE.summary,
        ),
        // Der Satz des Servers nur bei einem bekannten nächsten Schritt, der keine Übergabe ist.
        ...HINT_STEPS.map((step) =>
          byValues(
            `e_qc_${step}`,
            [
              ['quote_ok', 'true'],
              ['quote_next', step],
            ],
            NODE.hintBack,
          ),
        ),
      ],
      // Jede andere Antwort, auch eine, deren `ok` anders abgelegt ist als erwartet, endet ohne Satz des Servers: Er
      // könnte ein Verbinden ankündigen.
      else_edge: otherwise('e_qc_else', NODE.endNotCompleted),
    },
    {
      id: NODE.hintBack,
      name: 'Server-Hinweis (zurück) S5',
      type: 'conversation',
      instruction: fixed(SERVER_HINT),
      always_edge: always('e_hint_back', NODE.take),
    },
    {
      id: NODE.summary,
      name: 'Zusammenfassung S2',
      type: 'conversation',
      instruction: fixed(SUMMARY),
      edges: [
        byPrompt('e_summary_yes', CONDITIONS.yes, NODE.endNotCompleted),
        byPrompt('e_summary_change', CONDITIONS.change, NODE.take),
        byPrompt('e_summary_no', CONDITIONS.no, NODE.endCancel),
      ],
    },
    {
      id: NODE.endCancel,
      name: 'Ende ohne Bestellung S10',
      type: 'end',
      speak_during_execution: true,
      instruction: fixed(END_WITHOUT_ORDER),
    },
    {
      // Zugleich der globale Ausweg (Studio-Knoten `ticket`): Will der Gast einen Menschen oder beschwert er sich,
      // endet das Gespräch von überall hier.
      id: NODE.endNotCompleted,
      name: 'Ende, nicht abgeschlossen',
      type: 'end',
      speak_during_execution: true,
      instruction: fixed(END_NOT_COMPLETED),
      global_node_setting: {
        condition: HUMAN_CONDITION,
        positive_finetune_examples: HUMAN_EXAMPLES.map(transcript),
        negative_finetune_examples: NOT_HUMAN_EXAMPLES.map(transcript),
      },
    },
  ];
}

// Ein Platzhalter in einem Standardwert wird nicht ersetzt; der Name steht deshalb schon im Text.
const withRestaurantName = (textValue: string, restaurantName: string): string =>
  textValue.replace('{{restaurant_name}}', () => restaurantName);

// Hörhilfe (R14, ADR 0068 Punkt 3): höchstens so viele Namen, wie Retell je Liste nimmt. Bei mehr Namen gilt bis zur
// Entscheidung von Q5 eine feste Regel: die ersten in der Reihenfolge der Spezifikation (nach `menuNameKey`). Dieselbe
// Karte ergibt so immer dieselben Wörter.
function boostedKeywords(spec: AgentSpec): string[] {
  return spec.menu_names.slice(0, RETELL_MAX_BOOSTED_KEYWORDS);
}

function flowOf(spec: AgentSpec): RetellFlow {
  return {
    start_speaker: 'agent',
    start_node_id: NODE.start,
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
    },
    nodes: nodes(),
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
    boosted_keywords: boostedKeywords(spec),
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
