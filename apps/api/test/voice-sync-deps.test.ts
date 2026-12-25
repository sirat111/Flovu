import { RETELL_FALLBACK_TEMPLATE_VERSION } from '@fluvo/module-voice';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';
import type { VoiceAdminConfig } from '../src/voice-env.js';
import { voiceAgentSyncDepsOf, voiceBackgroundOf } from '../src/voice-sync-deps.js';

// Die Takte der Telefon-KI im Server fragen Retell ueber eine Verbindung: Abgleich beider Agenten, Drift-Abgleich,
// Anrufliste und die Probe des Waechters teilen sich den Begrenzer, denn Retell begrenzt je Konto. Das `fetch` der Plattform ist gestellt, ohne Netz.
// Erfundene Kennungen und Schluessel.

const ADMIN_KEY = ['key', 'unecht', 'verwaltung', '0123456789abcdef'].join('_');
const AGENT = 'agent_unecht_takte_eigen';

function configWith(key: string): VoiceAdminConfig {
  return { apiKey: key, autoPublish: 'off', serverBaseUrl: 'https://fluvo-test.invalid' };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('voiceBackgroundOf', () => {
  it('lets the call audit and the agent admin share one limit per process', async () => {
    let sent = 0;
    vi.stubGlobal('fetch', () => {
      sent += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ items: [], has_more: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    const options = voiceBackgroundOf(configWith(ADMIN_KEY)).module;
    const history = options.callAudit?.history;
    const admin = options.drift?.deps.admin;
    if (history === undefined || admin === undefined) throw new Error('Testaufbau: Takt fehlt');
    const period = {
      agentIds: [AGENT],
      from: new Date(Date.now() - 3_600_000),
      to: new Date(Date.now() - 60_000),
    };

    for (let i = 0; i < 50; i += 1) {
      expect(await history.listCalls(period)).toMatchObject({ ok: true });
    }
    expect(sent).toBe(50);
    expect(await admin.publish({ agentId: AGENT, flowId: 'conversation_flow_unecht' }, 0)).toEqual({
      ok: false,
      error: 'rate_limited',
    });
    expect(sent).toBe(50);
    expect(options.sync?.deps.admin).toBe(admin);
  });

  it('the fallback agent counts against the same limit of 50 requests', async () => {
    let sent = 0;
    vi.stubGlobal('fetch', () => {
      sent += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ items: [], has_more: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    const options = voiceBackgroundOf(configWith(ADMIN_KEY)).module;
    const history = options.callAudit?.history;
    const fallback = options.sync?.deps.fallback;
    expect(fallback).toBeDefined();
    if (history === undefined || fallback === undefined) throw new Error('Testaufbau: Takt fehlt');
    const period = {
      agentIds: [AGENT],
      from: new Date(Date.now() - 3_600_000),
      to: new Date(Date.now() - 60_000),
    };

    for (let i = 0; i < 50; i += 1) {
      expect(await history.listCalls(period)).toMatchObject({ ok: true });
    }
    expect(
      await fallback.admin.publish({ agentId: AGENT, flowId: 'conversation_flow_unecht' }, 0),
    ).toEqual({ ok: false, error: 'rate_limited' });
    expect(sent).toBe(50);
    // Der Drift-Abgleich prueft den Notfall-Agenten ueber denselben Port.
    expect(options.drift?.deps.fallback?.admin).toBe(fallback.admin);
  });

  it('the probe of the watch counts against the same limit', async () => {
    let sent = 0;
    vi.stubGlobal('fetch', () => {
      sent += 1;
      return Promise.resolve(new Response(JSON.stringify({ items: [], has_more: false })));
    });
    const { module, probe } = voiceBackgroundOf(configWith(ADMIN_KEY));
    for (let i = 0; i < 50; i += 1) expect(await probe.check()).toEqual({ ok: true });
    expect(
      await module.sync?.deps.admin.publish(
        { agentId: AGENT, flowId: 'conversation_flow_unecht' },
        0,
      ),
    ).toEqual({ ok: false, error: 'rate_limited' });
    expect(sent).toBe(50);
  });

  it('gives the server a sync and a drift timer for each agent, next to the call audit', () => {
    const registry = createModuleRegistry({
      voice: voiceBackgroundOf(configWith(ADMIN_KEY)).module,
    });
    expect(
      registry
        .timers()
        .filter((timer) => timer.moduleKey === 'voice')
        .map((timer) => timer.name)
        .sort(),
    ).toEqual([
      'voice_call_audit',
      'voice_drift',
      'voice_fallback_drift',
      'voice_fallback_sync',
      'voice_sync',
    ]);
  });
});

describe('voiceAgentSyncDepsOf', () => {
  it('carries the fallback agent with the template version of its own setup', () => {
    const deps = voiceAgentSyncDepsOf(configWith(ADMIN_KEY));
    expect(deps.fallback?.admin.templateVersion).toBe(RETELL_FALLBACK_TEMPLATE_VERSION);
    expect(deps.fallback?.admin.provider).toBe('retell');
  });
});
