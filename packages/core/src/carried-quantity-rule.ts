// Die eine Stelle fuer eine offene Fachfrage zum Aendern (ADR 0022, Nachtrag 2026-11-13): Darf die Menge einer
// uebernommenen Position steigen, wenn ihr Gericht inzwischen „momentan aus“ ist oder nicht mehr auf der Karte
// steht? Unveraendert uebernehmen und verringern gehen immer, denn dafuer muss die Kueche nichts Zusaetzliches
// herstellen. Bis zur Entscheidung gilt die vorsichtige Antwort: mehr nur, solange das Gericht zu haben ist.
// Umschalten heisst, `CARRIED_QUANTITY_INCREASE_RULE` auf `'always'` zu setzen; sonst aendert sich nichts.

export type CarriedQuantityIncreaseRule = 'only_while_available' | 'always';

export const CARRIED_QUANTITY_INCREASE_RULE: CarriedQuantityIncreaseRule = 'only_while_available';

export interface CarriedQuantityFacts {
  // Menge der eingefrorenen Zeile, auf die der Verweis zeigt.
  readonly frozenQuantity: number;
  readonly requestedQuantity: number;
  // Das Gericht der Zeile steht heute eindeutig auf der Karte und ist nicht „momentan aus“.
  readonly dishAvailable: boolean;
}

export type CarriedQuantityVerdict = 'allowed' | 'item_unavailable';

// Eine Zeile einer Kombi-Gruppe hat Menge 1 und geht nur unveraendert mit ihrer ganzen Gruppe (ADR 0065, Nachtrag
// 2026-11-19), unabhaengig von der Regel oben und davon, ob das Gericht zu haben ist.
export function keepsComboQuantity(
  facts: Pick<CarriedQuantityFacts, 'frozenQuantity' | 'requestedQuantity'>,
): boolean {
  return facts.requestedQuantity === facts.frozenQuantity;
}

// Braucht die Regel ueberhaupt den Stand des Gerichts? Nur dann liest der Aufrufer die Karte.
export function carriedQuantityNeedsDish(
  facts: Pick<CarriedQuantityFacts, 'frozenQuantity' | 'requestedQuantity'>,
  rule: CarriedQuantityIncreaseRule = CARRIED_QUANTITY_INCREASE_RULE,
): boolean {
  switch (rule) {
    case 'always':
      return false;
    case 'only_while_available':
      return facts.requestedQuantity > facts.frozenQuantity;
    default: {
      // Ein neuer Wert der Regel muss hier entschieden werden, statt still wie `always` zu wirken.
      const unknown: never = rule;
      throw new Error(`carriedQuantityNeedsDish: unbekannte Regel ${String(unknown)}`);
    }
  }
}

export function mayCarryQuantity(
  facts: CarriedQuantityFacts,
  rule: CarriedQuantityIncreaseRule = CARRIED_QUANTITY_INCREASE_RULE,
): CarriedQuantityVerdict {
  if (!carriedQuantityNeedsDish(facts, rule)) return 'allowed';
  return facts.dishAvailable ? 'allowed' : 'item_unavailable';
}
