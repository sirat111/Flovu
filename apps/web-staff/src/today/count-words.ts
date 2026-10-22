// Eine Formulierung für Anzahlen auf der Seite „Heute“ — Tabellenüberschrift, Filter-Knöpfe und Ansage —,
// in der Einzahl korrekt. Null heißt „0 Bestellungen“, damit die Zahl auch dann vorgelesen wird.
export function countWords(n: number): string {
  if (n === 1) return '1 Bestellung';
  return `${n} Bestellungen`;
}
