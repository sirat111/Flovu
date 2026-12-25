import {
  callerPhoneOf,
  createRetellProvider,
  parseRetellFunctionCall,
  readRetellCallEvent,
} from '@fluvo/module-voice';
import type { VoiceCallEvent } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Retell-Bodies in die neutralen Formen. Nur die benoetigten Felder kommen durch; Rufnummern, Transkript,
// `transcript_object` und `metadata` fallen weg. Die Rufnummer des Anrufers liest allein `callerPhoneOf`, aus dem
// signierten Anruf, nie aus den Argumenten der KI. Erfundene IDs, Nummern aus dem Bereich `+49 30 23125 0xx`.

const CALL_ID = 'call_unecht_parse_1';
const AGENT_ID = 'agent_unecht_parse_1';
const PHONE = '+493023125042';
const OTHER_PHONE = '+493023125043';
const MARKER = 'ERFUNDENES-TRANSKRIPT-7Q3Z';
const START_MS = Date.parse('2026-12-01T10:00:00.000Z');
const END_MS = START_MS + 754_000;

function phoneCall(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    call_id: CALL_ID,
    agent_id: AGENT_ID,
    agent_version: 3,
    call_type: 'phone_call',
    from_number: PHONE,
    to_number: OTHER_PHONE,
    start_timestamp: START_MS,
    transcript: `Anrufer: ${MARKER} meine Nummer ist ${PHONE}`,
    transcript_object: [{ role: 'user', content: MARKER }],
    metadata: { note: MARKER, phone: PHONE },
    retell_llm_dynamic_variables: { user_number: PHONE },
    ...extra,
  };
}

function expectNoPersonalData(value: unknown): void {
  const text = JSON.stringify(value);
  expect(text).not.toContain(MARKER);
  expect(text).not.toContain('23125042');
  expect(text).not.toContain('23125043');
}

// Das gelesene Ereignis oder `undefined`, wenn `readRetellCallEvent` es als unbrauchbar ablehnt.
function parseRetellCallEvent(body: unknown): VoiceCallEvent | undefined {
  const read = readRetellCallEvent(body);
  return read.ok ? read.event : undefined;
}

describe('readRetellCallEvent: the event', () => {
  it('reads call_started with ids and start, without phone numbers, transcript or metadata', () => {
    const event = parseRetellCallEvent({ event: 'call_started', call: phoneCall() });
    expect(event).toEqual({
      kind: 'call_started',
      provider: 'retell',
      provider_call_id: CALL_ID,
      provider_agent_id: AGENT_ID,
      started_at: new Date(START_MS),
    });
    expectNoPersonalData(event);
  });

  it('reads call_ended with start, end and the duration from duration_ms in whole seconds', () => {
    const event = parseRetellCallEvent({
      event: 'call_ended',
      call: phoneCall({
        end_timestamp: END_MS,
        duration_ms: 754_000,
        disconnection_reason: 'user_hangup',
      }),
    });
    expect(event).toEqual({
      kind: 'call_ended',
      provider: 'retell',
      provider_call_id: CALL_ID,
      provider_agent_id: AGENT_ID,
      started_at: new Date(START_MS),
      ended_at: new Date(END_MS),
      duration_seconds: 754,
      end_reason: { kind: 'normal', code: 'caller_hangup' },
    });
    expectNoPersonalData(event);
  });

  it('takes end minus start as the duration when duration_ms is missing', () => {
    const event = parseRetellCallEvent({
      event: 'call_ended',
      call: phoneCall({ end_timestamp: START_MS + 61_000 }),
    });
    expect(event).toMatchObject({ kind: 'call_ended', duration_seconds: 61 });
  });

  it('reads call_ended without any start, with the duration from duration_ms', () => {
    const call = phoneCall({ end_timestamp: END_MS, duration_ms: 754_000 });
    delete call['start_timestamp'];
    expect(parseRetellCallEvent({ event: 'call_ended', call })).toEqual({
      kind: 'call_ended',
      provider: 'retell',
      provider_call_id: CALL_ID,
      provider_agent_id: AGENT_ID,
      started_at: null,
      ended_at: new Date(END_MS),
      duration_seconds: 754,
      end_reason: { kind: 'other', code: 'unknown' },
    });
  });

  it('rejects call_ended with neither a start nor duration_ms, as its duration is unknown', () => {
    const call = phoneCall({ end_timestamp: END_MS });
    delete call['start_timestamp'];
    expect(parseRetellCallEvent({ event: 'call_ended', call })).toBeUndefined();
  });

  it('rounds a started second up, from duration_ms and from end minus start', () => {
    expect(
      parseRetellCallEvent({
        event: 'call_ended',
        call: phoneCall({ end_timestamp: END_MS, duration_ms: 754_001 }),
      }),
    ).toMatchObject({ duration_seconds: 755 });
    expect(
      parseRetellCallEvent({
        event: 'call_ended',
        call: phoneCall({ end_timestamp: START_MS + 60_400 }),
      }),
    ).toMatchObject({ duration_seconds: 61 });
    expect(
      parseRetellCallEvent({
        event: 'call_ended',
        call: phoneCall({ end_timestamp: START_MS, duration_ms: 0 }),
      }),
    ).toMatchObject({ duration_seconds: 0 });
  });

  it('reads a web call, which carries no phone numbers at all', () => {
    const call = phoneCall({ call_type: 'web_call' });
    delete call['from_number'];
    delete call['to_number'];
    delete call['retell_llm_dynamic_variables'];
    expect(parseRetellCallEvent({ event: 'call_started', call })).toMatchObject({
      kind: 'call_started',
      provider_call_id: CALL_ID,
    });
  });

  it('treats every other event as ignored', () => {
    for (const name of ['call_analyzed', 'transcript_updated', 'unbekannt']) {
      expect(parseRetellCallEvent({ event: name, call: phoneCall() })).toEqual({ kind: 'ignored' });
    }
  });

  it('rejects a body without the expected shape', () => {
    const bodies: unknown[] = [
      null,
      'call_started',
      [],
      {},
      { event: 'call_started' },
      { event: 42, call: phoneCall() },
      { event: 'call_started', call: phoneCall({ call_id: undefined }) },
      { event: 'call_started', call: phoneCall({ agent_id: 'agent mit leerzeichen' }) },
      { event: 'call_started', call: phoneCall({ call_id: 'x'.repeat(129) }) },
      { event: 'call_started', call: phoneCall({ start_timestamp: 'gestern' }) },
      { event: 'call_started', call: phoneCall({ start_timestamp: undefined }) },
      { event: 'call_ended', call: phoneCall() },
      { event: 'call_ended', call: phoneCall({ end_timestamp: START_MS - 1 }) },
      { event: 'call_ended', call: phoneCall({ end_timestamp: END_MS, duration_ms: -1 }) },
    ];
    for (const body of bodies) {
      expect(parseRetellCallEvent(body)).toBeUndefined();
    }
  });
});

describe('parseRetellFunctionCall', () => {
  it('reads name, args, ids and the caller number from the signed call', () => {
    const call = parseRetellFunctionCall({
      name: 'check_menu_item',
      args: { query: 'Pizza Telefon' },
      call: phoneCall(),
    });
    expect(call).toEqual({
      provider: 'retell',
      provider_call_id: CALL_ID,
      provider_agent_id: AGENT_ID,
      name: 'check_menu_item',
      args: { query: 'Pizza Telefon' },
      caller_phone: PHONE,
    });
    expect(JSON.stringify(call)).not.toContain(MARKER);
  });

  it('never takes the caller number from the arguments', () => {
    const call = phoneCall({ call_type: 'web_call' });
    delete call['from_number'];
    delete call['retell_llm_dynamic_variables'];
    const parsed = parseRetellFunctionCall({
      name: 'get_customer_by_phone',
      args: { phone: PHONE, from_number: PHONE, user_number: PHONE },
      call,
    });
    expect(parsed?.caller_phone).toBeNull();
  });

  it('passes unchecked arguments through for the handler to check', () => {
    const parsed = parseRetellFunctionCall({
      name: 'quote_order',
      args: 'kein Objekt',
      call: phoneCall(),
    });
    expect(parsed?.args).toBe('kein Objekt');
  });

  it('rejects a body without the expected shape', () => {
    const bodies: unknown[] = [
      null,
      {},
      { name: 'check_menu_item', args: {} },
      { name: 'check_menu_item', args: {}, call: {} },
      { name: '', args: {}, call: phoneCall() },
      { name: 42, args: {}, call: phoneCall() },
      { args: {}, call: phoneCall() },
      { name: 'check_menu_item', args: {}, call: phoneCall({ agent_id: 'agent%' }) },
    ];
    for (const body of bodies) {
      expect(parseRetellFunctionCall(body)).toBeUndefined();
    }
  });
});

describe('callerPhoneOf', () => {
  it('returns null for a web call without any number', () => {
    expect(
      callerPhoneOf({ call_id: CALL_ID, agent_id: AGENT_ID, call_type: 'web_call' }),
    ).toBeNull();
  });

  it('returns a valid E.164 number from from_number', () => {
    expect(callerPhoneOf({ from_number: PHONE })).toBe(PHONE);
  });

  it('prefers from_number over the user_number variable', () => {
    expect(
      callerPhoneOf({
        from_number: PHONE,
        retell_llm_dynamic_variables: { user_number: OTHER_PHONE },
      }),
    ).toBe(PHONE);
  });

  it('falls back to the user_number variable when from_number is missing', () => {
    expect(callerPhoneOf({ retell_llm_dynamic_variables: { user_number: OTHER_PHONE } })).toBe(
      OTHER_PHONE,
    );
  });

  it('falls back to the user_number variable when from_number is no number', () => {
    expect(
      callerPhoneOf({
        from_number: 'anonymous',
        retell_llm_dynamic_variables: { user_number: OTHER_PHONE },
      }),
    ).toBe(OTHER_PHONE);
  });

  it('returns null for an empty, anonymous or malformed number', () => {
    for (const value of [
      '',
      'anonymous',
      'Anonymous',
      'unknown',
      '+49 30 23125 042',
      '030 23125042',
      '493023125042',
      '+0493023125042',
      '+123456',
      `+${'1'.repeat(16)}`,
      `${PHONE}\n`,
      42,
      null,
      { number: PHONE },
    ]) {
      expect(callerPhoneOf({ from_number: value })).toBeNull();
      expect(callerPhoneOf({ retell_llm_dynamic_variables: { user_number: value } })).toBeNull();
    }
  });

  it('returns null when the call itself is no object', () => {
    for (const value of [undefined, null, PHONE, 42, []]) {
      expect(callerPhoneOf(value)).toBeNull();
    }
  });
});

describe('createRetellProvider parses through the same functions', () => {
  const provider = () => createRetellProvider({ apiKeys: ['key_unecht_0123456789abcdef'] });

  it('parses events and function calls into the neutral forms', () => {
    expect(provider().readCallEvent({ event: 'call_started', call: phoneCall() })).toMatchObject({
      ok: true,
      event: { kind: 'call_started', provider_call_id: CALL_ID },
    });
    expect(
      provider().parseFunctionCall({ name: 'get_opening_state', args: {}, call: phoneCall() }),
    ).toMatchObject({ name: 'get_opening_state', caller_phone: PHONE });
  });
});

describe('readRetellCallEvent names why an event is unusable', () => {
  it('gives the event and its name for a usable or ignored event', () => {
    expect(readRetellCallEvent({ event: 'call_started', call: phoneCall() })).toMatchObject({
      ok: true,
      name: 'call_started',
      known: true,
      event: { kind: 'call_started', provider_call_id: CALL_ID },
    });
    expect(readRetellCallEvent({ event: 'call_analyzed', call: phoneCall() })).toEqual({
      ok: true,
      name: 'call_analyzed',
      known: true,
      event: { kind: 'ignored' },
    });
  });

  it('knows the events Retell sends that fluvo ignores, and marks every other name unknown', () => {
    for (const name of [
      'call_analyzed',
      'transcript_updated',
      'transfer_started',
      'transfer_bridged',
      'transfer_cancelled',
      'transfer_ended',
    ]) {
      expect(readRetellCallEvent({ event: name, call: phoneCall() })).toMatchObject({
        ok: true,
        known: true,
      });
    }
    expect(readRetellCallEvent({ event: 'call_paused', call: phoneCall() })).toEqual({
      ok: true,
      name: 'call_paused',
      known: false,
      event: { kind: 'ignored' },
    });
  });

  it('gives a fixed code and the checked call id, never a value of the body', () => {
    const noStart = phoneCall();
    delete noStart['start_timestamp'];
    const noTimes = phoneCall({ end_timestamp: END_MS });
    delete noTimes['start_timestamp'];
    const cases: ReadonlyArray<
      readonly [unknown, { readonly reason: string; readonly call_id: string | null }]
    > = [
      [
        { event: 'call_started', call: noStart },
        { reason: 'missing_start', call_id: CALL_ID },
      ],
      [
        { event: 'call_ended', call: phoneCall() },
        { reason: 'missing_end', call_id: CALL_ID },
      ],
      [
        { event: 'call_ended', call: phoneCall({ end_timestamp: START_MS - 1 }) },
        { reason: 'end_before_start', call_id: CALL_ID },
      ],
      [
        { event: 'call_ended', call: noTimes },
        { reason: 'unknown_duration', call_id: CALL_ID },
      ],
      [
        { event: 'call_started', call: phoneCall({ start_timestamp: 9_000_000_000_000_000 }) },
        { reason: 'invalid_time', call_id: CALL_ID },
      ],
      [
        { event: 'call_ended', call: { agent_id: AGENT_ID } },
        { reason: 'malformed', call_id: null },
      ],
    ];
    for (const [body, expected] of cases) {
      const read = readRetellCallEvent(body);
      expect(read).toMatchObject({ ok: false, ...expected });
      expect(JSON.stringify(read)).not.toContain(MARKER);
    }
  });

  // Ohne brauchbare Zeit laesst sich nichts abrechnen, aber der Anruf ist vorbei: Wer beendet ist, bleibt lesbar.
  it.each<[string, Record<string, unknown>]>([
    ['without an end', {}],
    ['with an end before the start', { end_timestamp: START_MS - 1 }],
    ['with `null` as end', { end_timestamp: null }],
    ['with times that are text', { start_timestamp: 'gestern', end_timestamp: 'heute' }],
    ['with an end outside the calendar', { end_timestamp: 9_000_000_000_000_000 }],
  ])('an unusable end %s still names the ended call and its agent', (_name, times) => {
    const read = readRetellCallEvent({ event: 'call_ended', call: phoneCall(times) });
    expect(read).toMatchObject({
      ok: false,
      ended_call: { provider_call_id: CALL_ID, provider_agent_id: AGENT_ID },
    });
    expect(JSON.stringify(read)).not.toContain(MARKER);
  });

  it('only an end event with both ids names an ended call', () => {
    const noStart = phoneCall();
    delete noStart['start_timestamp'];
    for (const body of [
      { event: 'call_started', call: noStart },
      { event: 'call_ended', call: { agent_id: AGENT_ID } },
      { event: 'call_ended', call: { call_id: CALL_ID } },
      { event: 'call_ended', call: { call_id: 'mit leerzeichen', agent_id: AGENT_ID } },
      null,
    ]) {
      const read = readRetellCallEvent(body);
      expect(read.ok).toBe(false);
      expect(read).toHaveProperty('ended_call', null);
    }
  });

  it('names an event outside the expected spelling `other`', () => {
    expect(readRetellCallEvent({ event: 'Anruf von +493023125042', call: phoneCall() })).toEqual({
      ok: true,
      name: 'other',
      known: false,
      event: { kind: 'ignored' },
    });
  });
});

// Ein Ende, wie Retell es nach dem Gespraech schickt: mit allem, was der Adapter nie lesen darf. Jedes Feld traegt den
// Marker oder eine erfundene Nummer.
function fullEndedCall(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return phoneCall({
    end_timestamp: END_MS,
    duration_ms: 754_000,
    disconnection_reason: 'user_hangup',
    transcript_object: [
      { role: 'agent', content: `Hallo ${MARKER}`, words: [{ word: MARKER, start: 0, end: 1 }] },
      { role: 'user', content: `${MARKER} ${PHONE}`, words: [] },
    ],
    transcript_with_tool_calls: [
      { role: 'user', content: MARKER },
      {
        role: 'tool_call_invocation',
        tool_call_id: 'tool_unecht_1',
        name: 'quote_order',
        arguments: JSON.stringify({ phone: PHONE, note: MARKER }),
      },
      {
        role: 'tool_call_result',
        tool_call_id: 'tool_unecht_1',
        content: JSON.stringify({ total_cents: 1_234, note: MARKER, phone: PHONE }),
      },
    ],
    retell_llm_dynamic_variables: { user_number: PHONE, note: MARKER },
    collected_dynamic_variables: { last_node_name: MARKER, customer_phone: OTHER_PHONE },
    metadata: { note: MARKER, phone: PHONE },
    call_cost: {
      product_costs: [{ product: MARKER, unit_price: 1, cost: 70 }],
      total_duration_seconds: 754,
      total_duration_unit_price: 1,
      combined_cost: 70,
    },
    call_analysis: { call_summary: `${MARKER} ${PHONE}`, custom_analysis_data: { note: MARKER } },
    ...extra,
  });
}

describe('readRetellCallEvent: why the call ended', () => {
  it('keeps only the fixed fields of a full call_ended body, with the end reason as a fixed code', () => {
    const read = readRetellCallEvent({ event: 'call_ended', call: fullEndedCall() });
    expect(read).toEqual({
      ok: true,
      name: 'call_ended',
      known: true,
      event: {
        kind: 'call_ended',
        provider: 'retell',
        provider_call_id: CALL_ID,
        provider_agent_id: AGENT_ID,
        started_at: new Date(START_MS),
        ended_at: new Date(END_MS),
        duration_seconds: 754,
        end_reason: { kind: 'normal', code: 'caller_hangup' },
      },
    });
    expectNoPersonalData(read);
    expect(JSON.stringify(read)).not.toContain('tool_unecht_1');
  });

  it('maps the reasons of the provider onto fixed codes', () => {
    const cases: ReadonlyArray<readonly [string, { kind: string; code: string }]> = [
      ['user_hangup', { kind: 'normal', code: 'caller_hangup' }],
      ['agent_hangup', { kind: 'normal', code: 'agent_hangup' }],
      ['inactivity', { kind: 'normal', code: 'inactivity' }],
      ['call_transfer', { kind: 'normal', code: 'transferred' }],
      ['max_duration_reached', { kind: 'max_duration', code: 'max_duration' }],
      ['error_llm_websocket_open', { kind: 'provider_error', code: 'llm_connection' }],
      ['error_llm_websocket_lost_connection', { kind: 'provider_error', code: 'llm_connection' }],
      ['error_no_audio_received', { kind: 'provider_error', code: 'no_audio' }],
      ['error_asr', { kind: 'provider_error', code: 'speech_recognition' }],
      ['error_retell', { kind: 'provider_error', code: 'provider_internal' }],
      ['error_unknown', { kind: 'provider_error', code: 'provider_unknown' }],
      ['error_erfunden_neu', { kind: 'provider_error', code: 'unlisted_error' }],
      ['concurrency_limit_reached', { kind: 'provider_error', code: 'concurrency_limit' }],
      ['credit_exhausted', { kind: 'provider_error', code: 'account_limit' }],
      ['voicemail_reached', { kind: 'other', code: 'other' }],
    ];
    for (const [reason, expected] of cases) {
      const read = readRetellCallEvent({
        event: 'call_ended',
        call: fullEndedCall({ disconnection_reason: reason }),
      });
      expect(read, reason).toMatchObject({ ok: true, event: { end_reason: expected } });
    }
  });

  it('accepts the end with reason unknown when the reason is missing, unknown or malformed', () => {
    for (const reason of [
      undefined,
      null,
      'erfundener_grund',
      42,
      '',
      'Grund mit Leerzeichen',
      `x${'y'.repeat(200)}`,
      `anruf_${PHONE}`,
      { reason: MARKER },
    ]) {
      const call = fullEndedCall({ disconnection_reason: reason });
      if (reason === undefined) delete call['disconnection_reason'];
      const read = readRetellCallEvent({ event: 'call_ended', call });
      expect(read, String(reason)).toMatchObject({
        ok: true,
        event: {
          kind: 'call_ended',
          duration_seconds: 754,
          end_reason: { kind: 'other', code: 'unknown' },
        },
      });
      expectNoPersonalData(read);
    }
  });
});
