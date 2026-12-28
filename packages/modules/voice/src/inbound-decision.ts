import type { LiveVoiceAgents } from '@fluvo/db';
import type { OpeningCheck, VoiceInboundDecision, VoiceUnavailableAction } from '@fluvo/schemas';

// Die Entscheidung vor dem Abheben (ADR 0067 §4a): rein, alle Zustaende hereingereicht; die Uhr steckt in der
// schon berechneten Oeffnungszeit (Regel 5).

export interface InboundState {
  // Sperrliste (K38): heute immer `false`.
  readonly blocked: boolean;
  readonly aiIntakeActive: boolean;
  readonly opening: OpeningCheck;
  readonly intakeDeviceReachable: boolean;
  // Wie viele Bestell-Anrufe das Restaurant gerade fuehrt, und die Hoechstzahl.
  readonly activeOrderCalls: number;
  readonly floodLimit: number;
  readonly unavailableAction: VoiceUnavailableAction;
  readonly agents: LiveVoiceAgents;
  readonly transferPhone: string | null;
}

type FallbackReason = Extract<VoiceInboundDecision, { kind: 'accept_fallback' }>['reason'];

// Durchstellen ueber den Notfall-Agenten in seiner veroeffentlichten Version. Leer, wenn es keinen gibt oder er nie
// veroeffentlicht wurde: Dann nimmt ab, was fest an der Nummer haengt.
export function acceptWithFallback(
  agents: LiveVoiceAgents,
  reason: FallbackReason,
): VoiceInboundDecision {
  const agent = agents.fallback;
  if (agent === null) return { kind: 'empty', reason: 'agent_missing' };
  if (agent.published_version === null) return { kind: 'empty', reason: 'agent_unpublished' };
  return {
    kind: 'accept_fallback',
    reason,
    agent_id: agent.agent_id,
    agent_version: agent.published_version,
  };
}

// Ab dieser Vorlagen-Version stellt der Bestell-Agent selbst an einen Menschen durch und braucht dafuer die zweite
// Nummer. Massgeblich ist die veroeffentlichte Fassung: Bis sie live ist, bleibt die Nummer beim Server (ADR 0067).
const TRANSFERS_SINCE_TEMPLATE_VERSION = 13;

// Annehmen mit dem Bestell-Agenten in seiner veroeffentlichten Version. Ohne eine hoerte der Gast womoeglich einen
// ungeprueften Entwurf; dann nimmt der Notfall-Agent an. Stellt seine Vorlage selbst durch, geht die zweite Nummer mit;
// ohne sie nimmt er dann nicht an.
export function acceptWithOrder(
  agents: LiveVoiceAgents,
  transferPhone: string | null,
): VoiceInboundDecision {
  const agent = agents.order;
  if (agent === null) return { kind: 'empty', reason: 'agent_missing' };
  if (agent.published_version === null) return acceptWithFallback(agents, 'agent_unpublished');
  const accepted = {
    kind: 'accept_order',
    reason: 'open',
    agent_id: agent.agent_id,
    agent_version: agent.published_version,
  } as const;
  if ((agent.published_template_version ?? 0) < TRANSFERS_SINCE_TEMPLATE_VERSION)
    return { ...accepted, variables: { quote_id: '' } };
  if (transferPhone === null) return { kind: 'empty', reason: 'transfer_phone_missing' };
  return { ...accepted, variables: { quote_id: '', transfer_number: transferPhone } };
}

// Was in fester Reihenfolge gegen die Annahme durch den Bestell-Agenten spricht. `reject` lehnt ab, `fallback` stellt
// ueber den Notfall-Agenten durch, `order` nimmt die Bestellung auf.
type Intended =
  | { readonly type: 'reject'; readonly reason: 'ai_inactive' | 'closed' }
  | {
      readonly type: 'fallback';
      readonly reason: 'ai_inactive' | 'closed' | 'intake_device_unreachable' | 'flood_limit';
    }
  | { readonly type: 'order' };

function intendedOutcome(state: InboundState): Intended {
  // KI aus/nicht gebucht und ausserhalb der Oeffnungszeit lassen sich an einer Stelle auf „ablehnen“ umstellen (Q15,
  // Q83 offen); ohne Umstellung stellt der Notfall-Agent durch.
  if (!state.aiIntakeActive) {
    return state.unavailableAction === 'reject'
      ? { type: 'reject', reason: 'ai_inactive' }
      : { type: 'fallback', reason: 'ai_inactive' };
  }
  if (state.opening.outcome !== 'open') {
    return state.unavailableAction === 'reject'
      ? { type: 'reject', reason: 'closed' }
      : { type: 'fallback', reason: 'closed' };
  }
  // Stummes Tablet und Ueberlast gehen immer an den Notfall-Agenten, auch wenn auf „ablehnen“ umgestellt ist: Gaeste,
  // die bestellen wollen, landen nie im Leeren ([FEST 21]).
  if (!state.intakeDeviceReachable)
    return { type: 'fallback', reason: 'intake_device_unreachable' };
  if (state.activeOrderCalls >= state.floodLimit)
    return { type: 'fallback', reason: 'flood_limit' };
  return { type: 'order' };
}

// Nimmt die KI nur deshalb nicht an, weil kein Annahme-Tablet erreichbar ist? Der Grund der Entscheidung sagt es nicht
// immer: Fehlt dazu die zweite Nummer oder der Notfall-Agent, nennt sie das.
export function isPausedByDevice(state: InboundState): boolean {
  if (state.blocked) return false;
  const outcome = intendedOutcome(state);
  return outcome.type === 'fallback' && outcome.reason === 'intake_device_unreachable';
}

export function decideInbound(state: InboundState): VoiceInboundDecision {
  // Eine gesperrte Nummer (K38, heute immer false) wird vor allem anderen abgelehnt, ohne Agent und ohne zweite Nummer.
  if (state.blocked) return { kind: 'reject', reason: 'blocked' };

  const outcome = intendedOutcome(state);
  if (outcome.type === 'reject') return { kind: 'reject', reason: outcome.reason };

  // Jede Annahme braucht die zweite Nummer: Ohne sie stellt auch der Notfall-Agent nirgends hin durch.
  if (state.transferPhone === null) return { kind: 'empty', reason: 'transfer_phone_missing' };

  return outcome.type === 'fallback'
    ? acceptWithFallback(state.agents, outcome.reason)
    : acceptWithOrder(state.agents, state.transferPhone);
}
