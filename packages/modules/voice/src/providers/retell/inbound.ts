import {
  RetellInboundSchema,
  type VoiceInboundDecision,
  type VoiceInboundReading,
} from '@fluvo/schemas';

// Die Frage von Retell vor dem Abheben (`call_inbound`) in die neutrale Form und die Entscheidung zurueck in die
// Antwort, die Retell erwartet. Gelesen werden nur Anruf-ID, Agent-ID und ob eine Nummer uebermittelt wurde;
// `custom_sip_headers` nie — sie koennen die unterdrueckte Nummer tragen. Vom Anrufer bleibt nur „ja“/„nein“ (Regel 8).

// Eine unterdrueckte, leere oder als „anonym“ gemeldete Nummer zaehlt wie keine. Der Wert selbst wird nie uebernommen,
// nur der Wahrheitswert.
function callerNumberKnown(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const value = raw.trim().toLowerCase();
  return value !== '' && value !== 'anonymous' && value !== 'unknown' && value !== 'restricted';
}

export function readRetellInboundCall(body: unknown): VoiceInboundReading {
  const parsed = RetellInboundSchema.safeParse(body);
  if (!parsed.success) return { ok: false, reason: 'malformed' };
  const call = parsed.data.call_inbound;
  return {
    ok: true,
    call: {
      provider: 'retell',
      provider_call_id: call.call_id,
      provider_agent_id: call.agent_id ?? null,
      caller_number_known: callerNumberKnown(call.from_number),
    },
  };
}

export function retellInboundResponse(decision: VoiceInboundDecision): string {
  switch (decision.kind) {
    case 'accept_order':
      return JSON.stringify({
        call_inbound: {
          override_agent_id: decision.agent_id,
          dynamic_variables: decision.variables,
        },
      });
    case 'accept_fallback':
      return JSON.stringify({ call_inbound: { override_agent_id: decision.agent_id } });
    case 'reject':
      return '{"call_inbound":{"reject":true}}';
    case 'empty':
      return '{"call_inbound":{}}';
  }
}
