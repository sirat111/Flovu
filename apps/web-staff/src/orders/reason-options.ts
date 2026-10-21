import type { CancelReason, EndedUnpaidReason, OrderType } from '@fluvo/schemas';

// Welche Gründe die Annahme anbietet (Reihenfolge wie im Prototyp, shared/data.js). Die Codes kommen
// aus den Schema-Unions; ob ein Grund im Einzelfall erlaubt ist, entscheidet der Kern. „reklamation"
// fehlt: sie ist dem Inhaber aus einem Endzustand vorbehalten, die Übersicht zeigt nur offene
// Bestellungen.

export const CANCEL_REASON_OPTIONS: readonly CancelReason[] = [
  'kunde_abgesagt',
  'fehleingabe',
  'artikel_nicht_lieferbar',
  'restaurant_kann_nicht_liefern',
  'sonstiges',
];

// „Nicht zustellbar" gibt es nur bei Lieferung, „nicht abgeholt" nur am Tresen.
const UNPAID_REASONS: Readonly<Record<OrderType, readonly EndedUnpaidReason[]>> = {
  delivery: ['nicht_zustellbar', 'annahme_verweigert', 'sonstiges'],
  pickup: ['nicht_abgeholt', 'annahme_verweigert', 'sonstiges'],
  takeaway: ['nicht_abgeholt', 'annahme_verweigert', 'sonstiges'],
};

export function unpaidReasonOptions(orderType: OrderType): readonly EndedUnpaidReason[] {
  return UNPAID_REASONS[orderType];
}
