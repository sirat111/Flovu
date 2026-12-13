import { randomUUID } from 'node:crypto';
import { createEventRegistry } from '@fluvo/core';
import {
  markedMenuEventTypes,
  registerVoiceModule,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import { createFakeAgentAdmin, createFakeCallHistory } from '@fluvo/module-voice/testing';
import { describe, expect, it } from 'vitest';

// Modul `voice` am Verteiler (ADR 0056 Punkt 4, ADR 0068 Punkt 6): Es meldet sich unter seinem Schluessel an und hoert
// genau auf die markierenden Kartenereignisse, je eines mit einem Handler, nie auf alle. Den Abgleich-Takt gibt es nur
// mit Einstellungen fuer den Abgleich: alle 30 Sekunden. Was Handler und Takt tun, pruefen sync-events.db.test.ts und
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
  it('registers under the key voice and listens to exactly the marking menu events, never to all', () => {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(ctx, {});
    });

    const [voice] = registry.modules();
    expect(voice?.key).toBe('voice');
    const types = voice?.handlers.map((registered) => registered.type) ?? [];
    expect(types).not.toContain('*');
    expect([...types].sort()).toEqual([...markedMenuEventTypes()].sort());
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
