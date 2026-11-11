import type { IncompleteMenuItem, OrderingMenu } from '@fluvo/schemas';

// Wie viele Artikel wegen unvollständiger Pflege auf der Karte fehlen; Annahme und Inhaber nennen dieselbe Zahl.
// Nur ganz fehlende Artikel zählen; ein fehlendes Extra oder eine fehlende Zutat lässt den Artikel auf der Karte.
const MISSING_ITEM_PROBLEMS: ReadonlySet<IncompleteMenuItem['problem']> = new Set([
  'no_size',
  'invalid_item',
  'invalid_category',
  'no_choice',
]);

export function missingItemCount(menu: OrderingMenu): number {
  return new Set(
    menu.incomplete
      .filter((entry) => MISSING_ITEM_PROBLEMS.has(entry.problem))
      .map((entry) => entry.item_id),
  ).size;
}
