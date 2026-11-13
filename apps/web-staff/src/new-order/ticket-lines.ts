import type { OrderingMenuItem, QuoteLine } from '@fluvo/schemas';
import { choiceNamesOf, openChoiceText, shownVariantName } from './line-choices';
import type { MenuEntry } from './menu-entries';
import { itemLabel, type MenuState } from './MenuPanel';
import type { OrderDraft } from './order-draft';
import type { TicketLine } from './OrderTicket';
import { removalLabels } from './WithoutSection';

// Zeilen des Bestellzettels: Name, Wahl, Weggelassenes, Extras und Notiz je Position, aus der geladenen
// Karte, sonst aus der Rechnung des Servers, sonst mit einem Platzhalter, der den Stand nennt.

// Gewählte Extras einer Position als „+ Name“: aus der Karte (in deren Reihenfolge; ein Extra, das nicht
// mehr darauf steht, als solches benannt), sonst aus der Rechnung des Servers, sonst ein Hinweis — nie
// still nichts, wenn Extras gewählt sind.
export function extrasOf(
  item: OrderingMenuItem | undefined,
  optionIds: readonly string[],
  serverLine: QuoteLine | undefined,
  menu: MenuState,
): string[] {
  if (optionIds.length === 0) return [];
  if (item !== undefined) {
    const known = item.options
      .filter((option) => optionIds.includes(option.id))
      .map((option) => `+ ${option.name}`);
    const gone = optionIds.filter((id) => !item.options.some((option) => option.id === id));
    return [...known, ...gone.map(() => '+ Extra (nicht mehr auf der Karte)')];
  }
  if (serverLine !== undefined && serverLine.options_snapshot.length > 0) {
    return serverLine.options_snapshot.map((option) => `+ ${option.name}`);
  }
  return [menu.kind === 'ready' ? 'Extras gewählt' : 'Extras gewählt, Karte nicht geladen'];
}

// Weggelassenes einer Position als „− Name“: aus der Karte, sonst aus der Rechnung des Servers, sonst ein
// Hinweis — nie still nichts, wenn etwas weggelassen ist.
export function removalsOf(
  item: OrderingMenuItem | undefined,
  removedIngredientIds: readonly string[],
  serverLine: QuoteLine | undefined,
  menu: MenuState,
): readonly string[] {
  if (removedIngredientIds.length === 0) return [];
  if (item !== undefined) return removalLabels(item, removedIngredientIds);
  if (serverLine !== undefined && serverLine.removals_snapshot.length > 0) {
    return serverLine.removals_snapshot.map((removal) => `− ${removal.name}`);
  }
  return [
    menu.kind === 'ready' ? 'Zutaten weggelassen' : 'Zutaten weggelassen, Karte nicht geladen',
  ];
}

// Name einer Position: aus der Karte, sonst aus der Rechnung des Servers, sonst ein Platzhalter, der den
// Stand nennt.
export function lineLabel(
  entry: MenuEntry | undefined,
  serverLine: QuoteLine | undefined,
  menu: MenuState,
): string {
  if (entry !== undefined) {
    const size = shownVariantName(entry.variant.name);
    return size === null ? itemLabel(entry.item) : `${itemLabel(entry.item)}, ${size}`;
  }
  if (serverLine !== undefined) {
    const name = itemLabel({ item_number: serverLine.item_number, name: serverLine.item_name });
    const size = shownVariantName(serverLine.variant_name);
    return size === null ? name : `${name}, ${size}`;
  }
  if (menu.kind === 'ready') return 'Artikel nicht mehr auf der Karte';
  if (menu.kind === 'loading') return 'Artikel (Karte wird geladen)';
  return 'Artikel (Karte nicht geladen)';
}

// Name je Stelle des Zettels und die Zeilen, wie der Zettel sie zeigt. `serverLines`: die Zeilen der
// Rechnung, nur wenn sie zum Zettel passen.
export function ticketLinesOf(
  draft: OrderDraft,
  entries: ReadonlyMap<string, MenuEntry>,
  serverLines: readonly QuoteLine[] | null,
  menu: MenuState,
) {
  const labelOf = (index: number): string => {
    const line = draft.lines[index];
    return lineLabel(
      line === undefined ? undefined : entries.get(line.variantId),
      serverLines?.[index],
      menu,
    );
  };
  const lines: readonly TicketLine[] = draft.lines.map((line, index) => ({
    lineId: line.lineId,
    // Die Wahl nur mit ihrem Namen hinter Gericht und Größe (ADR 0055).
    label: [
      labelOf(index),
      ...choiceNamesOf(entries.get(line.variantId)?.item, line.choiceIds, serverLines?.[index]),
    ].join(', '),
    quantity: line.quantity,
    extras: [
      ...removalsOf(
        entries.get(line.variantId)?.item,
        line.removedIngredientIds,
        serverLines?.[index],
        menu,
      ),
      ...extrasOf(entries.get(line.variantId)?.item, line.optionIds, serverLines?.[index], menu),
    ],
    note: line.note.trim(),
    open: openChoiceText(entries.get(line.variantId)?.item, line),
  }));
  return { labelOf, lines };
}
