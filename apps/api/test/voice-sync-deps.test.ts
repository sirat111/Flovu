import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VoiceAdminConfig } from '../src/voice-env.js';
import { voiceModuleOptionsOf } from '../src/voice-sync-deps.js';

// Die Takte der Telefon-KI im Server fragen Retell ueber eine Verbindung: Abgleich, Drift-Abgleich und die Anrufliste
// teilen sich den Begrenzer, denn Retell begrenzt je Konto. Das `fetch` der Plattform ist gestellt, ohne Netz.
// Erfundene Kennungen und Schluessel.

const ADMIN_KEY = ['key', 'unecht', 'verwaltung', '0123456789abcdef'].join('_');
const AGENT = 'agent_unecht_takte_eigen';

function configWith(key: string): VoiceAdminConfig {
  return { apiKey: key, autoPublish: 'off', serverBaseUrl: 'https://fluvo-test.invalid' };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('voiceModuleOptionsOf', () => {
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
    const options = voiceModuleOptionsOf(configWith(ADMIN_KEY));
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
});
