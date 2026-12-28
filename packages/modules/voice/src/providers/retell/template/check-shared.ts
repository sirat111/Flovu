import {
  type RetellCustomTool,
  type RetellFlow,
  RETELL_EVENTS_PATH,
  RETELL_PRIVACY_TEXT,
  RETELL_SETUP_LIMITS,
  type RetellEdge,
  type RetellNode,
  type RetellSetup,
  type RetellSharedSetup,
} from '@fluvo/schemas';

// Was mehrere Prüflisten gleich lesen müssen. Oben die Hilfen für die Regeln des Bestell-Agenten (`check.ts`,
// `check-order.ts`, `check-handover.ts`): Eine Kante oder ein Werkzeug, das die eine Datei übersieht, sähe die andere sonst womöglich doch.
// Unten die Sicherheitsliste, die für Bestell- und Notfall-Agent gilt (`SHARED_RULES`): eine Fassung für beide, damit
// eine Verschärfung nie nur bei einem ankommt.

// Ist die Regel eingehalten?
export type Check = (setup: RetellSetup) => boolean;
// Dasselbe für beide Agenten.
type SharedCheck = (setup: RetellSharedSetup) => boolean;

export const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

// Alle Texte eines Werts, wo immer sie stehen.
export function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

export function edgesOf(node: RetellNode): RetellEdge[] {
  return [
    ...(node.edges ?? []),
    node.else_edge,
    node.always_edge,
    node.skip_response_edge,
    node.edge,
  ].filter((edge) => edge !== undefined);
}

// Jedes Werkzeug, das ein Knoten nennt, ob unter `tool_ids` oder `tool_id`.
export function toolRefsOf(node: RetellNode): string[] {
  return [...(node.tool_ids ?? []), ...(node.tool_id === undefined ? [] : [node.tool_id])];
}

export function startNodeOf(flow: RetellSharedSetup['flow']): RetellNode | undefined {
  return flow.nodes.find((node) => node.id === flow.start_node_id);
}

export const nodeOf = (flow: RetellFlow, id: string): RetellNode | undefined =>
  flow.nodes.find((node) => node.id === id);

export type Equation = readonly [variable: string, value: string];

// Genau diese Gleichungen, in dieser Reihenfolge, alle mit `==` und durch „und“ verbunden.
export function asksExactly(edge: RetellEdge, when: readonly Equation[]): boolean {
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

export function asksFor(edge: RetellEdge, variable: string, value: string): boolean {
  const condition = edge.transition_condition;
  return (
    condition.type === 'equation' &&
    condition.equations.some((eq) => eq.left === `{{${variable}}}` && eq.right === value)
  );
}

export function sameEntries(
  actual: Readonly<Record<string, string>> | undefined,
  expected: Readonly<Record<string, string>>,
): boolean {
  const entries = Object.entries(actual ?? {});
  return (
    entries.length === Object.keys(expected).length &&
    entries.every(([name, field]) => Object.hasOwn(expected, name) && expected[name] === field)
  );
}

// Ein Funktionsknoten führt das Werkzeug unter `tool_id` aus. Erkannt wird der Bestellknoten auch an `tool_ids`,
// verlangt ist hier das Eindeutige; sonst liefe womöglich ein anderes Werkzeug als das geprüfte, oder keines.
export const runsExactly = (node: RetellNode, tool: RetellCustomTool): boolean =>
  node.tool_id === tool.tool_id && node.tool_ids === undefined;

// Der Knoten spricht genau diesen Satz, während die Funktion läuft, und der Gast hört ihn ganz.
export const speaksUninterrupted = (node: RetellNode, text: string): boolean =>
  node.interruption_sensitivity === 0 &&
  node['speak_during_execution'] === true &&
  node.instruction?.type === 'static_text' &&
  node.instruction.text === text;

// Die Übergabe an einen Menschen: Jeder Knoten, der `escalate_to_human` irgendwie nennt, fällt unter ihre Regeln. Gelesen
// wird der Name des Werkzeugs, nicht die Kennung der Vorlage.
export const ticketToolsOf = (flow: RetellFlow): RetellCustomTool[] =>
  flow.tools.filter((t) => t.name === 'escalate_to_human');
export const callsTicketTool = (flow: RetellFlow, node: RetellNode): boolean =>
  ticketToolsOf(flow).some((t) => toolRefsOf(node).includes(t.tool_id));

export function urlOf(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

// Eine feste Adresse des Servers: https, ohne Zugangsdaten, Abfrage, Anker und Platzhalter, mit genau diesem Pfad.
export function isPlainServerUrl(value: string, path: string): boolean {
  if (value.includes('{') || value.includes('}')) return false;
  const url = urlOf(value);
  return (
    url !== undefined &&
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    url.pathname === path
  );
}

// Der freigegebene Datenschutz-Text S27/S28 mit einem eingesetzten Restaurantnamen, sonst wörtlich. Welcher Name, prüfen
// diese Muster nicht; sonst schlügen sie zugleich mit einer anderen Regel an, sobald der Name falsch ist. Der Hinweis in
// der Ansage endet mit dem Leerzeichen vor dem nächsten Satz.
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PRIVACY_PATTERN = RETELL_PRIVACY_TEXT.split('{{restaurant_name}}')
  .map(escaped)
  .join('[^\\n]+');
export const PRIVACY_NOTICE_TEXT = new RegExp(`^${PRIVACY_PATTERN} $`);
export const PRIVACY_ANSWER_TEXT = new RegExp(`^${PRIVACY_PATTERN}$`);

// Werte des Prüfstands, die in keiner echten Einrichtung stehen dürfen (texte.md §6).
const STUDIO_TEST_VALUES: readonly string[] = [
  'Pizzeria Testa',
  'Testkund',
  'Teststraße',
  'stub.invalid',
];
// Eine Rufnummer: „+“ oder führende Null, dann mindestens sechs weitere Ziffern, wahlweise mit Leerzeichen, Punkt, „/“,
// Strich oder Klammern dazwischen („030 23125 001“, „030.23125.001“, „+49 30 23125 001“, „0049-30-…“, „+49 (0)30 …“).
const PHONE = /(?:\+|\b0)\d(?:[ \u00a0./()–-]{0,3}\d){5,}/;

// Ein Datum in einem Namen („Adventsmenü ab 01.12.2026“, „Mittagstisch 01.12.-05.12.“) ist keine Rufnummer. Nur für sich
// allein: Hängen davor oder dahinter weitere Ziffern („030.23.12.50.01“), bleibt es Teil der Nummer. Nach einem
// Leerzeichen erst ab fünf Ziffern, sonst träfe es „03.12.2026 4 Gänge“.
const DATE = /(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:20\d{2}|\d{2})?/.source;
const DATES = new RegExp(
  `(?<!\\d[ ./()-]{0,3})${DATE}(?:\\s?[-–/]\\s?${DATE})*(?![./()-]{0,3}\\d| (?:\\d ?){5})`,
  'g',
);
const withoutDates = (text: string): string => text.replace(DATES, '#');

// Welche Texte zu prüfen sind, weiß jede Prüfliste selbst: Beim Bestell-Agenten fallen die Namen der Karte heraus, beim
// Notfall-Agenten der Durchstell-Knoten.
export const freeOfTestValues = (texts: readonly string[]): boolean =>
  !texts.some((text) => STUDIO_TEST_VALUES.some((value) => text.includes(value)));
export const freeOfPhoneNumbers = (texts: readonly string[]): boolean =>
  !texts.some((text) => PHONE.test(withoutDates(text)));

const LIMITS = RETELL_SETUP_LIMITS;

export const SHARED_RULES = {
  greeting_interruption: ({ flow }) => startNodeOf(flow)?.interruption_sensitivity === 0,
  flex_mode: ({ flow }) => flow.flex_mode !== true,
  transfer_mode: ({ flow }) =>
    flow.nodes
      .filter((node) => node.type === 'transfer_call')
      .every(
        (node) =>
          node.transfer_option?.type === 'cold_transfer' &&
          node.transfer_option.cold_transfer_mode === 'sip_refer',
      ),
  data_storage: ({ agent }) =>
    agent.data_storage_setting === LIMITS.dataStorageSetting &&
    agent.data_storage_retention_days <= LIMITS.dataStorageRetentionDays,
  // Der Anbieter soll keinen Anrufer über Anrufe hinweg wiedererkennen und keine Rufnummern in einer Sperrliste führen.
  contact_memory: ({ agent }) =>
    !agent.contact_memory_config.enable_read &&
    !agent.contact_memory_config.enable_update &&
    !agent.enable_dnc_detection,
  webhook: ({ agent }) =>
    agent.webhook_events.length === LIMITS.webhookEvents.length &&
    LIMITS.webhookEvents.every((event) => agent.webhook_events.includes(event)) &&
    isPlainServerUrl(agent.webhook_url, RETELL_EVENTS_PATH) &&
    (agent.post_call_analysis_data ?? []).length === 0,
} as const satisfies Readonly<Record<string, SharedCheck>>;
