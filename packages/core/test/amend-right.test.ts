import { describe, expect, it } from 'vitest';
// AP-023, Plan B1 (reine Funktion, DB-frei): `mayAmend({ status, payment_recorded })` ist das
// Aenderungs-Recht (FA-11/K3 Runde 64, ADR 0022 Punkt 5). Eine Aenderung ist NUR zulaessig, solange die
// Bestellung offen (`received`) UND keine Zahlung erfasst ist; sonst `not_amendable`. Zwei Ergebnisse:
//   'allowed'       — received und unbezahlt,
//   'not_amendable' — jeder Endzustand ODER received mit erfasster Zahlung (nie stumm).
// ROT AUS DEM RICHTIGEN GRUND, solange `@fluvo/core` die Funktion nur als Stub hat (wirft
// „not implemented") — die erschoepfende Matrix ist damit rot.
import { mayAmend } from '@fluvo/core';

const STATES = ['received', 'delivered', 'handed_over', 'ended_unpaid', 'cancelled'] as const;
type State = (typeof STATES)[number];

// Erwartung: nur `received` + unbezahlt ist aenderbar.
function expected(status: State, paymentRecorded: boolean): string {
  if (status === 'received' && !paymentRecorded) return 'allowed';
  return 'not_amendable';
}

describe('mayAmend — exhaustive status x payment_recorded matrix', () => {
  for (const status of STATES) {
    for (const payment_recorded of [false, true]) {
      it(`${status} / paid=${payment_recorded} -> ${expected(status, payment_recorded)}`, () => {
        expect(mayAmend({ status, payment_recorded })).toBe(expected(status, payment_recorded));
      });
    }
  }
});

describe('mayAmend — key rules', () => {
  it('allows amending a received, unpaid order', () => {
    expect(mayAmend({ status: 'received', payment_recorded: false })).toBe('allowed');
  });

  it('refuses amending a received order once payment is recorded (K3-T25)', () => {
    expect(mayAmend({ status: 'received', payment_recorded: true })).toBe('not_amendable');
  });

  it('refuses amending out of every end state', () => {
    for (const status of ['delivered', 'handed_over', 'ended_unpaid', 'cancelled'] as const) {
      expect(mayAmend({ status, payment_recorded: false })).toBe('not_amendable');
      expect(mayAmend({ status, payment_recorded: true })).toBe('not_amendable');
    }
  });
});
