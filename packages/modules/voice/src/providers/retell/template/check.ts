import { isDeepStrictEqual } from 'node:util';
import {
  NextStepSchema,
  RETELL_AGENT_NAME,
  RETELL_FUNCTION_TIMEOUT_MARGIN_MS,
  RETELL_FUNCTIONS_PATH,
  RETELL_GREETING,
  RETELL_HANDOVER_TEXTS,
  RETELL_LISTENING_NODE_IDS,
  RETELL_MAX_BOOSTED_KEYWORDS,
  RETELL_MENU_DISH_PREFIX,
  RETELL_MENU_SIZE_PREFIX,
  RETELL_PATIENT_RECOGNITION_NODE_IDS,
  RETELL_SETUP_LIMITS,
  RETELL_SETUP_RULES,
  RETELL_HANDOVER,
  RetellModelSchema,
  type RetellFlow,
  type RetellNode,
  type RetellSetup,
  type RetellSetupRule,
  VOICE_CREATE_ORDER_DEADLINE_MS,
  VOICE_FUNCTION_DEADLINE_MS,
  type VoiceFunctionName,
  VoiceFunctionNameSchema,
} from '@fluvo/schemas';
import { HANDOVER_RULES } from './check-handover.js';
import { ORDER_RULES } from './check-order.js';
import {
  type Check,
  edgesOf,
  freeOfPhoneNumbers,
  freeOfTestValues,
  isPlainServerUrl,
  PRIVACY_ANSWER_TEXT,
  PRIVACY_NOTICE_TEXT,
  SHARED_RULES,
  startNodeOf,
  stringsOf,
  toolRefsOf,
  urlOf,
  VARIABLE,
} from './check-shared.js';

// Prüfliste der Einrichtung (ADR 0068 Punkt 4, Leitplanken R1–R14 des Studios): die verletzten Regeln in der festen
// Reihenfolge von `RETELL_SETUP_RULES`, jede höchstens einmal; leer heißt bestanden. Nennt nur Regeln, nie Werte.
//
// Geprüft wird gegen die festen Werte in `packages/schemas`, nicht gegen den Bauer der Vorlage. Jede Regel schaut nur
// auf ihre eigene Stelle, damit ein Fehler genau eine Regel verletzt und keine Regel sich hinter einer anderen versteckt.

const LIMITS = RETELL_SETUP_LIMITS;

// Variablen, die Retell selbst füllt; sie brauchen keinen Standardwert.
const RETELL_BUILTIN_VARIABLES: ReadonlySet<string> = new Set([
  'call_id',
  'user_number',
  'agent_number',
  'current_time',
  'session_type',
  'direction',
]);

const TRANSFER_NUMBER = /\{\{\s*transfer_number\s*\}\}/;
// Ein Betrag: ein Währungswort oder -zeichen (€, EUR, Euro, Cent, CHF) oder eine Zahl mit zwei Nachkommastellen
// („8,50“, „2.50“). Die KI nennt Beträge nur als Satz des Servers (Regel 5).
const PRICE = /€|\bEUR\b|\bEuro\b|\bCent\b|\bCHF\b|\b\d+[.,]\d{2}\b/i;
// Ein Versprechen, zu verbinden oder zurückzurufen, gleich in welcher Form („ich verbinde“, „Sie werden zurückgerufen“,
// „ich stelle Sie durch“).
const HANDOVER_PROMISE =
  /verbinde|verbunden|zurück(?:zu|ge)?ruf|\bruf\w*\b[^.]*\bzurück|durch(?:zu|ge)?stell|\bstell\w*\b[^.]*\bdurch\b/i;
// Nach einem gescheiterten Durchstellen; wer sie erreicht, prüft `handover_callback_honest`.
const AFTER_FAILED_TRANSFER: ReadonlySet<string> = new Set([
  RETELL_HANDOVER_TEXTS.transferFailedCallback,
  RETELL_HANDOVER_TEXTS.transferFailed,
]);
// Ein Satz des Servers als Variable im festen Text (`{{quote_say}}` und Ähnliches).
const SERVER_SENTENCE = /\{\{\s*[A-Za-z0-9_]*say[A-Za-z0-9_]*\s*\}\}/;
// Ein Satz in deutschen Anführungszeichen innerhalb eines Prompts: Den spricht die KI wörtlich.
const QUOTED = /„([^“"]*)[“"]/g;

// Die Namen der Karte stehen als Daten im Aufnahme-Knoten (ADR 0068 Nachtrag 2026-12-23), je Art eine Zeile mit festem
// Anfang. Für die Text-Regeln (Preis, Rufnummer, Testwert) sind sie keine Anweisung: „0,33 l“ oder „Pizza Nr. 12“ ist
// ein Name. Darum fallen diese Zeilen aus dem geprüften Text; ein echter Preis in einem festen Satz bleibt sichtbar.
const MENU_NAMES_NODE: (typeof RETELL_LISTENING_NODE_IDS)[number] = 'take';
const MENU_NAME_PREFIXES = [RETELL_MENU_DISH_PREFIX, RETELL_MENU_SIZE_PREFIX];
const isMenuNameLine = (line: string): boolean =>
  MENU_NAME_PREFIXES.some((prefix) => line.startsWith(prefix));
const menuNameLinesOf = (value: unknown): string[] =>
  stringsOf(value)
    .flatMap((text) => text.split('\n'))
    .filter(isMenuNameLine);
const withoutMenuNameLines = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !isMenuNameLine(line))
    .join('\n');

const isKnownFunction = (name: string): name is VoiceFunctionName =>
  VoiceFunctionNameSchema.safeParse(name).success;

// Die Frist des Servers je Funktion, wie lange Retell höchstens wartet und wie oft es wiederholt.
interface Waiting {
  readonly deadlineMs: number;
  readonly maxMs: number;
  readonly retries: number;
}
function waitingOf(name: VoiceFunctionName): Waiting {
  if (name === 'create_order') {
    return {
      deadlineMs: VOICE_CREATE_ORDER_DEADLINE_MS,
      maxMs: LIMITS.createOrderTimeoutMs,
      retries: LIMITS.createOrderMaxRetry,
    };
  }
  if (name === 'escalate_to_human') {
    return {
      deadlineMs: VOICE_FUNCTION_DEADLINE_MS,
      maxMs: LIMITS.handoverTimeoutMs,
      retries: LIMITS.handoverMaxRetry,
    };
  }
  return {
    deadlineMs: VOICE_FUNCTION_DEADLINE_MS,
    maxMs: LIMITS.functionTimeoutMs,
    retries: LIMITS.functionMaxRetry,
  };
}
// Nächste Schritte, nach denen ein Satz des Servers gesprochen werden darf: alle außer der Übergabe.
const NOT_HANDOVER_STEPS: ReadonlySet<string> = new Set(
  NextStepSchema.options.filter((step) => step !== 'hand_to_human'),
);

// Die Knoten, in denen der Gast Gerichte, Namen und Adresse sagt; nur sie warten nach seinem Satz.
const LISTENING_NODE_IDS: ReadonlySet<string> = new Set(RETELL_LISTENING_NODE_IDS);

// Ein eigener Erkennungsmodus (`stt_mode`, `custom_stt_config`) kann einen anderen Erkennungs-Anbieter wählen, also einen
// neuen Unterauftragsverarbeiter (ADR 0068, Nachtrag „Version 11“). Darum tragen ihn genau diese Knoten, mit genau dem
// Anbieter, dem Modell und der Pause der Vorlage; der Agent und jeder andere Knoten keinen.
const PATIENT_RECOGNITION_NODE_IDS: ReadonlySet<string> = new Set(
  RETELL_PATIENT_RECOGNITION_NODE_IDS,
);
type Recognition = Pick<RetellNode, 'stt_mode' | 'custom_stt_config'>;
const keepsDefaultRecognition = (settings: Recognition): boolean =>
  settings.stt_mode === undefined && settings.custom_stt_config === undefined;
const isPatientRecognition = ({ stt_mode, custom_stt_config }: Recognition): boolean =>
  stt_mode === 'custom' &&
  custom_stt_config !== undefined &&
  isDeepStrictEqual({ ...custom_stt_config }, { ...LIMITS.patientRecognition });
const recognizesAsTemplate = (node: RetellNode): boolean =>
  PATIENT_RECOGNITION_NODE_IDS.has(node.id)
    ? isPatientRecognition(node)
    : keepsDefaultRecognition(node);

// Genau diese Knoten tragen die Wartezeit der Vorlage, jeder andere keine.
const waitsAsTemplate = (node: RetellNode): boolean =>
  LISTENING_NODE_IDS.has(node.id)
    ? node.responsiveness === LIMITS.listeningResponsiveness
    : node.responsiveness === undefined;

const restaurantNameOf = (flow: RetellFlow): string =>
  flow.default_dynamic_variables['restaurant_name'] ?? '';

// Die Texte der Vorlage, die die KI liest oder spricht, ohne eingesetzte Werte: ohne die Hörhilfe-Listen, ohne die
// Adressen des Servers, und in den Standardwerten ohne den Namen des Restaurants. Ein Restaurant namens „Euro-Döner“
// ist kein Betrag.
function templateTexts(flow: RetellFlow): string[] {
  const name = restaurantNameOf(flow);
  const withoutName = (value: string) => (name === '' ? value : value.split(name).join(''));
  return [
    ...stringsOf({
      ...flow,
      default_dynamic_variables: {},
      tools: flow.tools.map((t) => ({ ...t, url: '' })),
      nodes: flow.nodes.map((node) =>
        Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'boosted_keywords')),
      ),
    }).map(withoutMenuNameLines),
    ...Object.values(flow.default_dynamic_variables).map(withoutName),
  ];
}

// Was die KI wörtlich spricht: feste Texte der Knoten und Sätze in Anführungszeichen in den Prompts. Drei Stellen zählen
// nicht: Durchstell-Knoten, dort verbindet der Ablauf tatsächlich; die Enden nach einem gescheiterten Durchstellen; und in
// den Prompts die eine Frage, ob die KI verbinden soll, denn das Ja darauf führt in die Übergabe (`handover_from_anywhere`).
function spokenTexts(flow: RetellFlow): string[] {
  const quoted = (text: string) =>
    [...text.matchAll(QUOTED)]
      .map((match) => match[1] ?? '')
      .filter((sentence) => sentence !== RETELL_HANDOVER_TEXTS.question);
  return flow.nodes
    .filter((node) => node.type !== 'transfer_call')
    .filter(
      (node) => node.type !== 'end' || !AFTER_FAILED_TRANSFER.has(node.instruction?.text ?? ''),
    )
    .flatMap((node) => {
      const instruction = node.instruction;
      if (instruction === undefined) return [];
      return instruction.type === 'static_text' ? [instruction.text] : quoted(instruction.text);
    })
    .concat(quoted(flow.global_prompt));
}

// Je Regel: Ist sie eingehalten?
const RULES: Readonly<Record<RetellSetupRule, Check>> = {
  // Gilt ebenso für den Notfall-Agenten.
  ...SHARED_RULES,
  greeting: ({ flow, agent }) => {
    const start = startNodeOf(flow);
    return (
      flow.start_speaker === 'agent' &&
      start?.type === 'conversation' &&
      start.instruction?.type === 'static_text' &&
      start.instruction.text === RETELL_GREETING &&
      // Eine Begrüßung am Agenten ersetzte den festen ersten Satz.
      !('begin_message' in agent)
    );
  },
  // Leer oder genau S27 mit einem Restaurantnamen; danach folgt in S1 ohne Leerzeichen „Was darf es sein?“.
  privacy_notice: ({ flow }) => {
    const notice = flow.default_dynamic_variables['privacy_notice'];
    return notice === undefined || notice === '' || PRIVACY_NOTICE_TEXT.test(notice);
  },
  // Genau S28 mit einem Restaurantnamen, nie leer: Ohne Text antwortete die KI auf Fragen zum Datenschutz frei, im
  // schlimmsten Fall „wird nicht aufgezeichnet“ (Leitplanke P10). Ob die Variable fehlt, prüft `variable_default`.
  privacy_answer: ({ flow }) => {
    const answer = flow.default_dynamic_variables['privacy_answer'];
    return answer === undefined || PRIVACY_ANSWER_TEXT.test(answer);
  },
  // Kein wörtlicher Satz verspricht zu verbinden oder zurückzurufen; kein Satz des Servers (der das ankündigen kann) wird
  // ohne Antwort des Gastes direkt vor dem Ende gesprochen; ein Prompt, der `say` vorlesen lässt, nimmt die Übergabe
  // (`hand_to_human`) davon aus.
  handover_promise: ({ flow }) => {
    const ends = new Set(flow.nodes.filter((node) => node.type === 'end').map((node) => node.id));
    const promises = spokenTexts(flow).some((text) => HANDOVER_PROMISE.test(text));
    const serverSentenceBeforeEnd = flow.nodes.some(
      (node) =>
        node.instruction?.type === 'static_text' &&
        SERVER_SENTENCE.test(node.instruction.text) &&
        node.skip_response_edge !== undefined &&
        ends.has(node.skip_response_edge.destination_node_id),
    );
    // Jeder Weg zu einem Knoten, der einen Satz des Servers spricht, nennt einen bekannten nächsten Schritt, der keine
    // Übergabe ist. Ein Weg über „sonst“ oder eine Bedingung in Worten schlösse die Übergabe nicht aus.
    const speaking = new Set(
      flow.nodes
        .filter(
          (node) =>
            node.instruction?.type === 'static_text' && SERVER_SENTENCE.test(node.instruction.text),
        )
        .map((node) => node.id),
    );
    const serverSentenceOnAnyAnswer = flow.nodes
      .flatMap(edgesOf)
      .filter((edge) => speaking.has(edge.destination_node_id))
      .some((edge) => {
        const condition = edge.transition_condition;
        return (
          condition.type !== 'equation' ||
          condition.operator !== '&&' ||
          !condition.equations.some(
            (eq) => eq.operator === '==' && NOT_HANDOVER_STEPS.has(eq.right ?? ''),
          )
        );
      });
    const prompts = [
      flow.global_prompt,
      ...flow.nodes.flatMap((node) =>
        node.instruction?.type === 'prompt' ? [node.instruction.text] : [],
      ),
    ];
    const readsEverySay = prompts.some(
      (text) => /\bsay\b/.test(text) && !text.includes('hand_to_human'),
    );
    return !promises && !serverSentenceBeforeEnd && !serverSentenceOnAnyAnswer && !readsEverySay;
  },
  max_call_duration: ({ agent }) => agent.max_call_duration_ms <= LIMITS.maxCallDurationMs,
  silence: ({ agent }) =>
    agent.reminder_trigger_ms <= LIMITS.reminderTriggerMs &&
    agent.reminder_max_count <= LIMITS.reminderMaxCount &&
    agent.end_call_after_silence_ms <= LIMITS.endCallAfterSilenceMs,
  // Wartezeit nach dem Satz des Gastes nur, wo er spricht und Pausen macht, und dort genau die der Vorlage; überall
  // sonst, auch für den ganzen Agenten, keine feste Pause, damit Ansage, Zusammenfassung und Anlegen zügig bleiben. Dazu
  // passt Retell die Wartezeit dem Tempo des Gastes an. Auch die Spracherkennung wartet nur dort auf weitere Worte.
  turn_taking: ({ flow, agent }) =>
    agent.enable_dynamic_responsiveness === LIMITS.dynamicResponsiveness &&
    agent.responsiveness === undefined &&
    flow.nodes.every(waitsAsTemplate) &&
    keepsDefaultRecognition(agent) &&
    flow.nodes.every(recognizesAsTemplate),
  function_endpoint: ({ flow, agent }) => {
    const urls = new Set(flow.tools.map((t) => t.url));
    // Alle Funktionen an einem Eingang, beim selben Server wie die Ereignisse.
    const eventsOrigin = urlOf(agent.webhook_url)?.origin;
    return (
      urls.size <= 1 &&
      [...urls].every(
        (url) =>
          isPlainServerUrl(url, RETELL_FUNCTIONS_PATH) &&
          (eventsOrigin === undefined || urlOf(url)?.origin === eventsOrigin),
      ) &&
      // Ohne `args_at_root` legt Retell das signierte `call` bei; daraus liest der Server Restaurant und Anruf.
      flow.tools.every((t) => t.method === 'POST' && t.args_at_root !== true)
    );
  },
  function_unknown: ({ flow }) => flow.tools.every((t) => isKnownFunction(t.name)),
  // Jede Funktion wartet bei Retell je Versuch länger als die Frist des Servers, damit dessen Antwort Retell noch
  // erreicht: bei einer Prüfung die Übergabe, bei `create_order` und `escalate_to_human` das 503, das die Wiederholung
  // auslöst statt Retells eigener Zeitüberschreitung. Prüfungen werden nicht wiederholt, die beiden anderen genau einmal.
  function_timeout: ({ flow }) =>
    flow.tools.every((t) => {
      if (!isKnownFunction(t.name)) return true;
      const { deadlineMs, maxMs, retries } = waitingOf(t.name);
      return (
        t.timeout_ms >= deadlineMs + RETELL_FUNCTION_TIMEOUT_MARGIN_MS &&
        t.timeout_ms <= maxMs &&
        t.max_retry === retries
      );
    }),
  guardrails: ({ agent }) =>
    LIMITS.guardrailInputTopics.every((topic) =>
      agent.guardrail_config.input_topics.includes(topic),
    ) &&
    LIMITS.guardrailOutputTopics.every((topic) =>
      agent.guardrail_config.output_topics.includes(topic),
    ),
  // Die zweite Nummer steht als Variable nur im Durchstell-Knoten, dort immer und nichts anderes. Sie kommt allein vom
  // Server vor dem Abheben: kein Standardwert, keine Antwort während des Gesprächs, nichts, was das Modell heraushört.
  transfer_number_scope: ({ flow, agent }) => {
    const transfers = flow.nodes.filter((node) => node.type === 'transfer_call');
    const others = flow.nodes.filter((node) => node.type !== 'transfer_call');
    const isNumber = (name: string): boolean => name === RETELL_HANDOVER.numberVariable;
    return (
      ![...stringsOf({ ...flow, nodes: others }), ...stringsOf(agent)].some((s) =>
        TRANSFER_NUMBER.test(s),
      ) &&
      transfers.every(
        (node) =>
          node.transfer_destination?.type === 'predefined' &&
          node.transfer_destination.number === `{{${RETELL_HANDOVER.numberVariable}}}`,
      ) &&
      (flow.default_dynamic_variables[RETELL_HANDOVER.numberVariable] ?? '') === '' &&
      flow.tools.every(
        (t) =>
          !isNumber(t.execution_status_variable ?? '') &&
          !Object.keys(t.response_variables ?? {}).some(isNumber),
      ) &&
      others.every((node) => !stringsOf(node['variables']).some(isNumber))
    );
  },
  boosted_keywords: ({ flow, agent }) =>
    [
      agent.boosted_keywords,
      ...flow.nodes.flatMap((node) =>
        node.boosted_keywords === undefined ? [] : [node.boosted_keywords],
      ),
    ].every(
      (list) =>
        list.length <= RETELL_MAX_BOOSTED_KEYWORDS &&
        list.every((word) => !word.includes('{') && !word.includes('}')),
    ),
  language: ({ agent }) => agent.language === LIMITS.language,
  // Nur Textmodelle der Liste; ob es der Standard ist, prüft die Gegenprobe gegen das Gebaute.
  model: ({ flow }) =>
    flow.model_config.type === 'cascading' &&
    RetellModelSchema.safeParse(flow.model_config.primary.model).success,
  price_in_text: ({ flow }) => !templateTexts(flow).some((s) => PRICE.test(s)),
  variable_default: ({ flow }) =>
    stringsOf(flow)
      .flatMap((s) => [...s.matchAll(VARIABLE)].map((match) => match[1] ?? ''))
      .every(
        (name) =>
          RETELL_BUILTIN_VARIABLES.has(name) || Object.hasOwn(flow.default_dynamic_variables, name),
      ),
  test_value: (setup) => freeOfTestValues(stringsOf(setup).map(withoutMenuNameLines)),
  phone_number: (setup) => freeOfPhoneNumbers(stringsOf(setup).map(withoutMenuNameLines)),
  // Die Namen der Karte stehen nur im Aufnahme-Knoten und tragen keine geschweiften Klammern: Ein `{{…}}` aus einem Namen
  // ergäbe eine Retell-Variable (wie bei der Hörhilfe, R14). Anderswo machten sie jede Anfrage länger, im globalen Prompt
  // die an jedem Knoten.
  menu_names: ({ flow }) => {
    const elsewhere = { ...flow, nodes: flow.nodes.filter((node) => node.id !== MENU_NAMES_NODE) };
    return (
      menuNameLinesOf(elsewhere).length === 0 &&
      menuNameLinesOf(flow).every((line) => !/[{}]/.test(line))
    );
  },
  code_node: ({ flow }) => flow.nodes.every((node) => node.type !== 'code'),
  // Jede Kennung gibt es nur einmal: Unter einer doppelten Kennung stünde nicht fest, welchen Knoten eine Kante oder
  // welches Werkzeug ein Knoten meint, und die Prüfliste sähe womöglich ein anderes Werkzeug als Retell.
  dangling_reference: ({ flow }) => {
    const nodeIds = new Set(flow.nodes.map((node) => node.id));
    const toolIds = new Set(flow.tools.map((t) => t.tool_id));
    return (
      nodeIds.size === flow.nodes.length &&
      toolIds.size === flow.tools.length &&
      nodeIds.has(flow.start_node_id) &&
      flow.nodes.every(
        (node) =>
          edgesOf(node).every((edge) => nodeIds.has(edge.destination_node_id)) &&
          toolRefsOf(node).every((id) => toolIds.has(id)),
      )
    );
  },
  // Der feste Name der Vorlage, der keinen Restaurantnamen trägt. Verglichen wird mit ihm, nicht mit dem Namen des
  // Restaurants: Ein Restaurant namens „Bestellung“ oder „1“ wäre sonst falsch beanstandet.
  agent_name: ({ agent }) => agent.agent_name === RETELL_AGENT_NAME,
  // Angebot und Anlegen (ADR 0070) und die Übergabe (ADR 0074); die Reihenfolge der Befunde legt `RETELL_SETUP_RULES` fest.
  ...ORDER_RULES,
  ...HANDOVER_RULES,
};

export function checkRetellSetup(setup: RetellSetup): readonly RetellSetupRule[] {
  return RETELL_SETUP_RULES.filter((rule) => !RULES[rule](setup));
}
