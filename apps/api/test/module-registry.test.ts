import { randomUUID } from 'node:crypto';
import { createFakeAgentAdmin, createFakeFallbackAgentAdmin } from '@fluvo/module-voice/testing';
import { describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';

// `apps/api` ist die einzige Stelle, die Module am Verteiler anmeldet (ADR 0056 Punkt 4). Der Server meldet das
// Druck-Modul und das Modul `voice` unter ihrem Entitlement-Schluessel an. Der Druck hat immer den Takt des Notdrucks
// (FA-06 2a). `voice` markiert immer bei Kartenereignissen; einen Abgleich-Takt hat es nur mit Einstellungen fuer den
// Abgleich (ADR 0068 Punkt 6). Druck und Telefon hoeren auf getrennte Ereignisse: Eine Outbox-Zeile hat einen Status
// fuer alle Abnehmer (ADR 0056 F-E).

const SYNC = {
  deps: {
    admin: createFakeAgentAdmin(),
    serverBaseUrl: 'https://fluvo-test.invalid',
    autoPublish: 'off',
    now: () => new Date('2026-12-04T09:00:00.000Z'),
    newLeaseToken: () => randomUUID(),
  },
} as const;

const timersOf = (registry: ReturnType<typeof createModuleRegistry>) =>
  registry.timers().map((t) => [t.moduleKey, t.name, t.intervalMs]);

describe('module registry of the server', () => {
  it('registers the printing module and the voice module under their keys, once each', () => {
    const keys = createModuleRegistry()
      .modules()
      .map((module) => module.key);
    expect(keys).toEqual(['printing', 'voice']);
  });

  it('builds a fresh registry each time, so two apps never share handlers', () => {
    expect(createModuleRegistry()).not.toBe(createModuleRegistry());
  });

  it('without sync settings only the printing module has a timer', () => {
    const printing = [['printing', 'print_timeout', 5_000]];
    expect(timersOf(createModuleRegistry())).toEqual(printing);
    expect(timersOf(createModuleRegistry({ voice: {} }))).toEqual(printing);
  });

  it('with sync settings the voice module has its sync timer, every 30 seconds', () => {
    expect(timersOf(createModuleRegistry({ voice: { sync: SYNC } }))).toEqual([
      ['printing', 'print_timeout', 5_000],
      ['voice', 'voice_sync', 30_000],
    ]);
  });

  it('with a fallback agent in the settings the voice module has a second sync and a second drift timer for it', () => {
    const fallback = {
      admin: createFakeFallbackAgentAdmin(),
      readTransferNumber: () => Promise.resolve(null),
    };
    const both = { deps: { ...SYNC.deps, fallback } };
    expect(timersOf(createModuleRegistry({ voice: { sync: both, drift: both } }))).toEqual([
      ['printing', 'print_timeout', 5_000],
      ['voice', 'voice_sync', 30_000],
      ['voice', 'voice_fallback_sync', 30_000],
      ['voice', 'voice_drift', 60_000],
      ['voice', 'voice_fallback_drift', 60_000],
    ]);
  });

  it('printing and voice listen to separate events, and neither to all of them', () => {
    const handlersOf = (key: string) =>
      createModuleRegistry()
        .modules()
        .find((module) => module.key === key)
        ?.handlers.map((handler) => handler.type) ?? [];
    const printing = handlersOf('printing');
    const voice = handlersOf('voice');

    expect(printing.length).toBeGreaterThan(0);
    expect(voice.length).toBeGreaterThan(0);
    expect([...printing, ...voice]).not.toContain('*');
    expect(printing.filter((type) => voice.includes(type))).toEqual([]);
  });
});
