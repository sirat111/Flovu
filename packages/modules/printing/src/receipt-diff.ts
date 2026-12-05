import type { OrderDetail } from '@fluvo/schemas';

// Vergleich zweier Fassungen einer Bestellung für den geänderten Bon (FA-06 4e, E4). Rein: zwei Positionslisten rein,
// was neu ist und was wegfiel raus. Verglichen wird, was die Küche kocht, nicht Positionsnummer und Preis: Nummer,
// Name, Größe, Auswahl, Extras, Weglassungen, Notiz und Menge. Eine Kombi zählt als Ganzes; ändert sich ein
// Bestandteil, ist die ganze Kombi weggefallen und neu.

// Positionen und Kombi-Gruppen einer Fassung, in der Form des Bestelldetails.
export type RevisionContent = Pick<OrderDetail, 'positions' | 'combo_groups'>;
// Die frühere Fassung, gegen die ein geänderter Bon markiert wird, mit ihrem zahlbaren Betrag für „vorher“.
export type PreviousRevision = RevisionContent & Pick<OrderDetail, 'total_cents'>;

type Position = OrderDetail['positions'][number];
type ComboGroup = OrderDetail['combo_groups'][number];

export type RemovedUnit =
  | { readonly kind: 'position'; readonly position: Position }
  | { readonly kind: 'combo'; readonly group: ComboGroup };

export interface PositionDiff {
  // Positionsnummern (außerhalb einer Kombi) und Gruppennummern der heutigen Fassung, die neu sind.
  readonly added: {
    readonly positions: readonly number[];
    readonly combo_groups: readonly number[];
  };
  // Was in der früheren Fassung stand und heute fehlt, in der Reihenfolge der früheren Fassung.
  readonly removed: readonly RemovedUnit[];
}

// Eine Position für sich oder eine ganze Kombi, mit dem Schlüssel ihres Inhalts.
interface Unit {
  readonly key: string;
  readonly entry: RemovedUnit;
}

export function diffPositions(previous: RevisionContent, current: RevisionContent): PositionDiff {
  // Gleiche Zeilen werden eine zu eine gepaart: stand dieselbe Zeile früher zweimal und heute einmal, fällt eine weg.
  const before = unitsOf(previous);
  const open = new Map<string, Unit[]>();
  for (const unit of before) {
    open.set(unit.key, [...(open.get(unit.key) ?? []), unit]);
  }
  const positions: number[] = [];
  const comboGroups: number[] = [];
  for (const unit of unitsOf(current)) {
    const matches = open.get(unit.key);
    if (matches !== undefined && matches.length > 0) {
      matches.shift();
      continue;
    }
    if (unit.entry.kind === 'position') positions.push(unit.entry.position.position_no);
    else comboGroups.push(unit.entry.group.group_no);
  }
  const left = new Set([...open.values()].flat());
  return {
    added: { positions, combo_groups: comboGroups },
    removed: before.filter((unit) => left.has(unit)).map((unit) => unit.entry),
  };
}

// Einheiten in der Reihenfolge des Bons: eine Position für sich, eine Kombi an der Stelle ihrer ersten Position.
function unitsOf(content: RevisionContent): Unit[] {
  const groupOf = new Map<number, ComboGroup>();
  for (const group of content.combo_groups) {
    for (const part of group.positions) groupOf.set(part.position_no, group);
  }
  const byNo = new Map(content.positions.map((position) => [position.position_no, position]));
  const units: Unit[] = [];
  for (const position of content.positions) {
    const group = groupOf.get(position.position_no);
    if (group === undefined) {
      units.push({
        key: JSON.stringify(['position', positionKey(position)]),
        entry: { kind: 'position', position },
      });
    } else if (group.positions[0]?.position_no === position.position_no) {
      const parts = group.positions.map((part) => {
        const member = byNo.get(part.position_no);
        // Das Lese-Schema bindet jede Position der Gruppe an eine Position des Details.
        if (member === undefined) throw new Error('receipt diff: combo position missing');
        return positionKey(member);
      });
      units.push({
        key: JSON.stringify(['combo', group.offer_id, group.name, parts]),
        entry: { kind: 'combo', group },
      });
    }
  }
  return units;
}

function positionKey(position: Position): unknown[] {
  return [
    position.quantity,
    position.item_number,
    position.item_name,
    position.variant_name,
    position.choices.map((choice) => [choice.group, choice.name]),
    position.options.map((option) => [option.name, option.included === true]),
    position.removals.map((removal) => removal.name),
    position.note,
  ];
}
