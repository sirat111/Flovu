import type { DraftLine } from '../new-order/order-draft';

// Welche Zeilen des Zettels unberührt sind (ADR 0022, Nachtrag 2026-11-13). Eine unberührte Zeile geht als Verweis
// auf ihre eingefrorene Position hinaus: Der Server übernimmt sie mit ihrem Preis und prüft sie nicht gegen die
// Karte. Unberührt heißt: derselbe Inhalt wie eine Position der Bestellung (Gericht, Größe, Wahl, Extras,
// Weggelassenes). Menge und Notiz zählen nicht dazu, sie gehen mit dem Verweis mit. Vorschau und Speichern lesen
// dieselbe Zuordnung, sonst nennte die Vorschau eine andere Summe, als gespeichert wird.

export interface CarryOrigin {
  readonly positionNo: number;
  // Die Zeile, als die die Position auf dem Zettel steht.
  readonly lineId: string;
  readonly content: string;
}

// Extras und Weggelassenes sind eine Menge: Die Reihenfolge ändert den Inhalt nicht.
function contentOf(line: DraftLine): string {
  return JSON.stringify([
    line.itemId,
    line.variantId,
    [...line.choiceIds].sort(),
    [...line.optionIds].sort(),
    [...line.removedIngredientIds].sort(),
  ]);
}

export function carryOriginOf(line: DraftLine, positionNo: number): CarryOrigin {
  return { positionNo, lineId: line.lineId, content: contentOf(line) };
}

// Je Zeile des Zettels die Position, die sie übernimmt, oder `null` für eine neue oder geänderte Zeile. Jede
// Position wird höchstens einmal übernommen (der Server lehnt es sonst ab). Zuerst bekommt jede Zeile ihre eigene
// Position, dann nimmt eine Zeile mit gleichem Inhalt eine noch freie: So bleibt das unberührte Stück einer
// geteilten Position eingefroren, auch wenn es im Blatt eine neue Kennung bekommen hat. Die Zuordnung hängt nur an
// Kennung und Inhalt der Zeilen, nie an Menge oder Notiz.
export function carriedPositionsOf(
  origins: readonly CarryOrigin[],
  lines: readonly DraftLine[],
): readonly (number | null)[] {
  const contents = lines.map(contentOf);
  const taken = new Set<number>();
  const carried: (number | null)[] = lines.map(() => null);
  lines.forEach((line, index) => {
    const own = origins.find((origin) => origin.lineId === line.lineId);
    if (own === undefined || own.content !== contents[index]) return;
    carried[index] = own.positionNo;
    taken.add(own.positionNo);
  });
  lines.forEach((_, index) => {
    if (carried[index] !== null) return;
    const free = origins.find(
      (origin) => origin.content === contents[index] && !taken.has(origin.positionNo),
    );
    if (free === undefined) return;
    carried[index] = free.positionNo;
    taken.add(free.positionNo);
  });
  return carried;
}
