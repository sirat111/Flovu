import { describe, expect, it } from 'vitest';
import { createEventRegistry, type ModuleTimer } from '../src/event-registry.js';

// Der Modulschluessel landet im Fehlercode der Outbox (`<schluessel>:handler_failed`, ADR 0056).
// Ein Schluessel, der dort nicht passt, soll schon bei der Anmeldung scheitern.
describe('createEventRegistry module keys', () => {
  it.each(['printing', 'kitchen_display', 'a'])('accepts the module key %j', (key) => {
    const registry = createEventRegistry();
    registry.module(key, () => {});
    expect(registry.modules().map((m) => m.key)).toEqual([key]);
  });

  it.each([
    '',
    'Printing',
    '1printing',
    'print ing',
    'print:ing',
    'a'.repeat(33),
    'Erika Beispiel',
  ])('rejects the module key %j at registration', (key) => {
    const registry = createEventRegistry();
    expect(() => registry.module(key, () => {})).toThrow('invalid module key');
    expect(registry.modules()).toEqual([]);
  });
});

// Takte der Module (ADR 0056 Punkt 5): Ein Modul meldet in seinem `ModuleContext` Takte an; das Verzeichnis sammelt sie
// mit dem Schluessel des Moduls, in Anmelde-Reihenfolge. Eine fehlerhafte Anmeldung scheitert laut beim Start.
describe('createEventRegistry module timers', () => {
  const timer = (name: string, intervalMs = 30_000): ModuleTimer => ({
    name,
    intervalMs,
    listTenants: () => Promise.resolve([]),
    runTenant: () => Promise.resolve({}),
  });

  it('collects the timers of each module with its key, in the order they were registered', () => {
    const registry = createEventRegistry();
    const first = timer('first_sync');
    const second = timer('second_watch', 60_000);
    const third = timer('third_sweep');
    registry.module('alpha', (ctx) => {
      ctx.timers.every(first);
      ctx.timers.every(second);
    });
    registry.module('beta', (ctx) => {
      ctx.timers.every(third);
    });

    expect(registry.timers()).toEqual([
      { ...first, moduleKey: 'alpha' },
      { ...second, moduleKey: 'alpha' },
      { ...third, moduleKey: 'beta' },
    ]);
  });

  it('a module that registers only handlers adds no timer', () => {
    const registry = createEventRegistry();
    registry.module('alpha', (ctx) => {
      ctx.events.on('order.created', () => Promise.resolve());
    });
    expect(registry.timers()).toEqual([]);
    expect(registry.modules().map((m) => m.key)).toEqual(['alpha']);
  });

  it.each(['', 'Sync', '1sync', 'voice sync', 'a'.repeat(33), 'Erika Beispiel'])(
    'rejects the timer name %j at registration',
    (name) => {
      const registry = createEventRegistry();
      expect(() =>
        registry.module('alpha', (ctx) => {
          ctx.timers.every(timer(name));
        }),
      ).toThrow('invalid timer');
      expect(registry.timers()).toEqual([]);
    },
  );

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects the interval %j at registration',
    (intervalMs) => {
      const registry = createEventRegistry();
      expect(() =>
        registry.module('alpha', (ctx) => {
          ctx.timers.every(timer('alpha_sync', intervalMs));
        }),
      ).toThrow('invalid timer');
    },
  );

  it('rejects a second timer with the same name, even from another module', () => {
    const registry = createEventRegistry();
    registry.module('alpha', (ctx) => {
      ctx.timers.every(timer('shared_sync'));
    });
    expect(() =>
      registry.module('beta', (ctx) => {
        ctx.timers.every(timer('shared_sync'));
      }),
    ).toThrow('invalid timer');
    expect(registry.timers().map((t) => t.moduleKey)).toEqual(['alpha']);
  });
});
