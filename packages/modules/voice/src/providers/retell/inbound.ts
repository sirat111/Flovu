import {
  RetellInboundSchema,
  type VoiceInboundDecision,
  type VoiceInboundReading,
} from '@fluvo/schemas';

// Die Frage von Retell vor dem Abheben (`call_inbound`) in die neutrale Form und die Entscheidung zurueck in die
// Antwort, die Retell erwartet. Gelesen werden nur Anruf-ID und Agent-ID, nichts vom Anrufer (Regel 8);
// `custom_sip_headers` nie — sie koennen die unterdrueckte Nummer tragen.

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
    },
  };
}

// Mit der Version steht fest, welche Fassung der Gast hoert: Welche Retell ohne sie naehme, sagt dessen Doku nicht; ein
// offener Entwurf oder eine fremd veroeffentlichte Version soll es nie sein.
export function retellInboundResponse(decision: VoiceInboundDecision): string {
  switch (decision.kind) {
    case 'accept_order':
      return JSON.stringify({
        call_inbound: {
          override_agent_id: decision.agent_id,
          override_agent_version: decision.agent_version,
          dynamic_variables: decision.variables,
        },
      });
    case 'accept_fallback':
      return JSON.stringify({
        call_inbound: {
          override_agent_id: decision.agent_id,
          override_agent_version: decision.agent_version,
        },
      });
    case 'reject':
      return '{"call_inbound":{"reject":true}}';
    case 'empty':
      return '{"call_inbound":{}}';
  }
}
