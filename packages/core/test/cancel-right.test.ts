import { describe, expect, it } from 'vitest';
// AP-022, Plan B2 (reine Funktion, DB-frei): `mayCancel({ role, status, payment_recorded })` ist das
// Storno-Recht am Merkmal „Zahlung erfasst", nicht am Zustand (K3-Sonderfall, fluvo-core-domain).
// Drei Ergebnisse:
//   'allowed'   — diese Rolle darf aus diesem Zustand stornieren,
//   'forbidden' — strukturell stornierbar, aber nicht durch diese Rolle (Rechte-Guard),
//   'invalid'   — aus einem Ende (`ended_unpaid`/`cancelled`) storniert NIEMAND (Uebergang ungueltig,
//                 NICHT forbidden — der Unterschied ist wichtig fuers Ergebnis des Befehls).
// Matrix: `annahme` nur aus `received` OHNE erfasste Zahlung; `owner` aus `received`
// (mit/ohne Zahlung), `delivered`, `handed_over`. Rot, solange `@fluvo/core` die Funktion nicht hat.
import { mayCancel } from '@fluvo/core';

const STATES = ['received', 'delivered', 'handed_over', 'ended_unpaid', 'cancelled'] as const;
type State = (typeof STATES)[number];
type Role = 'owner' | 'annahme';

function expected(role: Role, status: State, paymentRecorded: boolean): string {
  if (status === 'ended_unpaid' || status === 'cancelled') return 'invalid';
  if (status === 'received') {
    if (role === 'owner') return 'allowed';
    return paymentRecorded ? 'forbidden' : 'allowed';
  }
  // delivered / handed_over — Storno aus Endzustand: nur Inhaber (unabhaengig von der Zahlung).
  return role === 'owner' ? 'allowed' : 'forbidden';
}

describe('mayCancel — exhaustive role x status x payment_recorded matrix', () => {
  for (const role of ['owner', 'annahme'] as const) {
    for (const status of STATES) {
      for (const payment_recorded of [false, true]) {
        it(`${role} / ${status} / paid=${payment_recorded} -> ${expected(role, status, payment_recorded)}`, () => {
          expect(mayCancel({ role, status, payment_recorded })).toBe(
            expected(role, status, payment_recorded),
          );
        });
      }
    }
  }
});

describe('mayCancel — key rules', () => {
  it('annahme may cancel received only without a recorded payment', () => {
    expect(mayCancel({ role: 'annahme', status: 'received', payment_recorded: false })).toBe(
      'allowed',
    );
    expect(mayCancel({ role: 'annahme', status: 'received', payment_recorded: true })).toBe(
      'forbidden',
    );
  });

  it('only the owner may cancel out of an end state', () => {
    expect(mayCancel({ role: 'owner', status: 'delivered', payment_recorded: false })).toBe(
      'allowed',
    );
    expect(mayCancel({ role: 'annahme', status: 'delivered', payment_recorded: false })).toBe(
      'forbidden',
    );
  });

  it('nobody can cancel out of ended_unpaid or cancelled (invalid, not forbidden)', () => {
    expect(mayCancel({ role: 'owner', status: 'ended_unpaid', payment_recorded: false })).toBe(
      'invalid',
    );
    expect(mayCancel({ role: 'owner', status: 'cancelled', payment_recorded: false })).toBe(
      'invalid',
    );
  });
});
