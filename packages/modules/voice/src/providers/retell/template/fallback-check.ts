import {
  RETELL_FALLBACK_GREETING_PREFIX,
  RETELL_FALLBACK_GREETING_SUFFIX,
  RETELL_FALLBACK_TRANSFER_FAILED,
  type RetellNode,
  type RetellSharedSetup,
} from '@fluvo/schemas';
import {
  freeOfPhoneNumbers,
  freeOfTestValues,
  PRIVACY_NOTICE_TEXT,
  SHARED_RULES,
  startNodeOf,
  stringsOf,
} from './check-shared.js';

// Prüfliste der Einrichtung des Notfall-Agenten (texte.md S16 „Gleicher Abgleich", funktionen.md §2): die verletzten
// Regeln in fester Reihenfolge, jede höchstens einmal; leer heißt bestanden. Nennt nur Regeln, nie Werte.
//
// Was auch für den Bestell-Agenten gilt, steht einmal in `check-shared.ts`. Eigen ist nur: genau ein Durchstell-Knoten
// mit genau der hereingereichten zweiten Nummer (`transfer_number_fixed`); die Regel `phone_number` schaut dabei überall
// außer in diesem Knoten, denn dort steht die Nummer mit Absicht. Die Prüfliste des Bestell-Agenten bleibt davon
// unberührt geschlossen.

// Name und zweite Nummer kommen aus der Beschreibung des Agenten herein. Der Name steht fest im Text der Ansage und kann
// selbst Punkte tragen („Dr. …“, „Nr. 1“): Wo er endet, ließe sich dem Satz nicht ansehen.
export interface FallbackSetupExpectation {
  readonly restaurantName: string;
  readonly transferNumber: string;
}

// Leitplanke R6 für den Notfall-Agenten: 2 Minuten.
const MAX_CALL_DURATION_MS = 120_000;

function transferNodesOf(flow: RetellSharedSetup['flow']): RetellNode[] {
  return flow.nodes.filter((node) => node.type === 'transfer_call');
}

// Was in S16 zwischen dem Namen und der festen Ankündigung steht: der Datenschutzhinweis oder nichts. `undefined`, wenn
// der Satz nicht die Form von S16 mit genau diesem Namen hat.
function noticeInGreeting(text: string, restaurantName: string): string | undefined {
  const opening = `${RETELL_FALLBACK_GREETING_PREFIX}${restaurantName}. `;
  const closing = RETELL_FALLBACK_GREETING_SUFFIX;
  return text.startsWith(opening) &&
    text.endsWith(closing) &&
    text.length >= opening.length + closing.length
    ? text.slice(opening.length, text.length - closing.length)
    : undefined;
}

type FallbackCheck = (setup: RetellSharedSetup, expected: FallbackSetupExpectation) => boolean;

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
  'end_speaks',
  'max_call_duration',
  'webhook',
] as const;

const RULES: Readonly<Record<(typeof FALLBACK_SETUP_RULES)[number], FallbackCheck>> = {
  ...SHARED_RULES,
  greeting: ({ flow, agent }, { restaurantName }) => {
    const start = startNodeOf(flow);
    return (
      flow.start_speaker === 'agent' &&
      start?.type === 'conversation' &&
      start.instruction?.type === 'static_text' &&
      !('begin_message' in agent) &&
      noticeInGreeting(start.instruction.text, restaurantName) !== undefined &&
      // Der Name steht fest im Text, nie als Variable: Bei Serverausfall käme kein Wert an.
      !restaurantName.includes('{{') &&
      !restaurantName.includes('}}')
    );
  },
  test_value: (setup) => freeOfTestValues(stringsOf(setup)),
  // Leer oder genau S27 mit einem Restaurantnamen und dem Leerzeichen danach.
  privacy_notice: ({ flow }, { restaurantName }) => {
    const notice = noticeInGreeting(startNodeOf(flow)?.instruction?.text ?? '', restaurantName);
    return notice === undefined || notice === '' || PRIVACY_NOTICE_TEXT.test(notice);
  },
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
  phone_number: ({ flow, agent }) =>
    freeOfPhoneNumbers(
      stringsOf({
        flow: { ...flow, nodes: flow.nodes.filter((node) => node.type !== 'transfer_call') },
        agent,
      }),
    ),
  no_tools: ({ flow }) =>
    (flow.tools ?? []).length === 0 &&
    flow.nodes.every(
      (node) =>
        node.type !== 'function' &&
        node.type !== 'code' &&
        node.tool_id === undefined &&
        (node.tool_ids ?? []).length === 0,
    ),
  // Es gibt ein Ende, und jedes spricht S15 als festen Text: Ohne die Einstellung legt Retell sofort auf, ohne festen Text
  // formuliert das Sprachmodell.
  end_speaks: ({ flow }) => {
    const ends = flow.nodes.filter((node) => node.type === 'end');
    return (
      ends.length > 0 &&
      ends.every(
        (node) =>
          node.speak_during_execution === true &&
          node.instruction?.type === 'static_text' &&
          node.instruction.text === RETELL_FALLBACK_TRANSFER_FAILED,
      )
    );
  },
  max_call_duration: ({ agent }) => agent.max_call_duration_ms <= MAX_CALL_DURATION_MS,
};

export function checkFallbackSetup(
  setup: RetellSharedSetup,
  expected: FallbackSetupExpectation,
): readonly string[] {
  return FALLBACK_SETUP_RULES.filter((rule) => !RULES[rule](setup, expected));
}
