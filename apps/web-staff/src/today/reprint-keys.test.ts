import { describe, expect, it } from 'vitest';
import { createReprintKeys } from './reprint-keys';

// Behaltene Idempotenz-Schlüssel des Nachdrucks je Bestellung und Exemplar, nur im Arbeitsspeicher.

const ORDER_A = '0c0c0c0c-0c0c-4c0c-8c0c-0000000008a1';
const ORDER_B = '0c0c0c0c-0c0c-4c0c-8c0c-0000000008b2';
const KEY_1 = '11111111-1111-4111-8111-111111111111';
const KEY_2 = '22222222-2222-4222-8222-222222222222';

describe('createReprintKeys', () => {
  it('kennt ohne behaltenen Schlüssel keinen', () => {
    const keys = createReprintKeys();

    expect(keys.kept(ORDER_A, 'single')).toBeNull();
  });

  it('gibt den behaltenen Schlüssel für dieselbe Bestellung und dasselbe Exemplar zurück', () => {
    const keys = createReprintKeys();

    keys.keep(ORDER_A, 'station', KEY_1);

    expect(keys.kept(ORDER_A, 'station')).toBe(KEY_1);
  });

  it('trennt Bestellungen und Exemplare', () => {
    const keys = createReprintKeys();

    keys.keep(ORDER_A, 'station', KEY_1);
    keys.keep(ORDER_B, 'fahrer_kunde', KEY_2);

    expect(keys.kept(ORDER_A, 'fahrer_kunde')).toBeNull();
    expect(keys.kept(ORDER_B, 'station')).toBeNull();
    expect(keys.kept(ORDER_A, 'station')).toBe(KEY_1);
    expect(keys.kept(ORDER_B, 'fahrer_kunde')).toBe(KEY_2);
  });

  it('verbraucht nur den Schlüssel, der gerade behalten ist', () => {
    const keys = createReprintKeys();
    keys.keep(ORDER_A, 'single', KEY_2);

    keys.release(ORDER_A, 'single', KEY_1);
    expect(keys.kept(ORDER_A, 'single')).toBe(KEY_2);

    keys.release(ORDER_A, 'single', KEY_2);
    expect(keys.kept(ORDER_A, 'single')).toBeNull();
  });

  it('lässt beim Verbrauchen die anderen Exemplare stehen', () => {
    const keys = createReprintKeys();
    keys.keep(ORDER_A, 'station', KEY_1);
    keys.keep(ORDER_A, 'fahrer_kunde', KEY_2);

    keys.release(ORDER_A, 'station', KEY_1);

    expect(keys.kept(ORDER_A, 'station')).toBeNull();
    expect(keys.kept(ORDER_A, 'fahrer_kunde')).toBe(KEY_2);
  });
});
