import { OPEN_STATES, type OrderStatus } from '@fluvo/schemas';

// Eine Aenderung ist nur zulaessig, solange die Bestellung offen und keine Zahlung erfasst ist
// (ADR 0022). `payment_recorded` leitet der aufrufende Befehl aus `order_collections` ab.
export interface AmendRightInput {
  readonly status: OrderStatus;
  readonly payment_recorded: boolean;
}

// Anders als `mayCancel` ohne Rollen-Unterscheidung: nach einer Zahlung darf niemand aendern, eine
// Korrektur laeuft dann ueber Storno und Neuanlage.
export type AmendRight = 'allowed' | 'not_amendable';

export function mayAmend({ status, payment_recorded }: AmendRightInput): AmendRight {
  // `OPEN_STATES` statt `status === 'received'`: ein spaeter eingeschobener Zwischenzustand zaehlt so
  // automatisch als offen.
  if (OPEN_STATES.includes(status) && !payment_recorded) return 'allowed';
  return 'not_amendable';
}
