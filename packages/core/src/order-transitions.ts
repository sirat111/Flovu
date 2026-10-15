import { type OrderStatus } from '@fluvo/schemas';

// Zustandsmaschine der Bestellung im Piloten: nur vorwaerts, Storno als eigener Pfad mit eigener
// Rechteregel (cancel-right.ts). Weitere Zustaende (`in_kitchen`, `ready`, …) werden spaeter zwischen
// `received` und die Enden eingeschoben. Diese Tabelle ist die einzige Stelle der Uebergangswahrheit,
// es gibt keinen DB-Trigger dafuer.
const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  received: ['delivered', 'handed_over', 'ended_unpaid', 'cancelled'],
  delivered: ['cancelled'],
  handed_over: ['cancelled'],
  ended_unpaid: [],
  cancelled: [],
};

// 'already_in_target' ist kein Fehler: ein Doppelklick bleibt wirkungslos.
export type TransitionCheck = 'allowed' | 'already_in_target' | 'invalid';

export function canTransition(from: OrderStatus, to: OrderStatus): TransitionCheck {
  if (from === to) return 'already_in_target';
  return TRANSITIONS[from].includes(to) ? 'allowed' : 'invalid';
}
