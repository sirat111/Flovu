import { OPEN_STATES, type OrderStatus } from '@fluvo/schemas';

// Aenderungs-Recht (AP-023, FA-11/K3 Runde 64, ADR 0022 Punkt 5, fluvo-core-domain). Reine Funktion,
// DB-frei. Eine Aenderung (`order.amended`) ist NUR zulaessig, solange die Bestellung offen (`received`)
// UND keine Zahlung erfasst ist; sonst „nicht aenderbar". Das Recht haengt — wie beim Storno — am
// abgeleiteten Zustand und am Merkmal „Zahlung erfasst", NICHT an `status = 'received'` verdrahtet.
// `payment_recorded` wird hereingereicht — seit B3 (ADR 0023 Punkt 2) leitet der Kern es aus
// `order_collections` ab (wie bei `mayCancel`); diese reine Regel bleibt unveraendert.
export interface AmendRightInput {
  readonly status: OrderStatus;
  readonly payment_recorded: boolean;
}

// Zwei Ergebnisse (anders als `mayCancel`: hier gibt es keine Rollen-Unterscheidung — ist eine
// Aenderung zulaessig, darf sie jede berechtigte Rolle; eine Aenderung nach Zahlung geht fuer NIEMANDEN,
// eine inhaltliche Korrektur liefe dann ueber Storno + Neuanlage, K3-T25):
//  - 'allowed':       `received` und keine Zahlung erfasst,
//  - 'not_amendable': jeder andere Status ODER Zahlung erfasst → typisierte Ablehnung, nie stumm.
export type AmendRight = 'allowed' | 'not_amendable';

export function mayAmend({ status, payment_recorded }: AmendRightInput): AmendRight {
  // „Offen" ueber die abgeleitete Menge `OPEN_STATES`, NICHT `status === 'received'` verdrahtet
  // (ADR 0022 Punkt 5, K3-Zukunftssicherheit): ein spaeter eingeschobener Zwischenzustand zaehlt
  // automatisch als offen. Zusaetzlich darf keine Zahlung erfasst sein.
  if (OPEN_STATES.includes(status) && !payment_recorded) return 'allowed';
  return 'not_amendable';
}
