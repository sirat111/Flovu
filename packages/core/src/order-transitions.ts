import { type OrderStatus } from '@fluvo/schemas';

// Zustandsmaschine der Bestellung im Piloten (AP-022, K3, [FEST 4], fluvo-core-domain). Reine Funktion,
// DB-frei — der Server entscheidet jeden Uebergang. Nur Vorwaerts; Storno als eigener Pfad (eigene
// Rechteregel, siehe cancel-right.ts). Die vollen Zustaende (`in_kitchen`/`ready`/`out_for_delivery`/
// `settled`) werden spaeter ZWISCHEN `received` und die Enden eingeschoben — die Tabelle hier ist die
// EINZIGE Stelle der Uebergangswahrheit (kein DB-Trigger, Regel 9).
const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  received: ['delivered', 'handed_over', 'ended_unpaid', 'cancelled'],
  delivered: ['cancelled'],
  handed_over: ['cancelled'],
  ended_unpaid: [],
  cancelled: [],
};

// Drei Ergebnisse, erschoepfend fuer jede Kombination:
//  - 'already_in_target': `from === to` → Zielzustand schon erreicht, KEIN Uebergang (Doppelklick
//    wirkungslos, kein Fehler),
//  - 'allowed': gueltiger Vorwaerts-/Storno-Uebergang,
//  - 'invalid': alles andere (Rueckwaerts, zwischen zwei Enden, aus einem Ende heraus) → abgelehnt,
//    nie stumm.
export type TransitionCheck = 'allowed' | 'already_in_target' | 'invalid';

export function canTransition(from: OrderStatus, to: OrderStatus): TransitionCheck {
  if (from === to) return 'already_in_target';
  return TRANSITIONS[from].includes(to) ? 'allowed' : 'invalid';
}
