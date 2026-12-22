import { randomUUID } from 'node:crypto';
import { createEventRegistry } from '@fluvo/core';
import {
  markedMenuEventTypes,
  registerVoiceModule,
  RETELL_FALLBACK_TEMPLATE_VERSION,
  RETELL_TEMPLATE_VERSION,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import {
  createFakeAgentAdmin,
  createFakeCallHistory,
  createFakeFallbackAgentAdmin,
} from '@fluvo/module-voice/testing';
import type { VoiceAgentRole } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Modul `voice` am Verteiler (ADR 0056 Punkt 4, ADR 0068 Punkt 6): Es meldet sich unter seinem Schluessel an und hoert
// genau auf die markierenden Kartenereignisse und auf eine neue zweite Nummer des Restaurants, je eines mit einem
// Handler, nie auf alle. Den Abgleich-Takt gibt es nur mit Einstellungen fuer den Abgleich: alle 30 Sekunden; den des
// Notfall-Agenten nur, wenn diese den Notfall-Teil tragen; ebenso beim Drift-Abgleich. Was Handler und Takt tun, pruefen sync-events.db.test.ts und
// sync-timer.db.test.ts.

function syncDeps(): VoiceAgentSyncDeps {
  return {
    admin: createFakeAgentAdmin(),
    serverBaseUrl: 'https://fluvo-test.invalid',
    autoPublish: 'off',
    now: () => new Date('2026-12-04T09:00:00.000Z'),
    newLeaseToken: () => randomUUID(),
  };
}

describe('voice module', () => {
  it('registers under the key voice and listens to exactly the marking menu events and a new second number, never to all', () => {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, {});
    });

    const [voice] = registry.modules();
    expect(voice?.key).toBe('voice');
    const types = voice?.handlers.map((registered) => registered.type) ?? [];
    expect(types).not.toContain('*');
    expect([...types].sort()).toEqual(
      [...markedMenuEventTypes(), 'tenant.transfer_phone_changed'].sort(),
    );
    expect(new Set(types).size).toBe(types.length);
  });

  it('without sync settings it has no timer: the markings still come, the provider is never called', () => {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, {});
    });
    expect(registry.timers()).toEqual([]);
    expect(registry.modules()[0]?.handlers.length).toBeGreaterThan(0);
  });

  it('with sync settings it adds one timer, every 30 seconds', () => {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, { sync: { deps: syncDeps() } });
    });
    expect(
      registry.timers().map((t) => ({ module: t.moduleKey, name: t.name, every: t.intervalMs })),
    ).toEqual([{ module: 'voice', name: 'voice_sync', every: 30_000 }]);
  });

  it('with a call history it adds the call audit, and with drift settings the drift check, each every 60 seconds', () => {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, {
        sync: { deps: syncDeps() },
        callAudit: { history: createFakeCallHistory() },
        drift: { deps: syncDeps() },
      });
    });
    expect(
      registry.timers().map((t) => ({ module: t.moduleKey, name: t.name, every: t.intervalMs })),
    ).toEqual([
      { module: 'voice', name: 'voice_sync', every: 30_000 },
      { module: 'voice', name: 'voice_call_audit', every: 60_000 },
      { module: 'voice', name: 'voice_drift', every: 60_000 },
    ]);
  });

  it('without a call history there is no call audit, without drift settings no drift check', () => {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, { sync: { deps: syncDeps() } });
    });
    expect(registry.timers().map((t) => t.name)).toEqual(['voice_sync']);
  });
});

describe('voice module with a fallback agent', () => {
  const NOW = new Date('2026-12-04T09:00:00.000Z');

  function withFallback(): VoiceAgentSyncDeps {
    return {
      ...syncDeps(),
      fallback: {
        admin: createFakeFallbackAgentAdmin(),
        readTransferNumber: () => Promise.resolve(null),
      },
    };
  }

  it('adds a second timer for the fallback agent, every 30 seconds as well', () => {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, { sync: { deps: withFallback() } });
    });
    expect(registry.timers().map((t) => [t.moduleKey, t.name, t.intervalMs])).toEqual([
      ['voice', 'voice_sync', 30_000],
      ['voice', 'voice_fallback_sync', 30_000],
    ]);
  });

  it('each timer asks for its own role, with the template version of its own port and at most 5 restaurants', async () => {
    const asked: [Date, VoiceAgentRole, number, number][] = [];
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, {
        sync: {
          deps: withFallback(),
          listDueTenants: (now, role, templateVersion, limit) => {
            asked.push([now, role, templateVersion, limit]);
            return Promise.resolve([]);
          },
        },
      });
    });

    for (const timer of registry.timers()) await timer.listTenants(NOW);

    expect(asked).toEqual([
      [NOW, 'order', RETELL_TEMPLATE_VERSION, 5],
      [NOW, 'fallback', RETELL_FALLBACK_TEMPLATE_VERSION, 5],
    ]);
  });

  it('adds a second timer for the drift check of the fallback agent, every 60 seconds as well', () => {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, { drift: { deps: withFallback() } });
    });
    expect(registry.timers().map((t) => [t.moduleKey, t.name, t.intervalMs])).toEqual([
      ['voice', 'voice_drift', 60_000],
      ['voice', 'voice_fallback_drift', 60_000],
    ]);
  });

  it('each drift timer asks for its own role and at most 3 restaurants', async () => {
    const asked: [Date, VoiceAgentRole, number][] = [];
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, {
        drift: {
          deps: withFallback(),
          listDueTenants: (now, role, limit) => {
            asked.push([now, role, limit]);
            return Promise.resolve([]);
          },
        },
      });
    });

    for (const timer of registry.timers()) await timer.listTenants(NOW);

    expect(asked).toEqual([
      [NOW, 'order', 3],
      [NOW, 'fallback', 3],
    ]);
  });
});
