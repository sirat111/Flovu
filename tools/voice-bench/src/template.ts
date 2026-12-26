import { createHash } from 'node:crypto';
import {
  agentSpecOf,
  buildFallbackSetup,
  buildRetellSetup,
  checkFallbackSetup,
  checkRetellSetup,
  fallbackAgentSpecOf,
  RETELL_FALLBACK_TEMPLATE_VERSION,
  RETELL_TEMPLATE_VERSION,
} from '@fluvo/module-voice';
import type { AgentSpec, FallbackAgentSpec, RetellNode, RetellSharedSetup } from '@fluvo/schemas';
import { BENCH_RESTAURANT_NAME, menuNames } from './menu.js';

// Die Vorlage, die geprüft wird: dieselbe, die später veröffentlicht wird, gebaut vom selben Erzeuger. Hier steht nichts
// davon abgeschrieben, nur das erfundene Restaurant, für das sie gebaut wird. Ändert sich die Vorlage, prüft der nächste
// Lauf von selbst die neue.

// `.invalid` löst nie auf (RFC 6761): Ruft die KI ein Werkzeug ohne vorbereitete Antwort auf, geht der Aufruf ins Leere
// statt an einen echten Server.
const SERVER = 'https://pruefstand.invalid';
// Aus dem Bereich für erfundene Nummern; durchgestellt wird in der Simulation nie.
const TRANSFER_NUMBER = '+493023125100';

interface TemplateFacts {
  readonly version: number;
  readonly setup: RetellSharedSetup;
  // Regeln der Prüfliste, gegen die die Einrichtung verstößt. Leer heißt, sie dürfte veröffentlicht werden.
  readonly violations: readonly string[];
  // Nennt Vorlage und Inhalt eindeutig, für das Protokoll eines Laufs.
  readonly fingerprint: string;
  readonly agentModel: string;
  // Der erste Satz, wie ihn der Gast hört.
  readonly greeting: string;
  // Die freigegebene Antwort auf Fragen zum Datenschutz; der Notfall-Agent hat keine.
  readonly privacyAnswer: string;
  readonly startNodeId: string;
  // Knoten, in denen ein Gespräch ehrlich endet: ein Schlusssatz oder das Durchstellen.
  readonly endNodeIds: ReadonlySet<string>;
  readonly transferNodeIds: readonly string[];
  // Werkzeuge mit den Namen ihrer Angaben.
  readonly tools: ReadonlyMap<string, ReadonlySet<string>>;
  // Länge der Anweisungen, die das Sprachmodell höchstens auf einmal bekommt; daran hängt der Preis.
  readonly promptChars: number;
}
export interface OrderTemplate extends TemplateFacts {
  readonly role: 'order';
  readonly spec: AgentSpec;
}
export interface FallbackTemplate extends TemplateFacts {
  readonly role: 'fallback';
  readonly spec: FallbackAgentSpec;
}
export type BenchTemplate = OrderTemplate | FallbackTemplate;

const fingerprintOf = (setup: RetellSharedSetup): string =>
  createHash('sha256').update(JSON.stringify(setup)).digest('hex');

const spokenText = (text: string, variables: Readonly<Record<string, string>>): string =>
  text.replace(/\{\{\s*([^{}\s]+)\s*\}\}/gu, (_match, name: string) => variables[name] ?? '');

function argumentNames(parameters: Readonly<Record<string, unknown>>): string[] {
  const { properties } = parameters;
  return typeof properties === 'object' && properties !== null ? Object.keys(properties) : [];
}

function promptCharsOf({ flow }: RetellSharedSetup): number {
  const tools = new Map(
    (flow.tools ?? []).map((tool) => [tool.tool_id, JSON.stringify(tool).length]),
  );
  const own = (node: RetellNode): number =>
    JSON.stringify([node.instruction, node.edges, node.else_edge]).length +
    (node.tool_ids ?? []).reduce((sum, id) => sum + (tools.get(id) ?? 0), 0);
  return (flow.global_prompt ?? '').length + Math.max(...flow.nodes.map(own));
}

function factsOf(
  setup: RetellSharedSetup,
  version: number,
  violations: readonly string[],
): TemplateFacts {
  const { flow } = setup;
  const variables = flow.default_dynamic_variables ?? {};
  const start = flow.nodes.find((node) => node.id === flow.start_node_id);
  const idsOfType = (type: RetellNode['type']): string[] =>
    flow.nodes.filter((node) => node.type === type).map((node) => node.id);
  const transferNodeIds = idsOfType('transfer_call');
  return {
    version,
    setup,
    violations,
    fingerprint: fingerprintOf(setup),
    agentModel: flow.model_config.primary.model,
    greeting: spokenText(start?.instruction?.text ?? '', variables),
    privacyAnswer: variables['privacy_answer'] ?? '',
    startNodeId: flow.start_node_id,
    endNodeIds: new Set([...idsOfType('end'), ...transferNodeIds]),
    transferNodeIds,
    tools: new Map(
      (flow.tools ?? []).map((tool) => [tool.name, new Set(argumentNames(tool.parameters))]),
    ),
    promptChars: promptCharsOf(setup),
  };
}

export function orderTemplate(): OrderTemplate {
  const spec = agentSpecOf({
    role: 'order',
    restaurantName: BENCH_RESTAURANT_NAME,
    menuNames: menuNames(),
    templateVersion: RETELL_TEMPLATE_VERSION,
    serverBaseUrl: SERVER,
  });
  const setup = buildRetellSetup(spec);
  return {
    role: 'order',
    spec,
    ...factsOf(setup, RETELL_TEMPLATE_VERSION, checkRetellSetup(setup)),
  };
}

export function fallbackTemplate(): FallbackTemplate {
  const spec = fallbackAgentSpecOf({
    restaurantName: BENCH_RESTAURANT_NAME,
    privacyNotice: false,
    transferNumber: TRANSFER_NUMBER,
    templateVersion: RETELL_FALLBACK_TEMPLATE_VERSION,
    serverBaseUrl: SERVER,
  });
  const setup = buildFallbackSetup(spec);
  const expected = { restaurantName: spec.restaurant_name, transferNumber: spec.transfer_number };
  const violations = checkFallbackSetup(setup, expected);
  return {
    role: 'fallback',
    spec,
    ...factsOf(setup, RETELL_FALLBACK_TEMPLATE_VERSION, violations),
  };
}

export interface BenchTemplates {
  readonly order: OrderTemplate;
  readonly fallback: FallbackTemplate;
}
export const templates = (): BenchTemplates => ({
  order: orderTemplate(),
  fallback: fallbackTemplate(),
});

// Letzte Sperre vor dem Hochladen: Was der Prüfstand in der Hand hat, muss genau das sein, was der Erzeuger jetzt
// veröffentlichen würde. Sonst gälte das Ergebnis für etwas anderes. `undefined`: gleich.
export function templateDrift(template: BenchTemplate): 'version' | 'setup' | undefined {
  const published = template.role === 'order' ? orderTemplate() : fallbackTemplate();
  if (template.version !== published.version) return 'version';
  return fingerprintOf(template.setup) === published.fingerprint ? undefined : 'setup';
}
