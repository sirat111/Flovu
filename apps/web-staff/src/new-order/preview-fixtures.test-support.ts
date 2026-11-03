import type { ItemTotal } from '@fluvo/schemas';

// Testaufbau für Antwort-Doubles der Vorschau: Summen je Gericht in der Form des Servers, je Gericht einmal in
// der Reihenfolge des ersten Auftretens. Die Beträge bestimmt der Test.
export function itemTotalsFor<Item extends { readonly item_id: string }>(
  items: readonly Item[],
  lineTotal: (item: Item, index: number) => number,
): readonly ItemTotal[] {
  const totals = new Map<string, number>();
  items.forEach((item, index) => {
    totals.set(item.item_id, (totals.get(item.item_id) ?? 0) + lineTotal(item, index));
  });
  return Array.from(totals, ([item_id, total_cents]) => ({ item_id, total_cents }));
}
