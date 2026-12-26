import {
  buildFallbackSetup,
  createRetellFallbackAgentAdmin,
  type VoiceAgentRef,
  type VoiceFallbackAgentAdmin,
} from '@fluvo/module-voice';
import type { FallbackAgentSpec } from '@fluvo/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN_KEY,
  RETELL_ORIGIN,
  RetellEmulator,
  recordsOf,
  retellError,
  stringsIn,
} from './helpers/retell-fetch.js';
import {
  digitsOf,
  fallbackSpecWith,
  OTHER_NUMBER,
  TRANSFER_NUMBER,
} from './helpers/retell-fallback-setup.js';

// Der echte Retell-Adapter des Notfall-Agenten über ein gestelltes `fetch` (Nachbildung der API, kein Netz): anlegen,
// Entwurf schreiben, veröffentlichen, zurücklesen. Er baut über `buildFallbackSetup`, prüft über `checkFallbackSetup`
// und schickt die zweite Nummer nur dorthin, wo sie hingehört — in den Durchstell-Knoten des Ablaufs. Erfundene Namen,
// Rufnummern aus dem Bereich +49 30 23125 xxx.

// Eine zweite, gültige Nummer: derselbe Agent, aber ein anderer Soll-Stand.
const OTHER = fallbackSpecWith({ transfer_number: OTHER_NUMBER });
// Ein Wert des Prüfstands im Namen: Die Prüfliste lehnt diese Einrichtung ab.
const REJECTED = fallbackSpecWith({ restaurant_name: 'Pizzeria Testa' });
const MARKER = 'retell-fehlertext-marker-9a2e';

let emu: RetellEmulator;
let clock: number;
let admin: VoiceFallbackAgentAdmin;

const call = (method: string, action: string) => (request: { method: string; path: string }) =>
  request.method === method && request.path.startsWith(`/${action}`);

const requestsTo = (method: string, action: string) => emu.requests.filter(call(method, action));

function agentBody(spec: FallbackAgentSpec, flowId: string, flowVersion: number) {
  return {
    ...buildFallbackSetup(spec).agent,
    response_engine: {
      type: 'conversation-flow',
      conversation_flow_id: flowId,
      version: flowVersion,
    },
  };
}

async function created(spec: FallbackAgentSpec = fallbackSpecWith()): Promise<VoiceAgentRef> {
  const result = await admin.createAgent(spec);
  if (!result.ok) throw new Error(`Testaufbau: Anlegen scheiterte mit ${result.error}`);
  return { agentId: result.agentId, flowId: result.flowId };
}

beforeEach(() => {
  emu = new RetellEmulator();
  clock = Date.parse('2026-12-17T09:00:00.000Z');
  admin = createRetellFallbackAgentAdmin({ apiKey: ADMIN_KEY, fetch: emu.fetch, now: () => clock });
});

describe('createRetellFallbackAgentAdmin: create', () => {
  it('is the Retell adapter of the fallback template', () => {
    expect(admin.provider).toBe('retell');
    expect(admin.templateVersion).toBe(fallbackSpecWith().template_version);
  });

  it('creates the flow from the fallback template, then the agent pointing at it, both as drafts', async () => {
    const spec = fallbackSpecWith();
    const result = await admin.createAgent(spec);
    expect(result).toEqual({
      ok: true,
      agentId: expect.stringMatching(/^agent_/),
      flowId: expect.stringMatching(/^conversation_flow_/),
      draftVersion: 0,
    });
    if (!result.ok) return;
    const writes = emu.requests.filter((r) => r.method !== 'GET');
    expect(writes.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /create-conversation-flow',
      'POST /create-agent',
    ]);
    expect(writes[0]?.body).toEqual(buildFallbackSetup(spec).flow);
    expect(writes[1]?.body).toEqual(agentBody(spec, result.flowId, 0));
    expect(emu.agentVersion(result.agentId, 0)?.published).toBe(false);
  });

  it('a setup that fails the checklist is rejected before anything is sent', async () => {
    expect(await admin.createAgent(REJECTED)).toEqual({ ok: false, error: 'setup_rejected' });
    expect(emu.requests).toEqual([]);
  });

  it('a Retell error reaches no result with its text or the key', async () => {
    emu.respondOnce(call('POST', 'create-conversation-flow'), () =>
      retellError(400, `${MARKER} ${ADMIN_KEY}`),
    );
    const result = await admin.createAgent(fallbackSpecWith());
    expect(result).toMatchObject({ ok: false, error: 'invalid_request' });
    expect(JSON.stringify(result)).not.toContain(MARKER);
    expect(JSON.stringify(result)).not.toContain(ADMIN_KEY);
  });
});

describe('createRetellFallbackAgentAdmin: write a draft', () => {
  it('writes the complete fallback state into the unpublished draft, with an explicit version', async () => {
    const ref = await created();
    expect(await admin.writeDraft(ref, OTHER)).toEqual({ ok: true, draftVersion: 0 });
    const flows = requestsTo('PATCH', 'update-conversation-flow');
    const agents = requestsTo('PATCH', 'update-agent');
    expect(flows).toHaveLength(1);
    expect(agents).toHaveLength(1);
    expect(flows[0]?.query['version']).toBe('0');
    expect(flows[0]?.body).toEqual(buildFallbackSetup(OTHER).flow);
    expect(agents[0]?.query['version']).toBe('0');
    expect(agents[0]?.body).toMatchObject(buildFallbackSetup(OTHER).agent);
  });

  it('a setup that fails the checklist is rejected before anything is sent', async () => {
    const ref = await created();
    const before = emu.requests.length;
    expect(await admin.writeDraft(ref, REJECTED)).toEqual({ ok: false, error: 'setup_rejected' });
    expect(emu.requests).toHaveLength(before);
  });
});

describe('createRetellFallbackAgentAdmin: publish', () => {
  it('publishes the given version and confirms it by reading it back as published', async () => {
    const ref = await created();
    expect(await admin.publish(ref, 0)).toEqual({ ok: true, publishedVersion: 0 });
    expect(emu.agentVersion(ref.agentId, 0)?.published).toBe(true);
  });

  it('a version that does not read back as published is a mismatch', async () => {
    const ref = await created();
    emu.respondOnce(
      call('POST', 'publish-agent-version'),
      () => new Response(null, { status: 200 }),
    );
    expect(await admin.publish(ref, 0)).toEqual({
      ok: false,
      error: 'verify_mismatch',
      uncertain: true,
    });
  });
});

describe('createRetellFallbackAgentAdmin: read back', () => {
  it('a fresh fallback setup reads back as equal', async () => {
    const ref = await created();
    expect(await admin.readBack(ref, 0, fallbackSpecWith())).toEqual({ ok: true });
  });

  // Ein Agent der ersten Fassung trägt diese Felder noch leer; ob Retell sie so, als `null` oder gar nicht zurückgibt,
  // sagt seine Doku nicht.
  it.each<[string, (empty: unknown) => unknown]>([
    ['empty', (empty) => empty],
    ['null', () => null],
    ['nothing', () => undefined],
  ])('fields the template leaves out may read back as %s', async (_label, valueOf) => {
    const ref = await created();
    emu.tamperFlow(ref.flowId, 0, (flow) => {
      flow['tools'] = valueOf([]);
      flow['global_prompt'] = valueOf('');
      flow['default_dynamic_variables'] = valueOf({});
    });
    emu.tamperAgent(ref.agentId, 0, (agent) => {
      agent['boosted_keywords'] = valueOf([]);
    });
    expect(await admin.readBack(ref, 0, fallbackSpecWith())).toEqual({ ok: true });
  });

  it.each<[string, 'flow' | 'agent', string, unknown]>([
    ['a tool', 'flow', 'tools', [{ type: 'end_call' }]],
    ['a prompt', 'flow', 'global_prompt', 'Probewort'],
    ['a variable', 'flow', 'default_dynamic_variables', { probe: 'Wert' }],
    ['a keyword', 'agent', 'boosted_keywords', ['Probewort']],
  ])('%s added by hand is a mismatch, though the template does not send it', async (...added) => {
    const [, place, field, value] = added;
    const ref = await created();
    const put = (body: Record<string, unknown>): void => {
      body[field] = value;
    };
    if (place === 'flow') emu.tamperFlow(ref.flowId, 0, put);
    else emu.tamperAgent(ref.agentId, 0, put);
    expect(await admin.readBack(ref, 0, fallbackSpecWith())).toEqual({
      ok: false,
      error: 'verify_mismatch',
    });
  });

  it('another second number than the written one is a mismatch', async () => {
    const ref = await created();
    expect(await admin.readBack(ref, 0, OTHER)).toEqual({ ok: false, error: 'verify_mismatch' });
  });

  it('a published flow whose transfer number was changed by hand is a mismatch', async () => {
    const ref = await created();
    emu.tamperFlow(ref.flowId, 0, (flow) => {
      const node = recordsOf(flow['nodes']).find((n) => n['type'] === 'transfer_call');
      const destination = node?.['transfer_destination'];
      if (destination !== undefined && typeof destination === 'object') {
        (destination as Record<string, unknown>)['number'] = OTHER_NUMBER;
      }
    });
    expect(await admin.readBack(ref, 0, fallbackSpecWith())).toEqual({
      ok: false,
      error: 'verify_mismatch',
    });
  });
});

describe('createRetellFallbackAgentAdmin: live check', () => {
  async function published(): Promise<VoiceAgentRef> {
    const ref = await created();
    const result = await admin.publish(ref, 0);
    if (!result.ok) throw new Error(`Testaufbau: Veröffentlichen scheiterte mit ${result.error}`);
    return ref;
  }

  it('the published version as written is ok, and the check only reads', async () => {
    const ref = await published();
    const before = emu.requests.length;
    expect(await admin.checkLive(ref, 0, fallbackSpecWith())).toEqual({ ok: true });
    const sent = emu.requests.slice(before);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((r) => r.method === 'GET')).toBe(true);
  });

  it('a published flow changed by hand is a mismatch', async () => {
    const ref = await published();
    emu.tamperFlow(ref.flowId, 0, (flow) => {
      const node = recordsOf(flow['nodes']).find((n) => n['type'] === 'transfer_call');
      const option = node?.['transfer_option'];
      if (option !== undefined && typeof option === 'object') {
        (option as Record<string, unknown>)['cold_transfer_mode'] = 'rest_api';
      }
    });
    expect(await admin.checkLive(ref, 0, fallbackSpecWith())).toEqual({
      ok: false,
      error: 'verify_mismatch',
    });
  });
});

describe('createRetellFallbackAgentAdmin: the second number', () => {
  it('reaches Retell only inside flow bodies, never the agent body or the publish body', async () => {
    const ref = await created();
    await admin.writeDraft(ref, OTHER);
    await admin.publish(ref, 0);
    const wanted = [digitsOf(TRANSFER_NUMBER), digitsOf(OTHER_NUMBER)];
    const carriers = emu.requests.filter((request) =>
      stringsIn(request.body).some((text) =>
        wanted.some((digits) => digitsOf(text).includes(digits)),
      ),
    );
    expect(carriers.length).toBeGreaterThan(0);
    for (const request of carriers) {
      expect(request.path).toContain('conversation-flow');
    }
  });

  it('sends every request to Retell with the key only as bearer, bodies as JSON', async () => {
    const ref = await created();
    await admin.writeDraft(ref, OTHER);
    await admin.publish(ref, 0);
    await admin.readBack(ref, 0, OTHER);
    expect(emu.requests.length).toBeGreaterThan(0);
    for (const request of emu.requests) {
      expect(request.url.startsWith(`${RETELL_ORIGIN}/`), request.url).toBe(true);
      expect(request.url).not.toContain(ADMIN_KEY);
      expect(request.authorization).toBe(`Bearer ${ADMIN_KEY}`);
      if (request.rawBody !== '') {
        expect(request.contentType).toMatch(/^application\/json/);
        expect(request.rawBody).not.toContain(ADMIN_KEY);
      }
    }
  });
});
