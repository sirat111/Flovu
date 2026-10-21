// Ob eine Bestellung quittiert werden muss, entscheidet allein das Merkmal vom Server (ADR 0010): der
// Eingang legt Bestellungen von Hand schon quittiert an, der Kanal spielt hier keine Rolle. Die Regel
// steht nur hier, damit Leiste, Spalten und Blatt nicht auseinanderlaufen.
export function needsAcknowledgement(order: { readonly acknowledged: boolean }): boolean {
  return !order.acknowledged;
}
