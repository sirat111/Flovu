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
