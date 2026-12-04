import { describe, expect, it } from 'vitest';
import { sqlstateOf } from '../src/sqlstate.js';

// Aus einem Fehler geht nur ein gueltiger SQLSTATE hinaus, nie die Meldung (Regel 8). Drizzle huellt den Treiberfehler
// ein; dann steht der Code an der Ursache. Die Funktion laeuft im Fehlerpfad und wirft nie.

describe('sqlstateOf', () => {
  it('reads the SQLSTATE of a driver error', () => {
    expect(sqlstateOf(Object.assign(new Error('Testkunde (erfunden)'), { code: '40001' }))).toBe(
      '40001',
    );
  });

  it('reads the SQLSTATE at the cause of a wrapped error', () => {
    const cause = Object.assign(new Error('inner'), { code: '55P03' });
    expect(sqlstateOf(new Error('outer', { cause }))).toBe('55P03');
  });

  it.each([
    ['a code that is no SQLSTATE', Object.assign(new Error('x'), { code: 'EPIPE' })],
    ['an error without code', new Error('x')],
    ['no error at all', 'x'],
    ['nothing', undefined],
  ])('gives nothing for %s', (_label, error) => {
    expect(sqlstateOf(error)).toBeUndefined();
  });

  it('never throws, not even when reading the error throws', () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error('trap');
        },
        has() {
          throw new Error('trap');
        },
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
        ownKeys() {
          throw new Error('trap');
        },
      },
    );
    expect(() => sqlstateOf(hostile)).not.toThrow();
    expect(sqlstateOf(hostile)).toBeUndefined();
  });
});
