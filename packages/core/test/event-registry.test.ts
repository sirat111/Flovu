import { describe, expect, it } from 'vitest';
import { createEventRegistry } from '../src/event-registry.js';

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
