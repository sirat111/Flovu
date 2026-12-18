import type {
  OpeningCheck,
  VoiceInboundDecision,
  VoiceInboundVariables,
  VoiceUnavailableAction,
} from '@fluvo/schemas';

// Die Entscheidung vor dem Abheben (funktionen.md §2): rein, alle Zustaende hereingereicht; die Uhr steckt in der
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
  readonly agents: { readonly order: string | null; readonly fallback: string | null };
  readonly transferPhone: string | null;
  readonly callerNumberKnown: boolean;
  readonly paymentText: string;
  readonly orderTypesNow: string;
}

// Die Variablen fuer den Bestell-Agenten; nie die Rufnummer selbst, nur ob eine kam. Geteilt mit der Route, die bei
// einem wiederholten Webhook dieselbe Antwort neu aufbaut.
export function inboundVariables(state: InboundState): VoiceInboundVariables {
  return {
    caller_number_known: state.callerNumberKnown ? 'ja' : 'nein',
    payment_text: state.paymentText,
    transfer_number: state.transferPhone ?? '',
    open_until: state.opening.outcome === 'open' ? state.opening.open_until : '',
    order_types_now: state.orderTypesNow,
    quote_id: '',
  };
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

export function decideInbound(state: InboundState): VoiceInboundDecision {
  // Eine gesperrte Nummer (K38, heute immer false) wird vor allem anderen abgelehnt, ohne Agent und ohne zweite Nummer.
  if (state.blocked) return { kind: 'reject', reason: 'blocked' };

  const outcome = intendedOutcome(state);
  if (outcome.type === 'reject') return { kind: 'reject', reason: outcome.reason };

  // Jede Annahme braucht die zweite Nummer (sie steht in den Variablen bzw. liegt beim Notfall-Agenten).
  if (state.transferPhone === null) return { kind: 'empty', reason: 'transfer_phone_missing' };

  if (outcome.type === 'fallback') {
    if (state.agents.fallback === null) return { kind: 'empty', reason: 'agent_missing' };
    return { kind: 'accept_fallback', reason: outcome.reason, agent_id: state.agents.fallback };
  }
  if (state.agents.order === null) return { kind: 'empty', reason: 'agent_missing' };
  return {
    kind: 'accept_order',
    reason: 'open',
    agent_id: state.agents.order,
    variables: inboundVariables(state),
  };
}
