import {
  createRetellAgentAdmin,
  createRetellCallHistory,
  createRetellClient,
  type VoiceCallHistory,
} from '@fluvo/module-voice';
import { describe, expect, it } from 'vitest';

// Die Anrufliste bei Retell (`POST /v3/list-calls`) ueber ein gestelltes `fetch`, ohne Netz: Gefragt wird nur nach den
// eigenen Agenten und dem Zeitraum, je Seite hoechstens 100 Eintraege (die Antwort bleibt so unter der Groessengrenze
// der Verbindung), Seiten werden geblaettert bis zu einer Obergrenze, Eintraege fremder Agenten verworfen, die
// Beginnzeiten muessen aufsteigen. Die Verbindung und ihr Begrenzer gehoeren der Verwaltung der Agenten (Retell begrenzt
// je Konto). Aus jedem Eintrag kommen nur Kennungen, Status, Zeiten, Dauer und der Grund des Endes als fester Code; nie
// Nummer, Variablen, Kosten oder ein Text von Retell. Erfundene Kennungen und Nummern aus `+49 30 23125 0xx`.

const KEY = 'key_unecht_anrufliste_0123456789abcdef';
const OWN = 'agent_unecht_liste_eigen';
const OWN_TWO = 'agent_unecht_liste_zwei';
const FOREIGN = 'agent_unecht_liste_fremd';
const MARKER = 'ERFUNDENE-ANRUFLISTE-9K2W';
const PHONE = '+493023125044';
const FROM = new Date('2026-12-10T00:00:00.000Z');
const TO = new Date('2026-12-11T00:00:00.000Z');
const START_MS = Date.parse('2026-12-10T12:00:00.000Z');

interface SeenRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

type Reply = Response | (() => Promise<Response>) | 'network';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Antwortet der Reihe nach aus `replies` und schreibt jede Anfrage mit.
function scriptedFetch(replies: Reply[]): { fetch: typeof fetch; seen: SeenRequest[] } {
  const seen: SeenRequest[] = [];
  const fake = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const raw = typeof init?.body === 'string' ? init.body : undefined;
    seen.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: raw === undefined ? undefined : JSON.parse(raw),
    });
    const next = replies.shift();
    if (next === undefined) throw new Error('Testaufbau: keine Antwort mehr vorgesehen');
    if (next === 'network') throw new TypeError(`fetch failed for ${MARKER}`);
    return typeof next === 'function' ? next() : next;
  };
  return { fetch: fake, seen };
}

function historyWith(fetchFn: typeof fetch): VoiceCallHistory {
  return createRetellCallHistory(
    createRetellClient({ apiKey: KEY, fetch: fetchFn, now: () => START_MS }),
  );
}

// Ein Eintrag der Liste, wie Retell ihn schickt, mit allem, was nie durchkommen darf.
function retellItem(
  callId: string,
  agentId: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    call_id: callId,
    agent_id: agentId,
    agent_version: 3,
    agent_name: MARKER,
    call_type: 'phone_call',
    call_status: 'ended',
    direction: 'inbound',
    from_number: PHONE,
    to_number: '+493023125045',
    start_timestamp: START_MS,
    end_timestamp: START_MS + 60_400,
    duration_ms: 60_400,
    disconnection_reason: 'user_hangup',
    metadata: { note: MARKER, phone: PHONE },
    retell_llm_dynamic_variables: { user_number: PHONE, note: MARKER },
    collected_dynamic_variables: { last_node_name: MARKER },
    call_cost: { combined_cost: 70, product_costs: [{ product: MARKER, cost: 70 }] },
    call_analysis: { call_summary: MARKER },
    public_log_url: `https://example.invalid/${MARKER}`,
    ...extra,
  };
}

function page(items: unknown[], next?: string): Response {
  return json(200, {
    items,
    has_more: next !== undefined,
    ...(next === undefined ? {} : { pagination_key: next }),
  });
}

function expectNothingForeign(value: unknown): void {
  const text = JSON.stringify(value);
  expect(text).not.toContain(MARKER);
  expect(text).not.toContain('23125044');
  expect(text).not.toContain('23125045');
  expect(text).not.toContain(KEY);
}

describe('createRetellCallHistory: the request', () => {
  it('asks only for the own agents and the period, oldest first, with the key only in the header', async () => {
    const { fetch, seen } = scriptedFetch([page([])]);
    const result = await historyWith(fetch).listCalls({
      agentIds: [OWN, OWN_TWO],
      from: FROM,
      to: TO,
    });
    expect(result).toEqual({ ok: true, calls: [], truncated: false });
    expect(seen).toHaveLength(1);
    const [request] = seen;
    expect(request?.url).toBe('https://api.retellai.com/v3/list-calls');
    expect(request?.method).toBe('POST');
    expect(request?.headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(request?.body).toEqual({
      filter_criteria: {
        agent: [{ agent_id: OWN }, { agent_id: OWN_TWO }],
        start_timestamp: { type: 'range', op: 'bt', value: [FROM.getTime(), TO.getTime()] },
      },
      sort_order: 'ascending',
      limit: 100,
    });
    expect(JSON.stringify(request?.body)).not.toContain(KEY);
  });

  it('sends nothing without agents: an empty agent filter would list every call of the account', async () => {
    const { fetch, seen } = scriptedFetch([]);
    expect(await historyWith(fetch).listCalls({ agentIds: [], from: FROM, to: TO })).toEqual({
      ok: true,
      calls: [],
      truncated: false,
    });
    expect(seen).toEqual([]);
  });

  it('sends nothing for an invalid agent id or a period that ends before it starts', async () => {
    const { fetch, seen } = scriptedFetch([]);
    const history = historyWith(fetch);
    expect(
      await history.listCalls({ agentIds: ['agent mit leerzeichen'], from: FROM, to: TO }),
    ).toEqual({ ok: false, error: 'invalid_request' });
    expect(await history.listCalls({ agentIds: [OWN], from: TO, to: FROM })).toEqual({
      ok: false,
      error: 'invalid_request',
    });
    expect(seen).toEqual([]);
  });
});

describe('createRetellCallHistory: the answer', () => {
  it('turns each own call into a neutral entry without number, variables, costs or texts', async () => {
    const { fetch } = scriptedFetch([
      page([
        retellItem('call_unecht_liste_1', OWN),
        retellItem('call_unecht_liste_2', OWN_TWO, {
          call_status: 'ongoing',
          end_timestamp: undefined,
          duration_ms: undefined,
          disconnection_reason: undefined,
        }),
        retellItem('call_unecht_liste_3', OWN, {
          call_status: 'error',
          duration_ms: undefined,
          disconnection_reason: 'max_duration_reached',
        }),
        retellItem('call_unecht_liste_4', OWN, {
          call_status: 'not_connected',
          start_timestamp: undefined,
          end_timestamp: undefined,
          duration_ms: undefined,
          disconnection_reason: 'error_asr',
        }),
      ]),
    ]);
    const result = await historyWith(fetch).listCalls({
      agentIds: [OWN, OWN_TWO],
      from: FROM,
      to: TO,
    });
    expect(result).toEqual({
      ok: true,
      truncated: false,
      calls: [
        {
          provider_call_id: 'call_unecht_liste_1',
          provider_agent_id: OWN,
          status: 'ended',
          started_at: new Date(START_MS),
          ended_at: new Date(START_MS + 60_400),
          duration_seconds: 61,
          end_reason: { kind: 'normal', code: 'caller_hangup' },
        },
        {
          provider_call_id: 'call_unecht_liste_2',
          provider_agent_id: OWN_TWO,
          status: 'ongoing',
          started_at: new Date(START_MS),
          ended_at: null,
          duration_seconds: null,
          end_reason: { kind: 'other', code: 'unknown' },
        },
        {
          provider_call_id: 'call_unecht_liste_3',
          provider_agent_id: OWN,
          status: 'failed',
          started_at: new Date(START_MS),
          ended_at: new Date(START_MS + 60_400),
          duration_seconds: 61,
          end_reason: { kind: 'max_duration', code: 'max_duration' },
        },
        {
          provider_call_id: 'call_unecht_liste_4',
          provider_agent_id: OWN,
          status: 'failed',
          started_at: null,
          ended_at: null,
          duration_seconds: null,
          end_reason: { kind: 'provider_error', code: 'speech_recognition' },
        },
      ],
    });
    expectNothingForeign(result);
  });

  it('drops entries of agents it did not ask for', async () => {
    const { fetch } = scriptedFetch([
      page([
        retellItem('call_unecht_liste_fremd', FOREIGN),
        retellItem('call_unecht_liste_eigen', OWN),
      ]),
    ]);
    const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
    expect(result.ok && result.calls.map((call) => call.provider_call_id)).toEqual([
      'call_unecht_liste_eigen',
    ]);
    expect(JSON.stringify(result)).not.toContain(FOREIGN);
  });

  it('turns pages with the key of the previous answer', async () => {
    const { fetch, seen } = scriptedFetch([
      page([retellItem('call_unecht_seite_1', OWN)], 'seite_zwei'),
      page([retellItem('call_unecht_seite_2', OWN)], 'seite_drei'),
      page([retellItem('call_unecht_seite_3', OWN)]),
    ]);
    const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
    expect(result).toMatchObject({ ok: true, truncated: false });
    expect(result.ok && result.calls.map((call) => call.provider_call_id)).toEqual([
      'call_unecht_seite_1',
      'call_unecht_seite_2',
      'call_unecht_seite_3',
    ]);
    expect(seen.map((request) => request.body)).toEqual([
      expect.not.objectContaining({ pagination_key: expect.anything() }),
      expect.objectContaining({ pagination_key: 'seite_zwei' }),
      expect.objectContaining({ pagination_key: 'seite_drei' }),
    ]);
  });

  it('stops after twenty pages and says the list is truncated instead of cutting it silently', async () => {
    const replies: Reply[] = [];
    for (let i = 1; i <= 21; i += 1) {
      replies.push(
        page(
          [retellItem(`call_unecht_viel_${i}`, OWN, { start_timestamp: START_MS + i })],
          `seite_${i + 1}`,
        ),
      );
    }
    const { fetch, seen } = scriptedFetch(replies);
    const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
    expect(seen).toHaveLength(20);
    expect(result).toMatchObject({ ok: true, truncated: true });
    expect(result.ok && result.calls).toHaveLength(20);
  });

  it('start times that do not ascend, within a page or across pages, are an unexpected_response', async () => {
    const within = scriptedFetch([
      page([
        retellItem('call_unecht_spaet', OWN, { start_timestamp: START_MS + 1_000 }),
        retellItem('call_unecht_frueh', OWN, { start_timestamp: START_MS }),
      ]),
    ]);
    expect(
      await historyWith(within.fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO }),
    ).toEqual({ ok: false, error: 'unexpected_response' });

    const across = scriptedFetch([
      page([retellItem('call_unecht_spaet', OWN, { start_timestamp: START_MS + 1_000 })], 'zwei'),
      page([retellItem('call_unecht_frueh', OWN, { start_timestamp: START_MS })]),
    ]);
    expect(
      await historyWith(across.fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO }),
    ).toEqual({ ok: false, error: 'unexpected_response' });

    const equal = scriptedFetch([
      page([retellItem('call_unecht_gleich_1', OWN), retellItem('call_unecht_gleich_2', OWN)]),
    ]);
    expect(
      await historyWith(equal.fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO }),
    ).toMatchObject({ ok: true, truncated: false });
  });

  it('an answer it cannot read is unexpected_response, without any of its content', async () => {
    const cases: Reply[][] = [
      [json(200, { items: 'kaputt', has_more: false, note: MARKER })],
      [json(200, { items: [], has_more: true })],
      [json(200, { has_more: false })],
      [new Response(`kein json ${MARKER}`, { status: 200 })],
    ];
    for (const replies of cases) {
      const { fetch } = scriptedFetch(replies);
      const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
      expect(result).toMatchObject({ ok: false, error: 'unexpected_response' });
      expectNothingForeign(result);
    }
  });

  it('skips a single unreadable entry and counts it, without any of its content', async () => {
    const { fetch } = scriptedFetch([
      page([
        retellItem('call mit leerzeichen', OWN),
        retellItem('call_unecht_ohne_status', OWN, { call_status: 42 }),
        retellItem('call_unecht_lesbar', OWN),
        retellItem('call_unecht_zeit', OWN, { start_timestamp: 9e18 }),
        { note: MARKER },
      ]),
    ]);
    const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
    expect(result).toMatchObject({ ok: true, truncated: false, invalid: 4 });
    expect(result.ok && result.calls.map((call) => call.provider_call_id)).toEqual([
      'call_unecht_lesbar',
    ]);
    expectNothingForeign(result);
    expect(JSON.stringify(result)).not.toContain('leerzeichen');
  });

  it('a rejection of Retell comes back as a code with the status, never with its text', async () => {
    const cases: ReadonlyArray<readonly [number, string]> = [
      [401, 'unauthorized'],
      [429, 'rate_limited'],
      [400, 'invalid_request'],
    ];
    for (const [status, error] of cases) {
      const { fetch, seen } = scriptedFetch([
        json(status, { message: `${MARKER} ${PHONE}` }),
        page([]),
      ]);
      const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
      expect(result).toEqual({ ok: false, error, httpStatus: status });
      expect(seen).toHaveLength(1);
      expectNothingForeign(result);
    }
  });
});

describe('createRetellCallHistory: one retry for a reading request', () => {
  it('repeats once after a server error and then answers', async () => {
    const { fetch, seen } = scriptedFetch([
      json(503, { message: MARKER }),
      page([retellItem('call_unecht_wieder', OWN)]),
    ]);
    const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
    expect(seen).toHaveLength(2);
    expect(seen[1]?.body).toEqual(seen[0]?.body);
    expect(result).toMatchObject({ ok: true, calls: [{ provider_call_id: 'call_unecht_wieder' }] });
  });

  it('repeats once after a network error, and gives up after the second', async () => {
    const { fetch, seen } = scriptedFetch(['network', 'network', page([])]);
    const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
    expect(seen).toHaveLength(2);
    expect(result).toEqual({ ok: false, error: 'network' });
    expectNothingForeign(result);
  });

  it('does not repeat a server error twice', async () => {
    const { fetch, seen } = scriptedFetch([json(500, {}), json(502, {}), page([])]);
    const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
    expect(seen).toHaveLength(2);
    expect(result).toEqual({ ok: false, error: 'server_error', httpStatus: 502 });
  });

  it('repeats a failing later page once, not the whole list', async () => {
    const { fetch, seen } = scriptedFetch([
      page([retellItem('call_unecht_a', OWN)], 'seite_zwei'),
      json(500, {}),
      page([retellItem('call_unecht_b', OWN)]),
    ]);
    const result = await historyWith(fetch).listCalls({ agentIds: [OWN], from: FROM, to: TO });
    expect(seen.map((request) => request.body)).toEqual([
      expect.not.objectContaining({ pagination_key: expect.anything() }),
      expect.objectContaining({ pagination_key: 'seite_zwei' }),
      expect.objectContaining({ pagination_key: 'seite_zwei' }),
    ]);
    expect(result.ok && result.calls.map((call) => call.provider_call_id)).toEqual([
      'call_unecht_a',
      'call_unecht_b',
    ]);
  });
});

describe('createRetellCallHistory: one connection with the agent admin', () => {
  it('shares the limit per process with the admin, because Retell limits per account', async () => {
    const replies: Reply[] = [];
    for (let i = 0; i < 60; i += 1) replies.push(page([]));
    const { fetch, seen } = scriptedFetch(replies);
    const client = createRetellClient({ apiKey: KEY, fetch, now: () => START_MS });
    const history = createRetellCallHistory(client);
    const admin = createRetellAgentAdmin(client);
    for (let i = 0; i < 50; i += 1) {
      expect(await history.listCalls({ agentIds: [OWN], from: FROM, to: TO })).toMatchObject({
        ok: true,
      });
    }
    expect(seen).toHaveLength(50);
    expect(await admin.publish({ agentId: OWN, flowId: 'conversation_flow_unecht' }, 0)).toEqual({
      ok: false,
      error: 'rate_limited',
    });
    expect(await history.listCalls({ agentIds: [OWN], from: FROM, to: TO })).toEqual({
      ok: false,
      error: 'rate_limited',
    });
    expect(seen).toHaveLength(50);
  });
});
