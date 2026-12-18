import { describe, expect, it } from 'vitest';
import { createInboundFloodGate } from '../src/routes/voice-inbound-flood.js';

// Flut-Bremse vor dem Abheben, nur im Speicher: je Restaurant getrennt, je Anruf-ID einmal gezaehlt, frei mit dem Ende
// des Anrufs oder nach zehn Minuten. Pruefen und Halten geschieht in einem Schritt (`tryHold`), damit zwei fast
// gleichzeitige Anrufe nicht beide den letzten freien Platz nehmen. Die Uhr kommt herein. Erfundene Kennungen.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TEN_MINUTES_MS = 10 * 60_000;
const HIGH = 1_000;
const TENANT_A = '00000000-0000-4000-8000-00000000000a';
const TENANT_B = '00000000-0000-4000-8000-00000000000b';

const at = (ms: number): Date => new Date(T0.getTime() + ms);

function gate() {
  return createInboundFloodGate({ ttlMs: TEN_MINUTES_MS });
}

describe('inbound flood gate', () => {
  it('counts each held call of a restaurant', () => {
    const flood = gate();
    for (let i = 1; i <= 6; i += 1) {
      expect(flood.tryHold(TENANT_A, `call_a_${i}`, HIGH, T0)).toBe(true);
    }
    expect(flood.active(TENANT_A, T0)).toBe(6);
  });

  it('counts the same call id only once', () => {
    const flood = gate();
    expect(flood.tryHold(TENANT_A, 'call_a_1', HIGH, T0)).toBe(true);
    expect(flood.tryHold(TENANT_A, 'call_a_1', HIGH, at(1_000))).toBe(true);
    expect(flood.active(TENANT_A, at(1_000))).toBe(1);
  });

  it('keeps restaurants apart', () => {
    const flood = gate();
    for (let i = 1; i <= 5; i += 1) flood.tryHold(TENANT_A, `call_a_${i}`, HIGH, T0);
    flood.tryHold(TENANT_B, 'call_b_1', HIGH, T0);
    expect(flood.active(TENANT_A, T0)).toBe(5);
    expect(flood.active(TENANT_B, T0)).toBe(1);
  });

  it('the end of a call frees its place, only in its own restaurant', () => {
    const flood = gate();
    flood.tryHold(TENANT_A, 'call_a_1', HIGH, T0);
    flood.tryHold(TENANT_A, 'call_a_2', HIGH, T0);
    flood.tryHold(TENANT_B, 'call_b_1', HIGH, T0);
    flood.release(TENANT_A, 'call_a_1');
    flood.release(TENANT_B, 'call_a_2');
    flood.release(TENANT_A, 'call_unknown');
    expect(flood.active(TENANT_A, T0)).toBe(1);
    expect(flood.active(TENANT_B, T0)).toBe(1);
  });

  it('a call without an end counts for ten minutes, then no longer', () => {
    const flood = gate();
    flood.tryHold(TENANT_A, 'call_a_1', HIGH, T0);
    flood.tryHold(TENANT_A, 'call_a_2', HIGH, at(60_000));
    expect(flood.active(TENANT_A, at(TEN_MINUTES_MS - 1))).toBe(2);
    expect(flood.active(TENANT_A, at(TEN_MINUTES_MS))).toBe(1);
    expect(flood.active(TENANT_A, at(TEN_MINUTES_MS + 60_000))).toBe(0);
  });

  it('a restaurant without calls has none', () => {
    expect(gate().active(TENANT_B, T0)).toBe(0);
  });

  it('tryHold grants a place while there is room and holds it atomically', () => {
    const flood = gate();
    for (let i = 1; i <= 4; i += 1) {
      expect(flood.tryHold(TENANT_A, `call_a_${i}`, 5, T0)).toBe(true);
    }
    // Der letzte freie Platz geht an genau einen: Von zwei weiteren Anrufen bekommt nur der erste ihn.
    expect(flood.tryHold(TENANT_A, 'call_a_fifth', 5, T0)).toBe(true);
    expect(flood.tryHold(TENANT_A, 'call_a_sixth', 5, T0)).toBe(false);
    expect(flood.active(TENANT_A, T0)).toBe(5);
  });

  it('tryHold on the same call id keeps its place without taking a second', () => {
    const flood = gate();
    for (let i = 1; i <= 5; i += 1) flood.tryHold(TENANT_A, `call_a_${i}`, 5, T0);
    // Voll, aber die Wiederholung desselben Anrufs behaelt ihren Platz.
    expect(flood.tryHold(TENANT_A, 'call_a_3', 5, at(1_000))).toBe(true);
    expect(flood.active(TENANT_A, at(1_000))).toBe(5);
  });
});
