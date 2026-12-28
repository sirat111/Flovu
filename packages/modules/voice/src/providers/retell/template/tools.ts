import {
  RETELL_COMBO_ANSWER_VARIABLE,
  RETELL_FUNCTIONS_PATH,
  RETELL_HANDOVER,
  RETELL_HANDOVER_RESPONSE_VARIABLES,
  RETELL_HANDOVER_VARIABLES,
  RETELL_ORDER_RESPONSE_VARIABLES,
  RETELL_ORDER_VARIABLES,
  RETELL_QUOTE_OUTCOME_FIELDS,
  RETELL_QUOTE_PART_FIELDS,
  RETELL_QUOTE_VARIABLE_FIELDS,
  RETELL_QUOTE_VARIABLES,
  RETELL_SETUP_LIMITS,
  type AgentSpec,
  type RetellCustomTool,
} from '@fluvo/schemas';
import { TOOL_TEXT } from './texts.js';

// Die Werkzeuge der Vorlage: welche Funktionen des Servers die KI aufrufen darf, mit welchen Angaben, und was Retell aus
// den Antworten ablegt.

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
const TICKET = RETELL_HANDOVER_VARIABLES;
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
  ...RETELL_QUOTE_PART_FIELDS,
};
export const RESPONSE_VARIABLE_NAMES = [
  ...new Set([
    ...Object.keys(CHECK_RESPONSE_VARIABLES),
    'check_status',
    ...Object.keys(QUOTE_RESPONSE_VARIABLES),
    QUOTE.status,
    ...Object.keys(RETELL_ORDER_RESPONSE_VARIABLES),
    ORDER.status,
    ...Object.keys(RETELL_HANDOVER_RESPONSE_VARIABLES),
    TICKET.status,
  ]),
];

// Die Variable mit der Nummer des Angebots; `create_order` bekommt sie fest eingesetzt, nie vom Sprachmodell.
export const QUOTE_ID_VARIABLE: keyof typeof RETELL_QUOTE_VARIABLE_FIELDS = 'quote_id';

export const TOOL_IDS = {
  checkMenuItem: 't_check_menu_item',
  validateAddress: 't_validate_address',
  quoteOrder: 't_quote_order',
  createOrder: 't_create_order',
  escalateToHuman: 't_escalate_to_human',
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

// Die Positionen einer Bestellung: nur Kennungen aus der Prüfung und die Menge, nie ein Betrag oder eine Notiz.
const orderItems = (description: string) => ({
  type: 'array',
  description,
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
});
const addressFields = () => ({
  street: text(TOOL_TEXT.street),
  house_number: text(TOOL_TEXT.houseNumber),
  postal_code: text(TOOL_TEXT.postalCode),
  city_district: text(TOOL_TEXT.cityDistrict),
  floor: text(TOOL_TEXT.floor),
});

// Die Argumente folgen den Schemas der Prüf-Funktionen (`order-checks.ts`); der Server prüft sie dort noch einmal.
export function toolsOf(spec: AgentSpec): RetellCustomTool[] {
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
    // Name, Notiz und bei Lieferung die volle Adresse gehören zum Angebot (ADR 0070), dazu eine genannte Rufnummer;
    // welche gilt, entscheidet der Server. Nie ein Betrag oder eine Kennung des Servers.
    tool(spec, {
      toolId: TOOL_IDS.quoteOrder,
      name: 'quote_order',
      description: TOOL_TEXT.quoteOrder,
      properties: {
        order_type: orderType(TOOL_TEXT.quoteOrderType),
        items: orderItems(TOOL_TEXT.items),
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
        contact_phone: text(TOOL_TEXT.contactPhone),
        note: text(TOOL_TEXT.note),
        delivery_address: {
          type: 'object',
          description: TOOL_TEXT.deliveryAddress,
          properties: addressFields(),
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
    // Der Rückruf-Zettel: Grund aus fester Liste, eine genannte Rufnummer und das bisher Aufgenommene. Keine Notiz, denn
    // ein freies Feld könnte Gesundheitsangaben auf den Zettel bringen; kein Angebot und keine Bestellung, die findet der
    // Server über das Gespräch. Pflicht ist nur der Grund: Ein Zettel mit Lücken ist besser als keiner.
    tool(spec, {
      toolId: TOOL_IDS.escalateToHuman,
      name: 'escalate_to_human',
      description: TOOL_TEXT.escalateToHuman,
      properties: {
        reason: {
          type: 'string',
          enum: [...RETELL_HANDOVER.reasons],
          description: TOOL_TEXT.reason,
        },
        callback_phone: text(TOOL_TEXT.contactPhone),
        draft: {
          type: 'object',
          description: TOOL_TEXT.draft,
          properties: {
            order_type: orderType(TOOL_TEXT.quoteOrderType),
            items: orderItems(TOOL_TEXT.draftItems),
            contact_name: text(TOOL_TEXT.contactName),
            delivery_address: {
              type: 'object',
              description: TOOL_TEXT.draftAddress,
              properties: addressFields(),
            },
          },
        },
      },
      required: ['reason'],
      variables: { ...RETELL_HANDOVER_RESPONSE_VARIABLES },
      statusVariable: TICKET.status,
      speakAfter: false,
      limits: {
        timeoutMs: RETELL_SETUP_LIMITS.handoverTimeoutMs,
        maxRetry: RETELL_SETUP_LIMITS.handoverMaxRetry,
      },
    }),
  ];
}
