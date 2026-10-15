import { type OrderStatus, type UserRole } from '@fluvo/schemas';

// Storno-Recht. Es haengt am Merkmal „Zahlung erfasst", nicht allein am Zustand: die Annahme storniert
// frei, solange die Bestellung `received` und unbezahlt ist; danach oder aus einem Endzustand nur der
// Inhaber. `payment_recorded` leitet der aufrufende Befehl aus `order_collections` ab (ADR 0023).
export interface CancelRightInput {
  readonly role: UserRole;
  readonly status: OrderStatus;
  readonly payment_recorded: boolean;
}

// 'invalid' statt 'forbidden' fuer `ended_unpaid`/`cancelled`: von dort storniert niemand, der
// Uebergang selbst ist ungueltig. Der Unterschied steuert das Befehls-Ergebnis.
export type CancelRight = 'allowed' | 'forbidden' | 'invalid';

export function mayCancel({ role, status, payment_recorded }: CancelRightInput): CancelRight {
  switch (status) {
    case 'received':
      // Annahme nur ohne erfasste Zahlung; der Inhaber immer.
      if (role === 'owner') return 'allowed';
      return payment_recorded ? 'forbidden' : 'allowed';
    case 'delivered':
    case 'handed_over':
      // Unabhaengig von der Zahlung: bei `delivered` gibt es im Piloten keine erfasste Zahlung
      // (ADR 0008).
      return role === 'owner' ? 'allowed' : 'forbidden';
    case 'ended_unpaid':
    case 'cancelled':
      return 'invalid';
  }
}
