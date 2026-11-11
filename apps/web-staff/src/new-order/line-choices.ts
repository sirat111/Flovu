import { SINGLE_PRICE_VARIANT_NAME, type OrderingMenuItem, type QuoteLine } from '@fluvo/schemas';
import {
  missingChoiceGroup,
  openPieces,
  type DraftLine,
  type OrderDraft,
  type PieceGroup,
} from './order-draft';

// Pflicht-Auswahl am Zettel (ADR 0055), gleich auf „Neue Bestellung“ und beim Ändern: Die Wahl steht nur mit ihrem
// Namen hinter Gericht und Größe, ohne „+“. Eine offene Gruppe markiert die Position und sperrt das Weitergehen.

// Der Einheitspreis eines Gerichts ohne Größen heißt „Standard“ (ADR 0054); angezeigt wird er nie, die Wahl steht
// dann direkt hinter dem Gericht (ADR 0055, wie im Prototyp).
export function shownVariantName(name: string | null): string | null {
  return name === null || name === SINGLE_PRICE_VARIANT_NAME ? null : name;
}

// Gericht mit Größe für Ansagen und Zeilen: „Standard“ fällt weg.
export function withSize(label: string, variantName: string | null): string {
  const size = shownVariantName(variantName);
  return size === null ? label : `${label}, ${size}`;
}

// Markierung einer offenen Pflicht-Auswahl, gleich am Zettel und im Blatt.
export function choiceOpenText(groupName: string): string {
  return `${groupName} wählen`;
}

// Bitte im Blatt, über der offenen Gruppe (wie im Prototyp).
export function choiceAskText(groupName: string): string {
  return `Bitte ${groupName} wählen.`;
}

// Namen der Wahl in der Reihenfolge der Gruppen: aus der Karte, ohne sie aus der passenden Zeile der Rechnung.
export function choiceNamesOf(
  item: OrderingMenuItem | undefined,
  choiceIds: readonly string[],
  serverLine: QuoteLine | undefined,
): readonly string[] {
  if (item === undefined) return serverLine?.choices_snapshot.map((choice) => choice.name) ?? [];
  return item.choice_groups.flatMap((group) =>
    group.choices.filter((choice) => choiceIds.includes(choice.id)).map((choice) => choice.name),
  );
}

// Die offene Gruppe einer Position als Markierung; `null`: bestimmt oder Karte unbekannt.
export function openChoiceText(item: OrderingMenuItem | undefined, line: DraftLine): string | null {
  if (item === undefined) return null;
  const group = missingChoiceGroup(line, item.choice_groups);
  return group === null ? null : choiceOpenText(group.name);
}

// Nach dem Aufnehmen eines Gerichts mit Pflicht-Auswahl öffnet das Blatt der neuen Position gleich mit der Wahl oben,
// auf „Neue Bestellung“ wie beim Ändern. `null`: kein Gericht mit Wahl, oder das Blatt geht nicht auf.
export function sheetForNewChoice(
  draft: OrderDraft,
  lineId: string | null,
  item: OrderingMenuItem,
): PieceGroup | null {
  if (lineId === null || item.choice_groups.length === 0) return null;
  const opening = openPieces(draft, lineId);
  return opening.ok ? opening.group : null;
}

// Die Ansage dazu: die erste Gruppe, um die es geht.
export function choiceAskAfterAdd(item: OrderingMenuItem): string {
  const first = item.choice_groups[0];
  return first === undefined ? '' : ` ${choiceAskText(first.name)}`;
}

// Warum es nicht weitergeht: die erste Position mit offener Wahl. `null`: keine.
export function choiceBlockText(
  lines: readonly DraftLine[],
  itemOf: (line: DraftLine) => OrderingMenuItem | undefined,
): string | null {
  for (const line of lines) {
    const item = itemOf(line);
    if (item === undefined) continue;
    const group = missingChoiceGroup(line, item.choice_groups);
    if (group !== null) return `Erst wählen: ${group.name} bei ${item.name}.`;
  }
  return null;
}
