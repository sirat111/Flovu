import {
  buildRetellSetup,
  readRetellInboundCall,
  retellInboundResponse,
} from '@fluvo/module-voice';
import type { VoiceInboundDecision } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { specWith } from './helpers/retell-setup.js';

// Die Frage von Retell vor dem Abheben (`call_inbound`) und die Antwort darauf. Gelesen werden nur Anruf-ID und
// Agent-ID, nie eine Nummer oder `custom_sip_headers`. Geantwortet wird mit Agent und Version (`override_agent_id`,
// `override_agent_version`), nie mit `agent_override`, und nur mit Variablen, die die Vorlage benutzt. Erfundene IDs
// und Nummern.

const CALL_ID = 'call_unecht_vor_dem_abheben';
const AGENT_ID = 'agent_unecht_notfall_an_der_nummer';
const CALLER = '+493023125042';
const HIDDEN_CALLER = '+493023125044';
const RESTAURANT_NUMBER = '+493023125043';

function inbound(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    event: 'call_inbound',
    call_inbound: {
      call_id: CALL_ID,
      agent_id: AGENT_ID,
      agent_version: 3,
      from_number: CALLER,
      to_number: RESTAURANT_NUMBER,
      ...fields,
    },
  };
}

const HIDDEN_HEADERS = {
  'P-Asserted-Identity': `<sip:${HIDDEN_CALLER}@sip.example.invalid>`,
  'X-Unecht-Marker': 'SIP-KOPFZEILE-7Q3Z',
};

function spellings(phone: string): readonly string[] {
  const digits = phone.slice(1);
  return [phone, digits, `0${digits.slice(2)}`, digits.slice(-7)];
}

describe('readRetellInboundCall', () => {
  it('reads call id and agent id, nothing else', () => {
    expect(readRetellInboundCall(inbound())).toEqual({
      ok: true,
      call: { provider: 'retell', provider_call_id: CALL_ID, provider_agent_id: AGENT_ID },
    });
  });

  it('a call without a caller number is read the same', () => {
    for (const from of [undefined, '', 'anonymous']) {
      expect(readRetellInboundCall(inbound({ from_number: from }))).toEqual(
        readRetellInboundCall(inbound()),
      );
    }
  });

  it('the reading carries no phone number and nothing of the SIP headers', () => {
    const read = readRetellInboundCall(inbound({ custom_sip_headers: HIDDEN_HEADERS }));
    expect(read.ok).toBe(true);
    const text = JSON.stringify(read);
    for (const phone of [CALLER, HIDDEN_CALLER, RESTAURANT_NUMBER]) {
      for (const spelling of spellings(phone)) expect(text).not.toContain(spelling);
    }
    expect(text).not.toContain('SIP-KOPFZEILE');
    expect(text).not.toContain('sip.example');
  });

  it('without an agent at the number the agent id is null', () => {
    const body = inbound();
    const call = body['call_inbound'];
    if (typeof call === 'object' && call !== null) Reflect.deleteProperty(call, 'agent_id');
    expect(readRetellInboundCall(body)).toMatchObject({
      ok: true,
      call: { provider_agent_id: null },
    });
  });

  it('rejects another event, a missing call and ids outside the provider format', () => {
    for (const body of [
      { ...inbound(), event: 'call_started' },
      { event: 'call_inbound' },
      inbound({ call_id: 'mit leerzeichen' }),
      inbound({ call_id: undefined }),
      inbound({ agent_id: "x' or '1'='1" }),
      null,
      'call_inbound',
    ]) {
      expect(readRetellInboundCall(body)).toEqual({ ok: false, reason: 'malformed' });
    }
  });
});

describe('retellInboundResponse', () => {
  const RESTAURANT_SECOND_NUMBER = '+493023125077';
  const ACCEPT_ORDER: VoiceInboundDecision = {
    kind: 'accept_order',
    reason: 'open',
    agent_id: 'agent_unecht_bestellung',
    agent_version: 4,
    variables: { quote_id: '', transfer_number: RESTAURANT_SECOND_NUMBER },
  };

  it('accepting with the order agent names it with its version and passes the variables', () => {
    const raw = retellInboundResponse(ACCEPT_ORDER);
    expect(JSON.parse(raw)).toEqual({
      call_inbound: {
        override_agent_id: 'agent_unecht_bestellung',
        override_agent_version: 4,
        dynamic_variables: { quote_id: '', transfer_number: RESTAURANT_SECOND_NUMBER },
      },
    });
    expect(raw).not.toContain('agent_override');
  });

  it('without a second number the answer has no such field, not an empty one', () => {
    const raw = retellInboundResponse({ ...ACCEPT_ORDER, variables: { quote_id: '' } });
    expect(JSON.parse(raw)).toEqual({
      call_inbound: {
        override_agent_id: 'agent_unecht_bestellung',
        override_agent_version: 4,
        dynamic_variables: { quote_id: '' },
      },
    });
  });

  it('every variable sent before the pickup is used by the template', () => {
    const sent = JSON.parse(retellInboundResponse(ACCEPT_ORDER)) as {
      call_inbound: { dynamic_variables: Record<string, string> };
    };
    const { default_dynamic_variables: defaults, ...flow } = buildRetellSetup(specWith()).flow;
    expect(defaults).toBeDefined();
    const used = new Set(
      [...JSON.stringify(flow).matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((match) => match[1]),
    );
    expect(used.size).toBeGreaterThan(0);
    expect(
      Object.keys(sent.call_inbound.dynamic_variables).filter((name) => !used.has(name)),
    ).toEqual([]);
  });

  it('the same decision gives the same bytes', () => {
    expect(retellInboundResponse(ACCEPT_ORDER)).toBe(retellInboundResponse(ACCEPT_ORDER));
  });

  it('accepting with the fallback agent names only the agent and its version, also version 0', () => {
    const raw = retellInboundResponse({
      kind: 'accept_fallback',
      reason: 'flood_limit',
      agent_id: 'agent_unecht_notfall',
      agent_version: 0,
    });
    expect(JSON.parse(raw)).toEqual({
      call_inbound: { override_agent_id: 'agent_unecht_notfall', override_agent_version: 0 },
    });
    expect(raw).not.toContain('agent_override');
  });

  it('a rejection is only the reject flag', () => {
    for (const reason of ['blocked', 'ai_inactive', 'closed'] as const) {
      expect(retellInboundResponse({ kind: 'reject', reason })).toBe(
        '{"call_inbound":{"reject":true}}',
      );
    }
  });

  it('an empty answer is an empty call_inbound', () => {
    for (const reason of [
      'transfer_phone_missing',
      'agent_missing',
      'agent_unpublished',
    ] as const) {
      expect(retellInboundResponse({ kind: 'empty', reason })).toBe('{"call_inbound":{}}');
    }
  });
});
