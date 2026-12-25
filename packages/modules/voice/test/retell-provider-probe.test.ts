import {
  createRetellAgentAdmin,
  createRetellClient,
  createRetellProviderProbe,
} from '@fluvo/module-voice';
import { describe, expect, it } from 'vitest';

// Die Probe „antwortet der Anbieter?“ bei Retell, ueber ein gestelltes `fetch`: genau eine lesende Anfrage nach hoechstens
// einem Agenten, ohne Wiederholung (die naechste Probe wiederholt), ueber die Verbindung der Verwaltung und deren
// Begrenzer. Zurueck kommt nur „ja“ oder ein Code mit HTTP-Status, nie ein Name, ein Text von Retell oder der Schluessel.

const KEY = 'key_unecht_probe_0123456789abcdef';
const MARKER = 'ERFUNDENES-RESTAURANT-7Q2X';

function setup(reply: () => Promise<Response>) {
  const seen: { url: string; method: string; body: unknown }[] = [];
  const client = createRetellClient({
    apiKey: KEY,
    now: () => 0,
    fetch: (input, init) => {
      seen.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      return reply();
    },
  });
  return { client, probe: createRetellProviderProbe(client), seen };
}

const reply = (status: number, body: unknown) => () =>
  Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

describe('createRetellProviderProbe', () => {
  it('asks once for at most one voice agent and answers only "yes"', async () => {
    const { probe, seen } = setup(
      reply(200, { items: [{ agent_name: MARKER }], has_more: true, pagination_key: 'weiter' }),
    );
    expect(probe.provider).toBe('retell');
    expect(await probe.check()).toEqual({ ok: true });
    expect(seen).toEqual([
      {
        url: 'https://api.retellai.com/v2/list-agents?limit=1',
        method: 'POST',
        body: { filter_criteria: { channel: { type: 'string', op: 'eq', value: 'voice' } } },
      },
    ]);
  });

  it.each<[string, () => Promise<Response>, unknown]>([
    ['a server error', reply(503, MARKER), { ok: false, error: 'server_error', httpStatus: 503 }],
    [
      'a rejected key',
      reply(401, { message: MARKER }),
      { ok: false, error: 'unauthorized', httpStatus: 401 },
    ],
    [
      'no network',
      () => Promise.reject(new TypeError(`fetch failed ${MARKER}`)),
      { ok: false, error: 'network' },
    ],
    [
      'a page that is no answer of the interface',
      reply(200, `<html>${MARKER}</html>`),
      { ok: false, error: 'unexpected_response' },
    ],
  ])('%s is a failure with its code, asked only once', async (_label, answer, expected) => {
    const { probe, seen } = setup(answer);
    const result = await probe.check();
    expect(result).toEqual(expected);
    expect(JSON.stringify(result)).not.toContain(MARKER);
    expect(seen).toHaveLength(1);
  });

  it('counts against the limit it shares with the agent admin', async () => {
    const { client, probe, seen } = setup(reply(200, { items: [], has_more: false }));
    for (let i = 0; i < 50; i += 1) expect(await probe.check()).toEqual({ ok: true });
    expect(
      await createRetellAgentAdmin(client).publish(
        { agentId: 'agent_unecht_probe', flowId: 'conversation_flow_unecht' },
        0,
      ),
    ).toEqual({ ok: false, error: 'rate_limited' });
    expect(seen).toHaveLength(50);
  });
});
