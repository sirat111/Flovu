import { type OrderStatus, type UserRole } from '@fluvo/schemas';

// Storno-Recht (AP-022, K3-Sonderfall, fluvo-core-domain). Reine Funktion, DB-frei. Das Recht haengt
// am Merkmal „Zahlung erfasst", NICHT am Zustand: Die Annahme storniert frei, solange `received` und
// KEINE Zahlung erfasst ist; sobald eine Zahlung erfasst ist ODER die Bestellung in einem Endzustand
// steht, storniert nur der Inhaber. `payment_recorded` wird hereingereicht — seit B3 (ADR 0023 Punkt 2)
// leitet der Kern es aus `order_collections` ab (Existenz einer Kassierung) und reicht es hier herein;
// diese reine Regel bleibt unveraendert (nur die Herkunft des Booleans wechselte).
export interface CancelRightInput {
  readonly role: UserRole;
  readonly status: OrderStatus;
  readonly payment_recorded: boolean;
}

// Drei Ergebnisse:
//  - 'allowed': diese Rolle darf aus diesem Zustand stornieren,
//  - 'forbidden': strukturell stornierbar, aber nicht durch diese Rolle (Rechte-Guard),
//  - 'invalid': aus einem Ende (`ended_unpaid`/`cancelled`) storniert NIEMAND — der Uebergang ist
//    ungueltig (NICHT forbidden; der Unterschied steuert das Befehls-Ergebnis).
export type CancelRight = 'allowed' | 'forbidden' | 'invalid';

export function mayCancel({ role, status, payment_recorded }: CancelRightInput): CancelRight {
  switch (status) {
    case 'received':
      // Annahme nur ohne erfasste Zahlung; der Inhaber immer.
      if (role === 'owner') return 'allowed';
      return payment_recorded ? 'forbidden' : 'allowed';
    case 'delivered':
    case 'handed_over':
      // Storno aus einem Endzustand: nur der Inhaber (unabhaengig von der Zahlung — bei `delivered`
      // gibt es im Piloten keine erfasste Zahlung, ADR 0008).
      return role === 'owner' ? 'allowed' : 'forbidden';
    case 'ended_unpaid':
    case 'cancelled':
      return 'invalid';
  }
}
