import { expectsContactName } from '@fluvo/core';
import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  type CheckCallContext,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  CreateOrderCheckSchema,
  ORDER_NOT_CREATED_OUTCOMES,
  ORDER_REJECTION_REASONS,
  QuoteRejectionErrorSchema,
  RETELL_HANDOVER_TEXTS,
  RETELL_ORDER_REJECTED_TEXT,
  RequestedTimeCheckSchema,
  RETELL_HANDOVER,
  SavedOrderQuoteCheckSchema,
  type CreateOrderCheck,
  type RetellCustomTool,
  type RetellEdge,
  type RetellFlow,
  type RetellNode,
  type SavedOrderQuoteCheck,
  type SavedQuoteDraft,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { draftOfCall } from './helpers/quote-draft.js';
import { NODE, TICKET_NODES } from './helpers/retell-create-order.js';
import { edgesOf, generated } from './helpers/retell-setup.js';

// Prüfstand der Kanten: Wohin führt jede mögliche Antwort des Servers nach `quote_order`, `create_order` und
// `escalate_to_human`, und was hört der Gast dort? Die Antworten baut der echte Handler (`handleFunctionCall`) mit einem Testdoppel des Kerns; so
// stehen in ihnen dieselben Felder und Sätze wie im Betrieb. Retell legt daraus die Variablen nach `response_variables`
// ab und setzt den Ausführungsstatus. Die Kanten wertet der Prüfstand so aus, wie die Retell-Doku es beschreibt
// (`transition-condition`): Gleichungen der Reihe nach, die erste wahre gewinnt, `==` ohne Groß- und Kleinschreibung,
// sonst die Sonst-Kante; ein Verzweigungsknoten sofort beim Betreten.
//
// Annahmen, die erst ein Web-Call bei Retell belegt: Fehlt ein Feld in der Antwort, bleibt der alte Wert der Variable
// stehen; bei `failure` (Zeitüberschreitung, 503 nach der Wiederholung) legt Retell keine Antwortfelder ab; Wahrheitswerte
// legt Retell als „true“/„false“ ab. Die Bedingungen globaler Knoten wägt bei Retell das Sprachmodell zusammen mit den
// Bedingungen in Worten ab, wenn keine Gleichung trifft; das bildet der Prüfstand nicht ab. Er ersetzt den Web-Call
// nicht. Erfundene, erkennbar unechte Werte.

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const QUOTE_ID = '33333333-3333-4333-8333-333333333333';
const NEW_QUOTE_ID = '44444444-4444-4444-8444-444444444444';
const NAME = 'Probe (erfunden)';
// Die Summe nach einer Preisänderung, anders als die des ersten Angebots.
const NEW_TOTAL = 2600;
const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const euro = (cents: number): string => EURO.format(cents / 100);
const CALL_ID = 'call_test_edges';
const CTX: CheckCallContext = {
  callId: CALL_ID,
  now: new Date('2026-12-01T10:00:00.000Z'),
  callerPhone: '+49 30 23125 431',
};

const POSITION = { item_id: ITEM, variant_id: VARIANT, quantity: 2 } as const;
const PICKUP = { order_type: 'pickup', items: [POSITION], contact_name: NAME } as const;
const ADDRESS = { street: 'Erfundene Gasse', house_number: '7', postal_code: '99901' } as const;
const DELIVERY = { ...PICKUP, order_type: 'delivery', delivery_address: ADDRESS } as const;
const PICKUP_WITHOUT_NAME = { order_type: 'pickup', items: [POSITION] } as const;

const LINE = {
  item_index: 0,
  item_name: 'Pizza Probe (erfunden)',
  variant_name: 'groß',
  quantity: 2,
  line_total_cents: 2400,
  choice_names: [],
  option_names: [],
  removed_names: [],
} as const;

type SavedQuoteOk = Extract<SavedOrderQuoteCheck, { readonly outcome: 'ok' }>;

const SAVED_PICKUP: SavedQuoteOk = {
  outcome: 'ok',
  next_step: 'proceed',
  order_type: 'pickup',
  quote_id: QUOTE_ID,
  lines: [LINE],
  subtotal_cents: 2400,
  delivery_fee_cents: null,
  total_cents: 2400,
  promised_minutes: 20,
};
const SAVED_DELIVERY: SavedQuoteOk = {
  ...SAVED_PICKUP,
  order_type: 'delivery',
  delivery_fee_cents: 250,
  total_cents: 2650,
  promised_minutes: null,
};
const DRAFT: SavedQuoteDraft = { order_type: 'pickup', items: [POSITION], contact_name: NAME };

const OFFER = '88888888-8888-4888-8888-888888888888';
const COMBO_NAME = 'Duo (erfunden)';

const GROUP = {
  group_id: '55555555-5555-4555-8555-555555555555',
  name: 'Sorte',
  choices: [
    { choice_id: '66666666-6666-4666-8666-666666666666', name: 'Penne' },
    { choice_id: '77777777-7777-4777-8777-777777777777', name: 'Spaghetti' },
  ],
} as const;

// Das neue Angebot nach einer Preisänderung: neue Nummer und die Summe aus dem Ergebnis von `create_order`.
function requotedOf(
  created: Extract<CreateOrderCheck, { readonly outcome: 'total_changed' }>,
): SavedQuoteOk {
  return {
    ...SAVED_PICKUP,
    quote_id: created.quote_id,
    lines: [{ ...LINE, line_total_cents: created.total_cents }],
    subtotal_cents: created.total_cents,
    total_cents: created.total_cents,
  };
}

function unused(): never {
  throw new Error('not used here');
}

// Ein Testdoppel des Kerns. Was festschreibt, ruft wie der echte Port vorher das Siegel.
interface PortOptions {
  readonly checked?: Awaited<ReturnType<OrderCheckPort['checkMenuItem']>>;
  readonly saved?: Awaited<ReturnType<OrderCheckPort['saveQuote']>>;
  readonly expectsName?: boolean;
  // Unterdrückte Rufnummer.
  readonly withoutNumber?: boolean;
  readonly created?: Awaited<ReturnType<OrderCheckPort['createOrder']>> | 'throws';
  readonly ticket?: Awaited<ReturnType<OrderCheckPort['openCallbackTicket']>> | 'throws';
}

function portWith(options: PortOptions): OrderCheckPort {
  return {
    checkMenuItem: async () => options.checked ?? unused(),
    isRestaurantPhone: async () => false,
    expectsContactName: async (orderType) =>
      options.expectsName === true ? true : expectsContactName(orderType, false),
    checkDeliveryAddress: async () => unused(),
    checkOpeningState: async () => unused(),
    findKnownCustomer: async () => unused(),
    saveQuote: async (args, _ctx, seal) => {
      const saved = options.saved;
      if (saved === undefined) return unused();
      if (
        'outcome' in saved &&
        (saved.outcome === 'ok' || saved.outcome === 'combo_hint') &&
        !seal(saved, draftOfCall(args))
      ) {
        return { unavailable: 'not_sealed' };
      }
      return saved;
    },
    openCallbackTicket: async () => {
      if (options.ticket === 'throws') throw new Error('unexpected');
      return options.ticket ?? unused();
    },
    supersedeQuotes: async () => undefined,
    createOrder: async (_quoteId, _ctx, seal) => {
      const created = options.created;
      if (created === undefined) return unused();
      if (created === 'throws') throw new Error('unexpected');
      if ('unavailable' in created) return created;
      if (created.outcome === 'ordered' && !seal({ check: created })) {
        return { unavailable: 'not_sealed' };
      }
      if (
        created.outcome === 'total_changed' &&
        !seal({ check: created, saved: requotedOf(created), draft: DRAFT })
      ) {
        return { unavailable: 'not_sealed' };
      }
      return created;
    },
  };
}

// Was Retell bekommt: die Antwort mit 200, oder nach einem 503 und der Wiederholung keine (`failure`).
const FAILED = Symbol('failure');
type Delivered = unknown;

async function answerOf(name: string, args: unknown, options: PortOptions): Promise<Delivered> {
  const ctx = options.withoutNumber === true ? { ...CTX, callerPhone: null } : CTX;
  const answer = await handleFunctionCall({ name, args }, ctx, {
    checks: portWith(options),
    report: () => undefined,
    elapsedMs: () => 0,
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats: createCallRepeats().of('tenant', 'call'),
  });
  // `create_order` oder `escalate_to_human` ohne Antwort: Die Route antwortet 503, Retell wiederholt; scheitert auch die
  // Wiederholung, bleibt der Ausführungsstatus `failure`. Gelingt sie, zählt ihre Antwort, also einer der anderen Fälle.
  return 'unavailable' in answer ? FAILED : answer;
}

type Variables = Readonly<Record<string, string>>;

// Der Wert eines Felds der Antwort, `undefined`, wenn es fehlt.
function fieldOf(answer: unknown, path: string): unknown {
  let value: unknown = answer;
  for (const part of path.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = Reflect.get(value, part);
  }
  return value;
}

// So legt Retell eine Antwort ab: jedes vorhandene Feld als Text, fehlende Felder lassen den alten Wert stehen.
function afterAnswer(vars: Variables, tool: RetellCustomTool, delivered: Delivered): Variables {
  const status = tool.execution_status_variable;
  if (status === undefined) throw new Error('Testaufbau: kein Ausführungsstatus');
  if (delivered === FAILED) return { ...vars, [status]: 'failure' };
  const next: Record<string, string> = { ...vars, [status]: 'success' };
  for (const [name, path] of Object.entries(tool.response_variables ?? {})) {
    const value = fieldOf(delivered, path);
    if (value === undefined) continue;
    next[name] =
      typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value);
  }
  return next;
}

const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const valueOf = (vars: Variables, expression: string): string =>
  expression.replace(VARIABLE, (_match, name: string) => vars[name] ?? '');

// Retell vergleicht mit `==` ohne Groß- und Kleinschreibung. Andere Operatoren und Bedingungen in Worten nutzt die
// Vorlage an diesen Stellen nicht; der Prüfstand scheitert dann laut, statt zu raten.
function holds(condition: RetellEdge['transition_condition'], vars: Variables): boolean {
  if (condition.type !== 'equation')
    throw new Error('Prüfstand: Bedingung in Worten an dieser Stelle');
  const results = condition.equations.map((eq) => {
    if (eq.operator !== '==') throw new Error(`Prüfstand: Operator ${eq.operator}`);
    return valueOf(vars, eq.left).toLowerCase() === (eq.right ?? '').toLowerCase();
  });
  return condition.operator === '&&' ? results.every(Boolean) : results.some(Boolean);
}

function nodeById(flow: RetellFlow, id: string): RetellNode {
  const node = flow.nodes.find((n) => n.id === id);
  if (node === undefined) throw new Error(`Testaufbau: Knoten ${id} fehlt`);
  return node;
}

// Ein Schritt nach Werten: die erste wahre Gleichung, sonst die Sonst-Kante.
function step(node: RetellNode, vars: Variables): string {
  for (const edge of node.edges ?? []) {
    if (holds(edge.transition_condition, vars)) return edge.destination_node_id;
  }
  if (node.else_edge === undefined) throw new Error(`Prüfstand: ${node.id} ohne Sonst-Kante`);
  return node.else_edge.destination_node_id;
}

// Vom Funktionsknoten nach dem Ergebnis weiter, durch Verzweigungsknoten hindurch, bis zu dem Knoten, in dem der Gast
// etwas hört (oder die Aufnahme weitergeht).
function landing(flow: RetellFlow, functionNode: RetellNode, vars: Variables): RetellNode {
  let node = nodeById(flow, step(functionNode, vars));
  while (node.type === 'branch') node = nodeById(flow, step(node, vars));
  return node;
}

// Was der Gast dort wörtlich hört; ein Prompt-Knoten spricht frei.
const heard = (node: RetellNode, vars: Variables): string | undefined =>
  node.instruction?.type === 'static_text' ? valueOf(vars, node.instruction.text) : undefined;

const PROMISE = /verbinde|verbunden|zurückruf/i;

const setup = generated();
const { flow } = setup;
const toolNamed = (name: string): RetellCustomTool => {
  const tool = flow.tools.find((t) => t.name === name);
  if (tool === undefined) throw new Error(`Testaufbau: Werkzeug ${name} fehlt`);
  return tool;
};
const callerOf = (tool: RetellCustomTool): RetellNode => {
  const node = flow.nodes.find((n) => n.type === 'function' && n.tool_id === tool.tool_id);
  if (node === undefined) throw new Error(`Testaufbau: kein Knoten ruft ${tool.name}`);
  return node;
};

const QUOTE_TOOL = toolNamed('quote_order');
const ORDER_TOOL = toolNamed('create_order');
const DEFAULTS: Variables = flow.default_dynamic_variables;

// Wo der Gast landet: der Knoten und, wo er etwas wörtlich hört, ein Satz oder eine Regel dafür.
interface Expected {
  readonly node: string;
  readonly hears?: (answer: Delivered) => string;
}
const landsWith = (node: string, text: string): Expected => ({ node, hears: () => text });
const serverSay: Expected['hears'] = (answer) => String(fieldOf(answer, 'say'));

// ---------- nach `check_menu_item` ----------

// In der Aufnahme entscheiden die Gleichungen nur über das Ende; sonst bleibt die KI in der Aufnahme, spricht den Satz
// des Servers und stellt seine Rückfrage. Die Bedingungen in Worten (fertig, abbrechen) wägt das Sprachmodell ab.
function afterCheck(node: RetellNode, vars: Variables): string {
  for (const edge of node.edges ?? []) {
    if (edge.transition_condition.type !== 'equation') continue;
    if (holds(edge.transition_condition, vars)) return edge.destination_node_id;
  }
  return node.id;
}

const QUESTION = {
  next_step: 'ask_extra',
  item_id: ITEM,
  variant_id: VARIANT,
  item_name: 'Pizza Probe (erfunden)',
  spoken_index: 0,
  choice_ids: [],
  option_ids: [],
  removed_ingredient_ids: [],
} as const;

describe('the edges after check_menu_item', () => {
  const checkTool = toolNamed('check_menu_item');
  const take = nodeById(flow, NODE.take);

  it.each([
    {
      outcome: 'extra_unknown',
      ...QUESTION,
      candidates: [{ option_id: QUOTE_ID, name: 'Käse (erfunden)' }],
    },
    {
      outcome: 'without_unknown',
      ...QUESTION,
      candidates: [{ ingredient_id: QUOTE_ID, name: 'Zwiebeln (erfunden)' }],
    },
    {
      outcome: 'part_not_offered',
      next_step: 'offer_alternative',
      part: 'extra',
      item_id: ITEM,
      item_name: 'Pizza Probe (erfunden)',
      spoken_index: 0,
      choice_ids: [],
      option_ids: [],
      removed_ingredient_ids: [],
    },
    {
      outcome: 'part_not_offered',
      next_step: 'offer_alternative',
      part: 'without',
      item_id: ITEM,
      item_name: 'Pizza Probe (erfunden)',
      spoken_index: 0,
      choice_ids: [],
      option_ids: [],
      removed_ingredient_ids: [],
    },
    {
      outcome: 'found',
      next_step: 'proceed',
      item_id: ITEM,
      variant_id: VARIANT,
      item_name: 'Pizza Probe (erfunden)',
      variant_name: null,
      price_cents: 1050,
      option_ids: [QUOTE_ID],
      option_names: ['extra Käse (erfunden)'],
      removed_ingredient_ids: [],
      removed_names: [],
    },
    {
      outcome: 'combo_found',
      next_step: 'proceed',
      offer_id: OFFER,
      name: COMBO_NAME,
      parts: [
        { quantity: 2, included_topping_count: 0, choices: ['Pizza'], exceptions: [], more: false },
      ],
    },
    {
      outcome: 'combo_ambiguous',
      next_step: 'ask_which_item',
      names: [COMBO_NAME, 'Duo groß (erfunden)'],
    },
    { outcome: 'combo_unavailable', next_step: 'offer_alternative', name: COMBO_NAME },
  ] as const)(' stays in the order and asks the question of the server', async (checked) => {
    const answer = await answerOf('check_menu_item', { query: 'Pizza Probe' }, { checked });
    expect(fieldOf(answer, 'result.next_step')).toBe(checked.next_step);
    const vars = afterAnswer(DEFAULTS, checkTool, answer);
    expect(afterCheck(take, vars)).toBe(NODE.take);
    expect(String(fieldOf(answer, 'say'))).not.toMatch(PROMISE);
  });

  it.each([
    { outcome: 'price_missing', next_step: 'hand_to_human' },
    {
      outcome: 'part_indistinguishable',
      next_step: 'hand_to_human',
      part: 'extra',
      spoken_index: 0,
    },
    {
      outcome: 'part_indistinguishable',
      next_step: 'hand_to_human',
      part: 'without',
      spoken_index: 1,
    },
  ] as const)('%o hands over without the sentence of the server', async (checked) => {
    const answer = await answerOf(
      'check_menu_item',
      { query: 'Pizza Probe', extras: ['Trüffel'] },
      { checked },
    );
    const vars = afterAnswer(DEFAULTS, checkTool, answer);
    const node = nodeById(flow, afterCheck(take, vars));
    expect(node.id).toBe(NODE.ticket);
    expect(heard(node, vars)).toBe(RETELL_HANDOVER_TEXTS.wait);
  });
});

// ---------- nach `quote_order` ----------

interface QuoteCase {
  readonly label: string;
  readonly args: unknown;
  readonly options: PortOptions;
  readonly expected: Expected;
}

// Eine Bestellung mit so vielen verschiedenen Gerichten, dass sie nicht in eine Zusammenfassung passt.
const manyLines = (count: number): SavedQuoteOk => ({
  ...SAVED_PICKUP,
  lines: Array.from({ length: count }, (_, index) => ({
    ...LINE,
    item_index: index,
    item_name: `Pizza Probe Nummer ${index + 1} (erfunden)`,
    quantity: 1,
    line_total_cents: 1000,
  })),
  subtotal_cents: count * 1000,
  total_cents: count * 1000,
});

const quoteRejected = (saved: SavedOrderQuoteCheck, node: string): Omit<QuoteCase, 'label'> => ({
  args: PICKUP,
  options: { saved },
  expected:
    node === NODE.hintBack
      ? { node, hears: serverSay }
      : landsWith(node, RETELL_HANDOVER_TEXTS.wait),
});

const QUOTE_CASES: readonly QuoteCase[] = [
  {
    label: 'a saved quote for pickup',
    args: PICKUP,
    options: { saved: SAVED_PICKUP },
    expected: {
      node: NODE.summary,
      hears: (answer) => `${String(fieldOf(answer, 'summary'))} Soll ich das so bestellen?`,
    },
  },
  {
    label: 'a saved quote for delivery',
    args: DELIVERY,
    options: { saved: SAVED_DELIVERY },
    expected: {
      node: NODE.summary,
      hears: (answer) => `${String(fieldOf(answer, 'summary'))} Soll ich das so bestellen?`,
    },
  },
  {
    label: 'a missing name',
    args: PICKUP_WITHOUT_NAME,
    options: { expectsName: true },
    expected: { node: NODE.quoteAsk, hears: serverSay },
  },
  {
    label: 'a name that is only a full stop',
    args: { ...PICKUP, contact_name: '.' },
    options: { expectsName: true },
    expected: { node: NODE.quoteAsk, hears: serverSay },
  },
  {
    label: 'a missing street',
    args: { ...DELIVERY, delivery_address: { postal_code: ADDRESS.postal_code } },
    options: {},
    expected: { node: NODE.quoteAsk, hears: serverSay },
  },
  // Leere optionale Felder und eine Adresse bei Abholung zählen am Server wie fehlende; der Gast landet nicht wieder in
  // der Aufnahme.
  {
    label: 'empty optional fields of the address',
    args: { ...DELIVERY, delivery_address: { ...ADDRESS, city_district: '', floor: '  ' } },
    options: { saved: SAVED_DELIVERY },
    expected: {
      node: NODE.summary,
      hears: (answer) => `${String(fieldOf(answer, 'summary'))} Soll ich das so bestellen?`,
    },
  },
  {
    label: 'an empty street',
    args: { ...DELIVERY, delivery_address: { ...ADDRESS, street: '' } },
    options: {},
    expected: { node: NODE.quoteAsk, hears: serverSay },
  },
  {
    label: 'a house number of blanks',
    args: { ...DELIVERY, delivery_address: { ...ADDRESS, house_number: '  ' } },
    options: {},
    expected: { node: NODE.quoteAsk, hears: serverSay },
  },
  // `null` zählt wie ein fehlendes Feld, eine leere Postleitzahl wie eine fehlende Adresse: Rückfrage, nicht Aufnahme.
  {
    label: 'optional fields of the address that are null',
    args: { ...DELIVERY, delivery_address: { ...ADDRESS, city_district: null, floor: null } },
    options: { saved: SAVED_DELIVERY },
    expected: {
      node: NODE.summary,
      hears: (answer) => `${String(fieldOf(answer, 'summary'))} Soll ich das so bestellen?`,
    },
  },
  {
    label: 'a street that is null',
    args: { ...DELIVERY, delivery_address: { ...ADDRESS, street: null } },
    options: {},
    expected: { node: NODE.quoteAsk, hears: serverSay },
  },
  {
    label: 'a name that is null',
    args: { ...PICKUP, contact_name: null },
    options: { expectsName: true },
    expected: { node: NODE.quoteAsk, hears: serverSay },
  },
  ...[
    { label: 'an empty postal code', postalCode: '' },
    { label: 'a postal code of blanks', postalCode: '  ' },
    { label: 'a postal code that is null', postalCode: null },
  ].map(({ label, postalCode }): QuoteCase => ({
    label,
    args: { ...DELIVERY, delivery_address: { ...ADDRESS, postal_code: postalCode } },
    options: {},
    expected: { node: NODE.hintBack, hears: serverSay },
  })),
  {
    label: 'an address without a postal code',
    args: {
      ...DELIVERY,
      delivery_address: { street: ADDRESS.street, house_number: ADDRESS.house_number },
    },
    options: {},
    expected: { node: NODE.hintBack, hears: serverSay },
  },
  {
    label: 'an empty address',
    args: { ...DELIVERY, delivery_address: {} },
    options: {},
    expected: { node: NODE.hintBack, hears: serverSay },
  },
  {
    label: 'an address that is null',
    args: { ...DELIVERY, delivery_address: null },
    options: {},
    expected: { node: NODE.hintBack, hears: serverSay },
  },
  {
    label: 'a pickup that still carries the address',
    args: { ...PICKUP, delivery_address: ADDRESS },
    options: { saved: SAVED_PICKUP },
    expected: {
      node: NODE.summary,
      hears: (answer) => `${String(fieldOf(answer, 'summary'))} Soll ich das so bestellen?`,
    },
  },
  {
    label: 'a missing address',
    args: { ...PICKUP, order_type: 'delivery' },
    options: {},
    expected: { node: NODE.hintBack, hears: serverSay },
  },
  {
    label: 'closed',
    ...quoteRejected(
      {
        outcome: 'closed',
        next_step: 'inform_closed',
        reopens_at: null,
        timezone: 'Europe/Berlin',
      },
      NODE.endClosed,
    ),
    expected: {
      node: NODE.endClosed,
      hears: (answer) =>
        `${String(fieldOf(answer, 'say'))} Die Bestellung kann ich deshalb nicht mehr annehmen. Es ist nichts bestellt. Auf Wiederhören!`,
    },
  },
  ...[14, 30].map((count): QuoteCase => ({
    label: `a saved quote of ${count} dishes, which is read in parts`,
    args: PICKUP,
    options: { saved: manyLines(count) },
    expected: {
      node: count === 14 ? NODE.part3 : NODE.part5,
      hears: (answer) =>
        `${String(fieldOf(answer, `summary_parts.${String(fieldOf(answer, 'summary_parts.start'))}`))} Stimmt das so weit?`,
    },
  })),
  {
    label: 'an item not on the menu',
    ...quoteRejected(
      {
        outcome: 'item_rejected',
        next_step: 'offer_alternative',
        error: 'not_found',
        item_index: 0,
      },
      NODE.hintBack,
    ),
  },
  {
    label: 'an item not available',
    ...quoteRejected(
      {
        outcome: 'item_rejected',
        next_step: 'offer_alternative',
        error: 'item_unavailable',
        item_index: 0,
      },
      NODE.hintBack,
    ),
  },
  {
    label: 'a missing choice',
    ...quoteRejected(
      {
        outcome: 'item_rejected',
        next_step: 'ask_choice',
        error: 'choice_missing',
        item_index: 0,
        groups: [GROUP],
      },
      NODE.hintBack,
    ),
  },
  {
    label: 'conflicting choices',
    ...quoteRejected(
      {
        outcome: 'item_rejected',
        next_step: 'ask_choice',
        error: 'choice_conflict',
        item_index: 0,
        groups: [GROUP],
      },
      NODE.hintBack,
    ),
  },
  {
    label: 'an item without a price',
    ...quoteRejected(
      {
        outcome: 'item_rejected',
        next_step: 'hand_to_human',
        error: 'price_missing',
        item_index: 0,
      },
      NODE.ticket,
    ),
  },
  {
    label: 'a part not on the item',
    ...quoteRejected(
      { outcome: 'part_not_on_item', next_step: 'hand_to_human', item_index: 0 },
      NODE.ticket,
    ),
  },
  {
    label: 'outside the delivery area',
    ...quoteRejected({ outcome: 'outside_area', next_step: 'offer_alternative' }, NODE.hintBack),
  },
  {
    label: 'an ambiguous place',
    ...quoteRejected(
      {
        outcome: 'ambiguous',
        next_step: 'ask_district',
        candidates: [
          { postal_code: '99901', city_district: 'Nord (erfunden)' },
          { postal_code: '99901', city_district: 'Süd (erfunden)' },
        ],
      },
      NODE.hintBack,
    ),
  },
  {
    label: 'a zone that does not deliver',
    ...quoteRejected(
      { outcome: 'zone_unavailable', next_step: 'hand_to_human', reason: 'zone_incomplete' },
      NODE.ticket,
    ),
  },
  {
    label: 'below the minimum order',
    ...quoteRejected(
      {
        outcome: 'below_minimum_order',
        next_step: 'offer_alternative',
        subtotal_cents: 900,
        min_order_cents: 1500,
        shortfall_cents: 600,
      },
      NODE.hintBack,
    ),
  },
  ...QuoteRejectionErrorSchema.options.map((error): QuoteCase => ({
    label: `rejected with ${error}`,
    ...quoteRejected({ outcome: 'rejected', next_step: 'hand_to_human', error }, NODE.ticket),
  })),
  {
    label: 'the limit of quotes reached',
    ...quoteRejected({ outcome: 'quote_limit_reached', next_step: 'hand_to_human' }, NODE.ticket),
  },
  // Der Hinweis auf eine Kombi, wörtlich mit dem Satz des Servers. Angelegt wird hier nichts.
  {
    label: 'a combo that saves money',
    args: PICKUP,
    options: {
      saved: {
        outcome: 'combo_hint',
        next_step: 'offer_combo',
        name: COMBO_NAME,
        saving_cents: 300,
      },
    },
    expected: {
      node: NODE.comboHint,
      hears: (answer) =>
        `Übrigens: ${String(fieldOf(answer, 'say'))} Möchten Sie das Angebot nehmen?`,
    },
  },
  {
    label: 'a wished combo, spoken in the summary',
    args: { ...PICKUP, combos: [{ offer_id: OFFER }], combo_answer: '' },
    options: {
      saved: {
        ...SAVED_PICKUP,
        lines: [
          { ...LINE, quantity: 1, line_total_cents: 900 },
          { ...LINE, item_index: 1, quantity: 1, line_total_cents: 900 },
        ],
        subtotal_cents: 1800,
        total_cents: 1800,
        combos: [{ name: COMBO_NAME, item_indexes: [0, 1] }],
      },
    },
    expected: {
      node: NODE.summary,
      hears: (answer) => `${String(fieldOf(answer, 'summary'))} Soll ich das so bestellen?`,
    },
  },
  {
    label: 'a delivery without any phone number',
    args: DELIVERY,
    options: { withoutNumber: true },
    expected: { node: NODE.quoteAsk, hears: serverSay },
  },
  {
    label: 'a wished combo that is not offered now',
    ...quoteRejected(
      { outcome: 'combo_unavailable', next_step: 'offer_alternative', combo_index: 0 },
      NODE.hintBack,
    ),
  },
  {
    label: 'a wished combo without its dishes',
    ...quoteRejected({ outcome: 'combo_incomplete', next_step: 'ask_choice' }, NODE.hintBack),
  },
  {
    label: 'the business day closed',
    ...quoteRejected({ outcome: 'day_closed', next_step: 'hand_to_human' }, NODE.ticket),
  },
  {
    label: 'the intake tablet silent',
    ...quoteRejected({ outcome: 'intake_unreachable', next_step: 'hand_to_human' }, NODE.ticket),
  },
  {
    label: 'a large order',
    ...quoteRejected({ outcome: 'large_order', next_step: 'hand_to_human' }, NODE.ticket),
  },
  {
    label: 'invalid arguments',
    args: { ...PICKUP, total_cents: 2400 },
    options: {},
    expected: { node: NODE.quoteRetry },
  },
  {
    label: 'a failed check (call ended)',
    args: PICKUP,
    options: { saved: { unavailable: 'call_ended' } },
    expected: landsWith(NODE.ticket, RETELL_HANDOVER_TEXTS.wait),
  },
  {
    label: 'a failed check (conversation busy)',
    args: PICKUP,
    options: { saved: { unavailable: 'conversation_busy' } },
    expected: landsWith(NODE.ticket, RETELL_HANDOVER_TEXTS.wait),
  },
];

// Die Variablen nach einem früheren gelungenen Angebot: Fehlt ein Feld in der nächsten Antwort, bleibt sein alter Wert.
async function afterEarlierQuote(): Promise<Variables> {
  const earlier = await answerOf('quote_order', PICKUP, { saved: SAVED_PICKUP });
  return afterAnswer(DEFAULTS, QUOTE_TOOL, earlier);
}

describe('the edges after quote_order', () => {
  const quoteNode = callerOf(QUOTE_TOOL);

  it.each(QUOTE_CASES)('$label', async ({ args, options, expected }) => {
    const answer = await answerOf('quote_order', args, options);
    for (const before of [DEFAULTS, await afterEarlierQuote()]) {
      const vars = afterAnswer(before, QUOTE_TOOL, answer);
      const node = landing(flow, quoteNode, vars);
      expect(node.id).toBe(expected.node);
      const spoken = heard(node, vars);
      expect(spoken).toBe(expected.hears?.(answer));
      expect(spoken ?? '').not.toMatch(PROMISE);
    }
  });

  // Nach ungültigen Argumenten berichtigt die KI ihren Aufruf einmal still; der Gast hört davon nichts. Scheitert auch
  // das, bittet die KI ihn noch einmal um die Bestellung; ohne sein Wort geht es nicht weiter.
  it.each(QUOTE_CASES)(
    'after the silent second try: $label',
    async ({ args, options, expected }) => {
      const answer = await answerOf('quote_order', args, options);
      const vars = afterAnswer(DEFAULTS, QUOTE_TOOL, answer);
      const node = landing(flow, nodeById(flow, NODE.quoteRetry), vars);
      if (expected.node !== NODE.quoteRetry) {
        expect(node.id).toBe(expected.node);
        expect(heard(node, vars)).toBe(expected.hears?.(answer));
        return;
      }
      expect(node.id).toBe(NODE.quoteAgain);
      expect(heard(node, vars)).toMatch(/noch einmal/);
      // Keine Kante „immer“: Sie überginge einen Gast, der jetzt doch nicht mehr will.
      expect(node.always_edge).toBeUndefined();
      expect(edgesOf(node).map((edge) => edge.destination_node_id)).toEqual(
        expect.arrayContaining([NODE.endCancel, NODE.take]),
      );
      expect(node.else_edge?.destination_node_id).toBe(NODE.take);
    },
  );

  // Vor der Sonst-Kante wägt Retell die Bedingung der Übergabe von überall ab; „Mensch“ überginge sonst die Antwort des
  // Servers.
  it('leaves both calls by the execution status, before any global node', () => {
    for (const id of [NODE.quote, NODE.quoteRetry]) {
      const node = nodeById(flow, id);
      for (const status of ['success', 'failure']) {
        const vars = { ...DEFAULTS, [QUOTE_TOOL.execution_status_variable ?? '']: status };
        const edge = (node.edges ?? []).find((e) => holds(e.transition_condition, vars));
        expect(edge?.destination_node_id, `${id} ${status}`).toBe(
          node.else_edge?.destination_node_id,
        );
      }
    }
  });

  it('tells the model how to correct its own call', () => {
    expect(QUOTE_TOOL.description).toMatch(/retry_call.*issues.*unrecognized_keys/);
  });

  it('asks the server without a word to the guest, both times', () => {
    for (const id of [NODE.quote, NODE.quoteRetry]) {
      const node = nodeById(flow, id);
      expect(node, id).toMatchObject({
        type: 'function',
        tool_id: QUOTE_TOOL.tool_id,
        wait_for_result: true,
        speak_during_execution: false,
      });
      expect(node.instruction, id).toBeUndefined();
    }
  });

  it('hands over without a server sentence when Retell gets no answer, also after an earlier quote', async () => {
    for (const before of [DEFAULTS, await afterEarlierQuote()]) {
      const vars = afterAnswer(before, QUOTE_TOOL, FAILED);
      const node = landing(flow, quoteNode, vars);
      expect(node.id).toBe(NODE.ticket);
      expect(heard(node, vars)).toBe(RETELL_HANDOVER_TEXTS.wait);
    }
  });

  // Zur Wunschzeit sagt der Server nur etwas, wenn die KI eine nennt; dafür hat die Vorlage noch keine Argumente.
  const ABOUT_THE_REQUESTED_TIME: ReadonlySet<string> = new Set([
    ...RequestedTimeCheckSchema.options.map((option) => option.shape.outcome.value),
    'time_too_soon',
  ]);

  it('covers every outcome quote_order can answer with, as long as nobody asks for a time', async () => {
    const seen = new Set<string>();
    for (const { args, options } of QUOTE_CASES) {
      const answer = await answerOf('quote_order', args, options);
      seen.add(String(fieldOf(answer, 'result.outcome') ?? fieldOf(answer, 'error')));
    }
    const outcomes = SavedOrderQuoteCheckSchema.options.flatMap((option) =>
      'options' in option
        ? option.options.map((o) => o.shape.outcome.value)
        : [option.shape.outcome.value],
    );
    const possible = outcomes.filter(
      (outcome) => outcome === 'ok' || !ABOUT_THE_REQUESTED_TIME.has(outcome),
    );
    expect([...seen].sort()).toEqual(
      [...new Set([...possible, 'invalid_arguments', 'check_failed'])].sort(),
    );
  });
});

// ---------- nach dem Kombi-Hinweis ----------

// Welche Antwort der Gast gab, wägt bei Retell das Sprachmodell ab; hier steht fest, wohin jede Wahl führt und was
// `quote_order` danach bekommt.
describe('the edges after the combo hint', () => {
  const hint = nodeById(flow, NODE.comboHint);
  const answer = nodeById(flow, NODE.comboAnswer);

  it('keeps the answer first, and creates nothing from the hint', () => {
    const destinations = edgesOf(hint).map((edge) => edge.destination_node_id);
    expect(destinations).toEqual([NODE.endCancel, NODE.comboAnswer, NODE.take]);
    expect(heard(answer, DEFAULTS)).toBeUndefined();
  });

  it('lets the server count again after the answer, or goes on taking the order', () => {
    expect((answer.edges ?? []).map((edge) => edge.destination_node_id)).toEqual([NODE.take]);
    expect(answer.else_edge?.destination_node_id).toBe(NODE.quote);
  });

  it('sends the kept answer with every later quote, and nothing before there was one', async () => {
    const properties = QUOTE_TOOL.parameters['properties'];
    const sent = (vars: Variables): string =>
      valueOf(vars, String(fieldOf(properties, 'combo_answer.const')));
    expect(sent(DEFAULTS)).toBe('');
    expect(sent({ ...DEFAULTS, combo_answer: 'ja' })).toBe('ja');
    // Leer heißt am Server: noch keine Antwort.
    const first = await answerOf(
      'quote_order',
      { ...PICKUP, combo_answer: sent(DEFAULTS) },
      { saved: SAVED_PICKUP },
    );
    expect(fieldOf(first, 'result.outcome')).toBe('ok');
  });

  // „Ohne das Angebot, und noch eine Cola“ klingt auch nach einer Änderung; die Ablehnung steht deshalb davor.
  it('takes the combo out of either summary without a new order round, before any change', () => {
    for (const id of [NODE.summary, NODE.requote]) {
      const destinations = edgesOf(nodeById(flow, id)).map((edge) => edge.destination_node_id);
      expect(destinations, id).toEqual([NODE.order, NODE.comboAnswer, NODE.take, NODE.endCancel]);
    }
  });
});

// ---------- nach `create_order` ----------

interface OrderCase {
  readonly label: string;
  readonly args?: unknown;
  readonly created?: PortOptions['created'];
  readonly expected: Expected;
}

const notCreated = (outcome: (typeof ORDER_NOT_CREATED_OUTCOMES)[number]): CreateOrderCheck => ({
  outcome,
  next_step: 'hand_to_human',
});

const ORDER_CASES: readonly OrderCase[] = [
  {
    label: 'ordered for pickup with a time',
    created: { outcome: 'ordered', next_step: 'proceed', order_type: 'pickup', quoted_minutes: 20 },
    expected: {
      node: NODE.endOrdered,
      hears: (answer) => `${String(fieldOf(answer, 'say'))} Auf Wiederhören!`,
    },
  },
  {
    label: 'ordered for delivery without a time',
    created: {
      outcome: 'ordered',
      next_step: 'proceed',
      order_type: 'delivery',
      quoted_minutes: null,
    },
    expected: {
      node: NODE.endOrdered,
      hears: (answer) => `${String(fieldOf(answer, 'say'))} Auf Wiederhören!`,
    },
  },
  {
    label: 'the total changed',
    created: {
      outcome: 'total_changed',
      next_step: 'requote',
      quote_id: NEW_QUOTE_ID,
      total_cents: NEW_TOTAL,
    },
    expected: {
      node: NODE.requote,
      hears: (answer) =>
        `${String(fieldOf(answer, 'say'))} ${String(fieldOf(answer, 'summary'))} Soll ich das so bestellen?`,
    },
  },
  {
    label: 'already ordered',
    created: notCreated('already_ordered'),
    expected: landsWith(NODE.ticketOrdered, RETELL_HANDOVER_TEXTS.alreadyOrdered),
  },
  ...ORDER_NOT_CREATED_OUTCOMES.filter((outcome) => outcome !== 'already_ordered').map(
    (outcome): OrderCase => ({
      label: outcome,
      created: notCreated(outcome),
      expected: landsWith(NODE.ticketNotOrdered, RETELL_HANDOVER_TEXTS.notOrdered),
    }),
  ),
  ...ORDER_REJECTION_REASONS.map((reason): OrderCase => ({
    label: `rejected by the core with ${reason}`,
    created: { outcome: 'order_rejected', next_step: 'hand_to_human', reason },
    // Kein Ende: Der Gast hört, dass noch nichts bestellt ist, das Angebot wird neu gerechnet, und dessen Antwort nennt
    // den Grund.
    expected: { node: NODE.quoteRejected, hears: () => RETELL_ORDER_REJECTED_TEXT },
  })),
  {
    label: 'invalid arguments',
    args: { quote_id: QUOTE_ID, total_cents: 2400 },
    expected: landsWith(NODE.ticketUnclear, RETELL_HANDOVER_TEXTS.unclear),
  },
  {
    label: 'a failed check (call ended)',
    created: { unavailable: 'call_ended' },
    expected: landsWith(NODE.ticketUnclear, RETELL_HANDOVER_TEXTS.unclear),
  },
  {
    label: '503 for a busy call, the retry too',
    created: { unavailable: 'conversation_busy' },
    expected: landsWith(NODE.ticketUnclear, RETELL_HANDOVER_TEXTS.unclear),
  },
  {
    label: '503 for an unexpected error, the retry too',
    created: 'throws',
    expected: landsWith(NODE.ticketUnclear, RETELL_HANDOVER_TEXTS.unclear),
  },
];

// Vor `create_order`: die Variablen nach einem gelungenen Angebot, das Ergebnis von `create_order` noch leer.
async function beforeOrder(): Promise<Variables> {
  return afterEarlierQuote();
}

// Wie davor, aber nach einer Preisänderung: Das Ergebnis des ersten `create_order` steht noch in den Variablen.
async function afterRequote(): Promise<Variables> {
  const requoted = await answerOf(
    'create_order',
    { quote_id: QUOTE_ID },
    {
      created: {
        outcome: 'total_changed',
        next_step: 'requote',
        quote_id: NEW_QUOTE_ID,
        total_cents: NEW_TOTAL,
      },
    },
  );
  return afterAnswer(await beforeOrder(), ORDER_TOOL, requoted);
}

describe('the edges after create_order', () => {
  const orderNode = callerOf(ORDER_TOOL);

  // Zwischen Vorlesen und Ja ausverkauft: Der Gast hört den Grund und kann ein anderes Gericht wählen, statt dass das
  // Gespräch ohne Erklärung endet.
  it('says that nothing is ordered yet and why, when a dish sold out before the yes', async () => {
    const rejected = await answerOf(
      'create_order',
      { quote_id: QUOTE_ID },
      {
        created: {
          outcome: 'order_rejected',
          next_step: 'hand_to_human',
          reason: 'item_unavailable',
        },
      },
    );
    const rejectedVars = afterAnswer(await beforeOrder(), ORDER_TOOL, rejected);
    const quote = landing(flow, orderNode, rejectedVars);
    // „Einen Moment, ich gebe die Bestellung durch.“ steht noch im Raum: Legte der Gast jetzt auf, hielte er den Rest
    // sonst für bestellt.
    expect(heard(quote, rejectedVars)).toMatch(/noch nichts bestellt|bestellt ist noch nichts/i);
    const answer = await answerOf('quote_order', PICKUP, {
      saved: {
        outcome: 'item_rejected',
        next_step: 'offer_alternative',
        error: 'item_unavailable',
        item_index: 0,
      },
    });
    const vars = afterAnswer(await beforeOrder(), QUOTE_TOOL, answer);
    const node = landing(flow, quote, vars);
    expect(node.id).toBe(NODE.hintBack);
    expect(heard(node, vars)).toMatch(/nicht verfügbar.*\?$/);
    expect(edgesOf(node).map((edge) => edge.destination_node_id)).toEqual([NODE.take]);
  });

  it.each(ORDER_CASES)('$label', async ({ args, created, expected }) => {
    const answer = await answerOf(
      'create_order',
      args ?? { quote_id: QUOTE_ID },
      created === undefined ? {} : { created },
    );
    for (const before of [await beforeOrder(), await afterRequote()]) {
      const vars = afterAnswer(before, ORDER_TOOL, answer);
      const node = landing(flow, orderNode, vars);
      expect(node.id).toBe(expected.node);
      expect(
        [NODE.endOrdered, NODE.requote, NODE.quoteRejected, ...TICKET_NODES].some(
          (id) => id === node.id,
        ),
      ).toBe(true);
      const spoken = heard(node, vars);
      expect(spoken).toBe(expected.hears?.(answer));
      expect(spoken ?? '').not.toMatch(PROMISE);
    }
  });

  // Nach einer Preisänderung hört der Gast die neue Summe, nie die alte Zusammenfassung, die noch in den Variablen steht.
  it('reads the new summary after a price change, not the old one', async () => {
    const earlier = await answerOf('quote_order', PICKUP, { saved: SAVED_PICKUP });
    const oldSummary = String(fieldOf(earlier, 'summary'));
    const vars = await afterRequote();
    const node = landing(flow, orderNode, vars);
    expect(node.id).toBe(NODE.requote);
    const spoken = heard(node, vars) ?? '';
    expect(spoken).not.toContain(oldSummary);
    expect(spoken).toContain(euro(NEW_TOTAL));
    expect(oldSummary).toContain(euro(SAVED_PICKUP.total_cents));
  });

  it('says ordered only when the server says so', async () => {
    const answer = await answerOf(
      'create_order',
      { quote_id: QUOTE_ID },
      {
        created: {
          outcome: 'ordered',
          next_step: 'proceed',
          order_type: 'pickup',
          quoted_minutes: 20,
        },
      },
    );
    const vars = afterAnswer(await beforeOrder(), ORDER_TOOL, answer);
    expect(heard(landing(flow, orderNode, vars), vars)).toMatch(/aufgenommen/);
  });

  // Eine Antwort, die keine Kante erkennt (etwa ein leerer Körper mit 200), führt zum Satz „unklar“: Die Bestellung kann
  // angelegt sein. Nach einer Preisänderung stünde das alte `requote` noch in den Variablen; diesen Fall deckt der
  // Prüfstand nicht ab, weil der Server nur geprüfte Antworten oder 503 schickt.
  it.each([{}, { ok: 'unexpected' }, { error: 'unavailable' }])(
    'says it is unclear on an answer it does not recognise: %j',
    async (body) => {
      const vars = afterAnswer(await beforeOrder(), ORDER_TOOL, body);
      const node = landing(flow, orderNode, vars);
      expect(node.id).toBe(NODE.ticketUnclear);
      expect(heard(node, vars)).toBe(RETELL_HANDOVER_TEXTS.unclear);
    },
  );

  it('covers every outcome create_order can answer with', async () => {
    const seen = new Set<string>();
    for (const { args, created } of ORDER_CASES) {
      const answer = await answerOf(
        'create_order',
        args ?? { quote_id: QUOTE_ID },
        created === undefined ? {} : { created },
      );
      seen.add(
        answer === FAILED
          ? 'no_answer'
          : String(fieldOf(answer, 'result.outcome') ?? fieldOf(answer, 'error')),
      );
    }
    const outcomes = CreateOrderCheckSchema.options.flatMap((option) => {
      const outcome = option.shape.outcome;
      return 'options' in outcome ? [...outcome.options] : [outcome.value];
    });
    expect([...seen].sort()).toEqual(
      [...new Set([...outcomes, 'invalid_arguments', 'check_failed', 'no_answer'])].sort(),
    );
  });
});

// ---------- nach `escalate_to_human` ----------

// Durchgestellt wird nach jedem Ergebnis, auch ohne Zettel. Einen Rückruf hört der Gast nur, wenn der Server einen
// offenen Zettel mit Rückrufnummer meldet.
describe('the edges after escalate_to_human', () => {
  const TICKET_TOOL = toolNamed('escalate_to_human');
  type Ticket = NonNullable<PortOptions['ticket']>;

  const ticket = (has_callback_number: boolean): Ticket => ({
    outcome: 'ticket_opened',
    has_callback_number,
    created: true,
    number_added: false,
    resolved: false,
    dropped_count: 0,
  });

  interface TicketCase {
    readonly label: string;
    readonly ticket: Ticket;
    readonly callback: boolean;
  }
  const TICKET_CASES: readonly TicketCase[] = [
    { label: 'an open ticket with a number', ticket: ticket(true), callback: true },
    { label: 'an open ticket without a number', ticket: ticket(false), callback: false },
    { label: '503, the retry too', ticket: 'throws', callback: false },
  ];

  // Ein früherer Zettel desselben Gesprächs mit Nummer: Seine Werte stehen noch in den Variablen.
  const afterEarlierTicket = async (): Promise<Variables> =>
    afterAnswer(
      DEFAULTS,
      TICKET_TOOL,
      await answerOf('escalate_to_human', { reason: 'other' }, { ticket: ticket(true) }),
    );

  it.each(TICKET_NODES.flatMap((id) => TICKET_CASES.map((entry) => ({ id, ...entry }))))(
    '$id after $label',
    async ({ id, ticket: opened, callback }) => {
      const answer = await answerOf(
        'escalate_to_human',
        { reason: 'asked_for_human' },
        { ticket: opened },
      );
      for (const before of [DEFAULTS, await afterEarlierTicket()]) {
        const vars = afterAnswer(before, TICKET_TOOL, answer);
        const node = landing(flow, nodeById(flow, id), vars);
        expect(node.id).toBe(callback ? NODE.transferCallback : NODE.transferNoCallback);
        expect(node.type).toBe('transfer_call');
        expect(heard(node, vars)).toBe(
          callback ? RETELL_HANDOVER_TEXTS.callback : RETELL_HANDOVER_TEXTS.noCallback,
        );
      }
    },
  );

  // Eine Antwort, die keine Kante erkennt: Der Gast wird verbunden, hört aber keine Zusage.
  it.each([{}, { ok: true }, { ok: false, error: 'check_failed' }, { error: 'unavailable' }])(
    'connects without a promise on an answer it does not recognise: %j',
    (body) => {
      const vars = afterAnswer(DEFAULTS, TICKET_TOOL, body);
      for (const id of TICKET_NODES) {
        expect(landing(flow, nodeById(flow, id), vars).id, id).toBe(NODE.transferNoCallback);
      }
    },
  );

  // Vor der Sonst-Kante wägt Retell die Bedingung der Übergabe von überall ab; sie träfe hier sofort wieder zu.
  it('leaves every ticket node by the execution status, before any condition in words', () => {
    for (const id of TICKET_NODES) {
      for (const status of ['success', 'failure']) {
        const vars = { ...DEFAULTS, [TICKET_TOOL.execution_status_variable ?? '']: status };
        const edge = (nodeById(flow, id).edges ?? []).find((e) =>
          holds(e.transition_condition, vars),
        );
        expect(edge?.destination_node_id, `${id} ${status}`).toBe(NODE.transferNoCallback);
      }
    }
  });

  it.each([
    {
      transfer: NODE.transferCallback,
      end: NODE.endTransferCallback,
      hears: RETELL_HANDOVER_TEXTS.transferFailedCallback,
    },
    {
      transfer: NODE.transferNoCallback,
      end: NODE.endTransferNoCallback,
      hears: RETELL_HANDOVER_TEXTS.transferFailed,
    },
  ])('ends with a sentence when connecting fails at $transfer', ({ transfer, end, hears }) => {
    const node = nodeById(flow, transfer);
    expect(edgesOf(node)).toEqual([
      expect.objectContaining({
        transition_condition: { type: 'prompt', prompt: RETELL_HANDOVER.transferFailedCondition },
        destination_node_id: end,
      }),
    ]);
    const last = nodeById(flow, end);
    expect(last.type).toBe('end');
    expect(heard(last, DEFAULTS)).toBe(hears);
  });

  // Wie es um die Bestellung steht, hört der Gast vor dem Verbinden: Der Satz läuft, während der Zettel entsteht, und
  // Retell wartet mit dem Übergang, bis er zu Ende ist.
  it('speaks its sentence while the ticket is written, and cannot be interrupted', () => {
    for (const id of TICKET_NODES) {
      expect(nodeById(flow, id), id).toMatchObject({
        type: 'function',
        tool_id: TICKET_TOOL.tool_id,
        tool_type: 'local',
        wait_for_result: true,
        speak_during_execution: true,
        interruption_sensitivity: 0,
      });
    }
  });
});
