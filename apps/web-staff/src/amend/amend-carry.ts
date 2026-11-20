import type { DraftCombo, DraftLine } from '../new-order/order-draft';

// Welche Zeilen des Zettels unberührt sind (ADR 0022, Nachtrag 2026-11-13). Eine unberührte Zeile geht als Verweis
// auf ihre eingefrorene Position hinaus: Der Server übernimmt sie mit ihrem Preis und prüft sie nicht gegen die
// Karte. Unberührt heißt: derselbe Inhalt wie eine Position der Bestellung (Gericht, Größe, Wahl, Extras,
// Weggelassenes). Menge und Notiz zählen nicht dazu, sie gehen mit dem Verweis mit. Vorschau und Speichern lesen
// dieselbe Zuordnung, sonst nennte die Vorschau eine andere Summe, als gespeichert wird.
//
// Eine gespeicherte Kombi-Gruppe geht nur als Ganzes mit (ADR 0065, Nachtrag 2026-11-19): Ihre Positionen gehen nur
// per Verweis hinaus, solange die Gruppe als übernommene Kombi auf dem Zettel steht und keine ihrer Zeilen berührt ist
// — auch nicht Menge oder Notiz. Sonst geht keine von ihnen als Verweis hinaus, und alle rechnen frisch. Eine
// Teilübernahme entsteht so gar nicht erst, auch nicht, solange das Positionsblatt offen ist.

export interface CarryOrigin {
  readonly positionNo: number;
  // Die Zeile, als die die Position auf dem Zettel steht.
  readonly lineId: string;
  readonly content: string;
  // Die Notiz beim Öffnen, ohne Rand-Leerraum; zählt nur in einer Kombi-Gruppe.
  readonly note: string;
  // Die Gruppe der Fassung, zu der die Position gehört; `null`: keine.
  readonly comboGroupNo: number | null;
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

export function carryOriginOf(
  line: DraftLine,
  positionNo: number,
  comboGroupNo: number | null = null,
): CarryOrigin {
  return {
    positionNo,
    lineId: line.lineId,
    content: contentOf(line),
    note: line.note.trim(),
    comboGroupNo,
  };
}

// Steht die übernommene Gruppe unberührt da: genau ihre Zeilen gebunden, jede da, mit Menge 1, demselben Inhalt und
// derselben Notiz?
function intactGroup(
  combo: DraftCombo,
  origins: readonly CarryOrigin[],
  lines: readonly DraftLine[],
): boolean {
  const own = origins.filter((origin) => origin.comboGroupNo === combo.carriedGroupNo);
  return (
    own.length > 0 &&
    own.length === combo.lineIds.length &&
    own.every((origin) => {
      const line = lines.find((candidate) => candidate.lineId === origin.lineId);
      return (
        line !== undefined &&
        combo.lineIds.includes(line.lineId) &&
        line.quantity === 1 &&
        contentOf(line) === origin.content &&
        line.note.trim() === origin.note
      );
    })
  );
}

// Die übernommenen Gruppen, die gerade unberührt sind (ihre Nummern in der Fassung).
export function intactGroupsOf(
  origins: readonly CarryOrigin[],
  lines: readonly DraftLine[],
  combos: readonly DraftCombo[],
): ReadonlySet<number> {
  const intact = new Set<number>();
  for (const combo of combos) {
    if (combo.carriedGroupNo !== undefined && intactGroup(combo, origins, lines)) {
      intact.add(combo.carriedGroupNo);
    }
  }
  return intact;
}

// Je Zeile des Zettels die Position, die sie übernimmt, oder `null` für eine neue oder geänderte Zeile. Jede
// Position wird höchstens einmal übernommen (der Server lehnt es sonst ab). Zuerst bekommt jede Zeile ihre eigene
// Position, dann nimmt eine freie Zeile mit gleichem Inhalt eine noch freie: So bleibt das unberührte Stück einer
// geteilten Position eingefroren, auch wenn es im Blatt eine neue Kennung bekommen hat. Die Zuordnung hängt bei freien
// Positionen nur an Kennung und Inhalt der Zeilen, nie an Menge oder Notiz. Eine Position einer Kombi-Gruppe nimmt nur
// ihre eigene Zeile und nur, solange die Gruppe unberührt ist; eine Zeile in einer neu gewählten Kombi geht immer neu.
export function carriedPositionsOf(
  origins: readonly CarryOrigin[],
  lines: readonly DraftLine[],
  combos: readonly DraftCombo[],
): readonly (number | null)[] {
  const intact = intactGroupsOf(origins, lines, combos);
  const comboOf = (line: DraftLine): DraftCombo | undefined =>
    combos.find((combo) => combo.lineIds.includes(line.lineId));
  const contents = lines.map(contentOf);
  const taken = new Set<number>();
  const carried: (number | null)[] = lines.map(() => null);
  // Zeilen, die nur ihre eigene Position nehmen dürfen oder gar keine.
  const settled = new Set<number>();
  lines.forEach((line, index) => {
    const own = origins.find((origin) => origin.lineId === line.lineId);
    const combo = comboOf(line);
    const fromGroup =
      line.comboGroupNo !== undefined || (own !== undefined && own.comboGroupNo !== null);
    if (combo !== undefined || fromGroup) {
      settled.add(index);
      const groupNo = own?.comboGroupNo ?? null;
      if (own === undefined || groupNo === null || combo?.carriedGroupNo !== groupNo) return;
      if (!intact.has(groupNo)) return;
      carried[index] = own.positionNo;
      taken.add(own.positionNo);
      return;
    }
    if (own === undefined || own.content !== contents[index]) return;
    carried[index] = own.positionNo;
    taken.add(own.positionNo);
  });
  lines.forEach((_, index) => {
    if (carried[index] !== null || settled.has(index)) return;
    const free = origins.find(
      (origin) =>
        origin.comboGroupNo === null &&
        origin.content === contents[index] &&
        !taken.has(origin.positionNo),
    );
    if (free === undefined) return;
    carried[index] = free.positionNo;
    taken.add(free.positionNo);
  });
  return carried;
}
