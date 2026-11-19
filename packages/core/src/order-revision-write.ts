import { sql, type Tx } from '@fluvo/db';
import {
  isBelowListPrice,
  OfferSnapshotSchema,
  OrderComboEventSchema,
  type ChosenComboGroup,
  type OrderComboEvent,
  type OrderType,
} from '@fluvo/schemas';
import type { IdSource } from './deps.js';
import { type PositionNote, writePositionNotes } from './order-item-notes.js';
import type { FrozenOrderLine, OrderLineCombo, OrderLineOffer } from './order-pricing.js';
import { TENANT } from './sql-helpers.js';

// Der eine Schreibweg einer Fassung: Positionen, Positionsnotizen und Kopfzeile. `createOrder` schreibt
// damit Fassung 1, `amendOrder` jede weitere. Zwei eigene INSERTs liefen schon einmal auseinander, und
// die Rechnung liest je Fassung, was hier steht.

export type RevisionLine = {
  readonly position_no: number;
  readonly item_name_snapshot: string;
  readonly item_number_snapshot: string | null;
  readonly variant_name_snapshot: string | null;
  readonly quantity: number;
  readonly unit_price_cents: number;
  readonly tax_rate: string;
  readonly tax_cents: number | null;
  readonly choices_snapshot: unknown;
  readonly options_snapshot: unknown;
  readonly removals_snapshot: unknown;
  readonly credit_cents: number;
  readonly line_total_cents: number;
  // Angebotsstand als ein Wert; `null` ohne Angebot. Nur das INSERT unten und das Lesen der Fassung kennen die drei
  // Spalten.
  readonly offer: OrderLineOffer | null;
  // Bindung an eine Kombi-Gruppe derselben Fassung; `null` ohne Kombi. Nie zusammen mit `offer`.
  readonly combo: OrderLineCombo | null;
};

// Kombi-Gruppe einer Fassung, eingefroren wie die Positionen (ADR 0065, Nachtrag 2026-11-19); dieselben Werte, die die
// Vorschau als gewaehlte Kombi nennt, ohne die Stuecke: die stehen an den Zeilen.
export type RevisionComboGroup = Omit<ChosenComboGroup, 'pieces'>;

export type OrderRevision = {
  readonly orderId: string;
  readonly revision: number;
  readonly lines: readonly RevisionLine[];
  readonly comboGroups: readonly RevisionComboGroup[];
  readonly positionNotes: readonly PositionNote[];
  readonly orderType: OrderType;
  readonly subtotalCents: number;
  readonly deliveryFeeCents: number | null;
  readonly totalCents: number;
  readonly manualTotalCents: number | null;
  readonly deliveryZoneId: string | null;
  readonly actor: string;
  readonly now: Date;
};

type PersistedLine = Pick<
  FrozenOrderLine,
  | 'item_name'
  | 'item_number'
  | 'variant_name'
  | 'quantity'
  | 'unit_price_cents'
  | 'tax_rate'
  | 'tax_cents'
  | 'choices_snapshot'
  | 'options_snapshot'
  | 'removals_snapshot'
  | 'credit_cents'
  | 'line_total_cents'
  | 'offer'
  | 'combo'
>;

// Die Positionsnummer folgt der Reihenfolge der Eingabe, wie bei den Positionsnotizen.
export function revisionLinesFrom(lines: readonly PersistedLine[]): readonly RevisionLine[] {
  return lines.map((line, index) => ({
    position_no: index + 1,
    item_name_snapshot: line.item_name,
    item_number_snapshot: line.item_number,
    variant_name_snapshot: line.variant_name,
    quantity: line.quantity,
    unit_price_cents: line.unit_price_cents,
    tax_rate: line.tax_rate,
    tax_cents: line.tax_cents,
    choices_snapshot: line.choices_snapshot,
    options_snapshot: line.options_snapshot,
    removals_snapshot: line.removals_snapshot,
    credit_cents: line.credit_cents,
    line_total_cents: line.line_total_cents,
    offer: line.offer ?? null,
    combo: line.combo ?? null,
  }));
}

// Die Preis-Spalten einer gespeicherten Zeile, so wie sie gelesen werden.
export type FrozenPriceColumns = {
  readonly offer_id: string | null;
  readonly offer_name_snapshot: string | null;
  readonly list_price_cents: string | number | null;
  readonly unit_price_cents: number;
  readonly combo_group_no: string | number | null;
};

// Die Bindung einer gespeicherten Zeile an ihre Kombi-Gruppe (ADR 0065, Nachtrag 2026-11-19), `null` ohne Gruppe. Eine
// Kombi-Zeile traegt den Kartenpreis, aber kein Angebot, und ihr Anteil liegt nie darueber; anders verbietet es die
// Datenbank (Migration 0046), liest es sich trotzdem so, ist das eine verletzte Invariante. Die Meldung nennt keine
// Inhalte der Zeile.
export function frozenComboOf(columns: FrozenPriceColumns): OrderLineCombo | null {
  if (columns.combo_group_no === null) return null;
  const groupNo = Number(columns.combo_group_no);
  const listPrice = columns.list_price_cents === null ? null : Number(columns.list_price_cents);
  if (
    !Number.isSafeInteger(groupNo) ||
    groupNo < 1 ||
    columns.offer_id !== null ||
    columns.offer_name_snapshot !== null ||
    listPrice === null ||
    !Number.isSafeInteger(listPrice) ||
    columns.unit_price_cents > listPrice
  ) {
    throw new Error('order line: combo snapshot invalid (invariant)');
  }
  return { group_no: groupNo, list_price_cents: listPrice };
}

// Die Gruppen, wie die Fassung sie speichert: ohne die Stuecke, die stehen an den Zeilen. Anlegen und Aendern geben
// ihre Gruppen beide hierueber an `writeOrderRevision`.
export function revisionGroupsFrom(
  groups: readonly ChosenComboGroup[],
): readonly RevisionComboGroup[] {
  return groups.map(({ pieces: _pieces, ...group }) => group);
}

// Die Kombi-Gruppen einer Fassung fuer `order.created` und `order.amended`: Zahl und je Gruppe die Angebots-ID in der
// Reihenfolge der Gruppen, nie Name oder Betrag (ADR 0052). Die Form wird beim Schreiben erzwungen; eine Abweichung ist
// ein Programmfehler und wirft.
export function comboEventOf(groups: readonly RevisionComboGroup[]): OrderComboEvent {
  const ordered = [...groups].sort((left, right) => left.group_no - right.group_no);
  return OrderComboEventSchema.parse({
    count: ordered.length,
    offer_ids: ordered.map((group) => group.offer_id),
  });
}

// Die drei Spalten des Angebotsstands einer gespeicherten Zeile als ein Wert (ADR 0065 Punkt 4). Ein nur teilweise
// gesetzter oder ungueltiger Stand verbietet die Datenbank; liest er sich trotzdem so, ist das eine verletzte
// Invariante. Die Meldung nennt keine Inhalte der Zeile. Eine Kombi-Zeile hat nie ein Angebot; ihr Kartenpreis gehoert
// zur Gruppe (`frozenComboOf`).
export function frozenOfferOf(columns: FrozenPriceColumns): OrderLineOffer | null {
  if (frozenComboOf(columns) !== null) return null;
  const { offer_id, offer_name_snapshot, list_price_cents } = columns;
  if (offer_id === null && offer_name_snapshot === null && list_price_cents === null) return null;
  const parsed = OfferSnapshotSchema.safeParse({
    offer_id,
    name: offer_name_snapshot,
    list_price_cents: list_price_cents === null ? null : Number(list_price_cents),
  });
  if (
    !parsed.success ||
    !isBelowListPrice(columns.unit_price_cents, parsed.data.list_price_cents)
  ) {
    throw new Error('order line: offer snapshot invalid (invariant)');
  }
  return parsed.data;
}

// Die Kombi-Gruppen einer Fassung passen zu ihren Zeilen: Jede Gruppe hat Zeilen, jede gebundene Zeile hat Menge 1 und
// eine Gruppe, die Anteile ergeben genau den Kombipreis und die Kartenpreise genau die eingefrorene Summe. Das sichert
// allein der Kern (ein Trigger ueber mehrere Zeilen waere der erste im Schema, Migration 0046); beim Lesen der Fassung
// ist eine Abweichung eine verletzte Invariante. Die Meldung nennt keine Inhalte.
export function checkRevisionCombos(
  groups: readonly RevisionComboGroup[],
  lines: readonly Pick<RevisionLine, 'quantity' | 'unit_price_cents' | 'combo'>[],
): void {
  const fail = (): never => {
    throw new Error('order revision: combo groups inconsistent (invariant)');
  };
  const sums = new Map<number, { shares: number; list: number; lines: number }>();
  for (const group of groups) {
    if (sums.has(group.group_no)) fail();
    sums.set(group.group_no, { shares: 0, list: 0, lines: 0 });
  }
  for (const line of lines) {
    if (line.combo === null) continue;
    const sum = sums.get(line.combo.group_no) ?? fail();
    if (line.quantity !== 1) fail();
    sum.shares += line.unit_price_cents;
    sum.list += line.combo.list_price_cents;
    sum.lines += 1;
  }
  for (const group of groups) {
    const sum = sums.get(group.group_no) ?? fail();
    if (
      sum.lines === 0 ||
      sum.shares !== group.combo_price_cents ||
      sum.list !== group.list_price_sum_cents
    ) {
      fail();
    }
  }
}

// Gruppen vor den Zeilen: Der Fremdschluessel der Zeile auf ihre Gruppe ist nicht aufschiebbar (Migration 0046).
export async function writeOrderRevision(
  tx: Tx,
  deps: IdSource,
  rev: OrderRevision,
): Promise<void> {
  checkRevisionCombos(rev.comboGroups, rev.lines);
  for (const group of rev.comboGroups) {
    await tx.execute(sql`
      insert into order_combo_groups
        (id, tenant_id, order_id, revision, group_no, offer_id, offer_name_snapshot, combo_price_cents,
         list_price_sum_cents)
      values
        (${deps.newId()}, ${TENANT}, ${rev.orderId}, ${rev.revision}, ${group.group_no}, ${group.offer_id},
         ${group.name}, ${group.combo_price_cents}, ${group.list_price_sum_cents})
    `);
  }
  for (const line of rev.lines) {
    await tx.execute(sql`
      insert into order_items
        (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
         item_number_snapshot, variant_name_snapshot, quantity, unit_price_cents, tax_rate,
         tax_cents, choices_snapshot, options_snapshot, removals_snapshot, credit_cents,
         line_total_cents, offer_id, offer_name_snapshot, list_price_cents, combo_group_no)
      values
        (${deps.newId()}, ${TENANT}, ${rev.orderId}, ${rev.revision}, ${line.position_no},
         ${line.item_name_snapshot}, ${line.item_number_snapshot}, ${line.variant_name_snapshot},
         ${line.quantity}, ${line.unit_price_cents}, ${line.tax_rate}, ${line.tax_cents},
         ${JSON.stringify(line.choices_snapshot ?? [])}::jsonb,
         ${JSON.stringify(line.options_snapshot ?? [])}::jsonb,
         ${JSON.stringify(line.removals_snapshot ?? [])}::jsonb, ${line.credit_cents},
         ${line.line_total_cents}, ${line.offer?.offer_id ?? null}, ${line.offer?.name ?? null},
         ${line.offer?.list_price_cents ?? line.combo?.list_price_cents ?? null},
         ${line.combo?.group_no ?? null})
    `);
  }

  await writePositionNotes(tx, rev.orderId, rev.revision, rev.positionNotes);

  // `created_by` traegt die Actor-ID, keinen Namen.
  await tx.execute(sql`
    insert into order_revisions
      (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
       total_cents, manual_total_cents, delivery_zone_id, created_by, created_at)
    values
      (${deps.newId()}, ${TENANT}, ${rev.orderId}, ${rev.revision}, ${rev.orderType},
       ${rev.subtotalCents}, ${rev.deliveryFeeCents}, ${rev.totalCents},
       ${rev.manualTotalCents}, ${rev.deliveryZoneId}, ${rev.actor}, ${rev.now})
  `);
}
