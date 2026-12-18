import {
  RETELL_EVENTS_PATH,
  RETELL_FALLBACK_GREETING_PREFIX,
  RETELL_FALLBACK_GREETING_SUFFIX,
  RETELL_PRIVACY_TEXT,
  RETELL_SETUP_LIMITS,
  type RetellFlow,
  type RetellNode,
  type RetellSetup,
} from '@fluvo/schemas';
import { contactMemoryOff, stringsOf } from './check-shared.js';

// Prüfliste der Einrichtung des Notfall-Agenten (texte.md S16 „Gleicher Abgleich", funktionen.md §2): die verletzten
// Regeln in fester Reihenfolge, jede höchstens einmal; leer heißt bestanden. Nennt nur Regeln, nie Werte. Die zweite
// Nummer kommt herein, damit die Prüfung weiß, welche Nummer im Durchstell-Knoten stehen muss; außerhalb dieses Knotens
// bleibt jede Rufnummer verboten.
//
// Neu gegenüber dem Bestell-Agenten: genau ein Durchstell-Knoten mit genau dieser Nummer (`transfer_number_fixed`); die
// Regel `phone_number` schaut dabei überall außer im Durchstell-Knoten, denn dort steht die Nummer mit Absicht. Die
// Prüfliste des Bestell-Agenten bleibt davon unberührt geschlossen.

export interface FallbackSetupExpectation {
  readonly transferNumber: string;
}

const LIMITS = RETELL_SETUP_LIMITS;
// Leitplanke R6 für den Notfall-Agenten: 2 Minuten.
const MAX_CALL_DURATION_MS = 120_000;

// Werte des Prüfstands, die in keiner echten Einrichtung stehen dürfen (texte.md §6).
const STUDIO_TEST_VALUES: readonly string[] = [
  'Pizzeria Testa',
  'Testkund',
  'Teststraße',
  'stub.invalid',
];

// Eine Rufnummer, gleich wie in der Prüfliste des Bestell-Agenten.
const PHONE = /(?:\+|\b0)\d(?:[ /()-]{0,3}\d){5,}/;

// Der S27-Hinweis mit einem beliebigen eingesetzten Namen und dem Leerzeichen, mit dem er in S16 steht.
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PRIVACY_PATTERN = RETELL_PRIVACY_TEXT.split('{{restaurant_name}}')
  .map(escaped)
  .join('[^\\n]+');
const PRIVACY_NOTICE_TEXT = new RegExp(`^${PRIVACY_PATTERN} $`);

function urlOf(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

// Eine feste Adresse des Servers: https, ohne Zugangsdaten, Abfrage, Anker und Platzhalter, mit genau diesem Pfad.
function isPlainServerUrl(value: string, path: string): boolean {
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

function startNodeOf(flow: RetellFlow): RetellNode | undefined {
  return flow.nodes.find((node) => node.id === flow.start_node_id);
}

function transferNodesOf(flow: RetellFlow): RetellNode[] {
  return flow.nodes.filter((node) => node.type === 'transfer_call');
}

// S16 in seine Stücke zerlegen: Name (zwischen dem festen Anfang und dem ersten „. ") und Datenschutzhinweis (zwischen
// dem Namen und der festen Ankündigung). `undefined`, wenn der Satz nicht die Form von S16 hat.
function greetingParts(
  text: string,
): { readonly name: string; readonly notice: string } | undefined {
  if (
    !text.startsWith(RETELL_FALLBACK_GREETING_PREFIX) ||
    !text.endsWith(RETELL_FALLBACK_GREETING_SUFFIX)
  ) {
    return undefined;
  }
  const middle = text.slice(
    RETELL_FALLBACK_GREETING_PREFIX.length,
    text.length - RETELL_FALLBACK_GREETING_SUFFIX.length,
  );
  const sep = middle.indexOf('. ');
  if (sep < 0) return undefined;
  return { name: middle.slice(0, sep), notice: middle.slice(sep + 2) };
}

type Check = (setup: RetellSetup, expected: FallbackSetupExpectation) => boolean;

const RULES: Readonly<Record<string, Check>> = {
  greeting: ({ flow, agent }) => {
    const start = startNodeOf(flow);
    if (
      flow.start_speaker !== 'agent' ||
      start?.type !== 'conversation' ||
      start.instruction?.type !== 'static_text' ||
      'begin_message' in agent
    ) {
      return false;
    }
    const parts = greetingParts(start.instruction.text);
    // Der Name steht fest im Text, nie als Variable: Bei Serverausfall käme kein Wert an.
    return parts !== undefined && !parts.name.includes('{{') && !parts.name.includes('}}');
  },
  greeting_interruption: ({ flow }) => startNodeOf(flow)?.interruption_sensitivity === 0,
  flex_mode: ({ flow }) => flow.flex_mode !== true,
  data_storage: ({ agent }) =>
    agent.data_storage_setting === LIMITS.dataStorageSetting &&
    agent.data_storage_retention_days <= LIMITS.dataStorageRetentionDays,
  // Gleich wie beim Bestell-Agenten: kein Kontaktgedächtnis, keine Sperrlisten-Erkennung. Schaltet es jemand bei Retell
  // ein, bemerkte der Abgleich es sonst nicht.
  contact_memory: (setup) => contactMemoryOff(setup),
  test_value: (setup) =>
    !stringsOf(setup).some((s) => STUDIO_TEST_VALUES.some((value) => s.includes(value))),
  // Leer oder genau S27 mit einem Restaurantnamen und dem Leerzeichen danach.
  privacy_notice: ({ flow }) => {
    const parts = greetingParts(startNodeOf(flow)?.instruction?.text ?? '');
    if (parts === undefined) return true;
    return parts.notice === '' || PRIVACY_NOTICE_TEXT.test(parts.notice);
  },
  transfer_mode: ({ flow }) =>
    transferNodesOf(flow).every(
      (node) =>
        node.transfer_option?.type === 'cold_transfer' &&
        node.transfer_option.cold_transfer_mode === 'sip_refer',
    ),
  // Genau ein Durchstell-Knoten, mit genau der hereingereichten Nummer als feste Nummer.
  transfer_number_fixed: ({ flow }, expected) => {
    const nodes = transferNodesOf(flow);
    const only = nodes[0];
    return (
      nodes.length === 1 &&
      only?.transfer_destination?.type === 'predefined' &&
      only.transfer_destination.number === expected.transferNumber
    );
  },
  // Keine Rufnummer irgendwo außerhalb des Durchstell-Knotens.
  phone_number: ({ flow, agent }) => {
    const outside = {
      flow: { ...flow, nodes: flow.nodes.filter((node) => node.type !== 'transfer_call') },
      agent,
    };
    return !stringsOf(outside).some((s) => PHONE.test(s));
  },
  no_tools: ({ flow }) =>
    flow.tools.length === 0 &&
    flow.nodes.every(
      (node) =>
        node.type !== 'function' &&
        node.type !== 'code' &&
        node.tool_id === undefined &&
        (node.tool_ids ?? []).length === 0,
    ),
  max_call_duration: ({ agent }) => agent.max_call_duration_ms <= MAX_CALL_DURATION_MS,
  webhook: ({ agent }) =>
    agent.webhook_events.length === 1 &&
    agent.webhook_events[0] === 'call_ended' &&
    isPlainServerUrl(agent.webhook_url, RETELL_EVENTS_PATH) &&
    (agent.post_call_analysis_data ?? []).length === 0,
};

export const FALLBACK_SETUP_RULES = [
  'greeting',
  'greeting_interruption',
  'flex_mode',
  'data_storage',
  'contact_memory',
  'test_value',
  'privacy_notice',
  'transfer_mode',
  'transfer_number_fixed',
  'phone_number',
  'no_tools',
  'max_call_duration',
  'webhook',
] as const;

export function checkFallbackSetup(
  setup: RetellSetup,
  expected: FallbackSetupExpectation,
): readonly string[] {
  return FALLBACK_SETUP_RULES.filter((rule) => !RULES[rule]?.(setup, expected));
}
