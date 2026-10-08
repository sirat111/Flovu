import { describe, expect, it } from 'vitest';
// AP-022, Plan B2 (reine Funktion, DB-frei): `canTransition(from, to)` entscheidet jeden Uebergang
// der Piloten-Zustandsmaschine (K3, [FEST 4]). Drei Ergebnisse, erschoepfend fuer alle 5×5
// Kombinationen:
//   'allowed'            — gueltiger Vorwaerts-/Storno-Uebergang,
//   'already_in_target'  — from === to: Zielzustand schon erreicht, KEIN Uebergang (Doppelklick),
//   'invalid'            — alles andere (Rueckwaerts, zwischen Enden, aus einem Ende heraus).
// Nur: received → delivered|handed_over|ended_unpaid|cancelled, delivered → cancelled,
// handed_over → cancelled. Rot aus dem richtigen Grund, solange `@fluvo/core` die Funktion nicht hat.
import { canTransition } from '@fluvo/core';

const STATES = ['received', 'delivered', 'handed_over', 'ended_unpaid', 'cancelled'] as const;
type State = (typeof STATES)[number];

const ALLOWED = new Set<`${State}->${State}`>([
  'received->delivered',
  'received->handed_over',
  'received->ended_unpaid',
  'received->cancelled',
  'delivered->cancelled',
  'handed_over->cancelled',
]);

function expected(from: State, to: State): 'allowed' | 'already_in_target' | 'invalid' {
  if (from === to) return 'already_in_target';
  return ALLOWED.has(`${from}->${to}`) ? 'allowed' : 'invalid';
}

describe('canTransition — exhaustive 5x5 transition table', () => {
  for (const from of STATES) {
    for (const to of STATES) {
      it(`${from} -> ${to} is ${expected(from, to)}`, () => {
        expect(canTransition(from, to)).toBe(expected(from, to));
      });
    }
  }
});

describe('canTransition — key properties', () => {
  it('allows all four ends out of received', () => {
    expect(canTransition('received', 'delivered')).toBe('allowed');
    expect(canTransition('received', 'handed_over')).toBe('allowed');
    expect(canTransition('received', 'ended_unpaid')).toBe('allowed');
    expect(canTransition('received', 'cancelled')).toBe('allowed');
  });

  it('allows cancellation only out of received, delivered and handed_over', () => {
    expect(canTransition('delivered', 'cancelled')).toBe('allowed');
    expect(canTransition('handed_over', 'cancelled')).toBe('allowed');
    expect(canTransition('ended_unpaid', 'cancelled')).toBe('invalid');
    expect(canTransition('cancelled', 'cancelled')).toBe('already_in_target');
  });

  it('never allows going backwards into received', () => {
    expect(canTransition('delivered', 'received')).toBe('invalid');
    expect(canTransition('handed_over', 'received')).toBe('invalid');
    expect(canTransition('ended_unpaid', 'received')).toBe('invalid');
    expect(canTransition('cancelled', 'received')).toBe('invalid');
  });

  it('never allows hopping between two ends', () => {
    expect(canTransition('delivered', 'handed_over')).toBe('invalid');
    expect(canTransition('handed_over', 'delivered')).toBe('invalid');
    expect(canTransition('delivered', 'ended_unpaid')).toBe('invalid');
  });
});
