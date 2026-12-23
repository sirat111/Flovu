import { buildRetellSetup, RETELL_TEMPLATE_VERSION } from '@fluvo/module-voice';
import {
  AgentSpecSchema,
  menuNameKey,
  type AgentSpec,
  type RetellEdge,
  type RetellFlow,
  type RetellNode,
  type RetellSetup,
} from '@fluvo/schemas';

// Spezifikation und erzeugte Einrichtung für die Tests der Vorlage. Erfundene Namen, darunter Größen mit Ziffern, die
// weder Preis noch Rufnummer sind; der Server liegt unter `.invalid`.

export const BASE_URL = 'https://fluvo-test.invalid';
export const RESTAURANT_NAME = 'Trattoria Probe (erfunden)';

// Die KI-Ansage S1, wörtlich: kurz, und die KI nennt sich als Erstes ([FEST 14]).
export const GREETING = 'KI-Assistent von {{restaurant_name}}. {{privacy_notice}}Was darf es sein?';

// Die Studio-Sätze S27 und S28, wörtlich (`retell-ai/flow/bestellung/texte.md` S27, S28), mit dem Namen des Restaurants.
export const PRIVACY_TEXT_RENDERED =
  'Ihre Angaben nutzt Trattoria Probe (erfunden) nur für Ihre Bestellung. Mehr zum Datenschutz steht auf der Webseite des Restaurants.';

export const MENU_NAMES: readonly string[] = [
  '0,33 l',
  '1,0 l',
  '26 cm',
  'Cola Probe (erfunden)',
  'Extra Käse (erfunden)',
  'Penne (erfunden)',
  'Pizza Nr. 12 Probe (erfunden)',
  'Pizza Probe (erfunden)',
  'Probe-Kombi (erfunden)',
];

// Die Namen für die Anweisungen (ADR 0068 Nachtrag 2026-12-23): Gerichte (mit der Kombi) und Größen getrennt. Darunter
// Größen mit Ziffern und Dezimalpunkt („0,33 l“) und ein Name mit Nummer („Pizza Nr. 12“) — Namen, kein Preis und keine
// Rufnummer. „Extra Käse“ ist ein Extra und steht in keiner der beiden Listen.
export const DISH_NAMES: readonly string[] = [
  'Cola Probe (erfunden)',
  'Penne (erfunden)',
  'Pizza Nr. 12 Probe (erfunden)',
  'Pizza Probe (erfunden)',
  'Probe-Kombi (erfunden)',
];
export const SIZE_NAMES: readonly string[] = ['0,33 l', '1,0 l', '26 cm'];

const sortedNames = (names: readonly string[]): string[] =>
  [...names].sort((x, y) => {
    const kx = menuNameKey(x);
    const ky = menuNameKey(y);
    if (kx === ky) return 0;
    return kx < ky ? -1 : 1;
  });

// `count` erfundene Gerichte mit festen Namen.
export function manyNames(count: number): string[] {
  return sortedNames(
    Array.from({ length: count }, (_, i) => `Gericht ${String(i).padStart(3, '0')} (erfunden)`),
  );
}

export function specWith(overrides: Partial<AgentSpec> = {}): AgentSpec {
  return AgentSpecSchema.parse({
    role: 'order',
    restaurant_name: RESTAURANT_NAME,
    menu_names: sortedNames(MENU_NAMES),
    prompt_dish_names: sortedNames(DISH_NAMES),
    prompt_size_names: sortedNames(SIZE_NAMES),
    category_names: [],
    template_version: RETELL_TEMPLATE_VERSION,
    server_base_url: BASE_URL,
    ...overrides,
  });
}

export function generated(overrides: Partial<AgentSpec> = {}): RetellSetup {
  return buildRetellSetup(specWith(overrides));
}

// Eine Kopie der erzeugten Einrichtung, an der ein Test genau eine Stelle verdirbt.
export function broken(mutate: (setup: RetellSetup) => void): RetellSetup {
  const setup = structuredClone(generated());
  mutate(setup);
  return setup;
}

export function startNode(flow: RetellFlow): RetellNode {
  const node = flow.nodes.find((n) => n.id === flow.start_node_id);
  if (node === undefined) throw new Error('Testaufbau: Startknoten fehlt');
  return node;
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

// Der erste Knoten mit einer Anweisung als Prompt; scheitert laut, wenn die Vorlage keinen hat.
export function firstPromptNode(flow: RetellFlow): RetellNode {
  const node = flow.nodes.find((n) => n.instruction?.type === 'prompt');
  if (node === undefined) throw new Error('Testaufbau: kein Knoten mit Prompt');
  return node;
}

// Alle Texte einer Einrichtung, wo immer sie stehen.
export function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

// Die Variablen `{{name}}`, die Retell selbst füllt (`retell-ai/flow/bestellung/build.mjs`).
export const RETELL_BUILTIN_VARIABLES: readonly string[] = [
  'call_id',
  'user_number',
  'agent_number',
  'current_time',
  'session_type',
  'direction',
];
