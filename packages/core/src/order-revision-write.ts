import { sql, type Tx } from '@fluvo/db';
import { isBelowListPrice, OfferSnapshotSchema, type OrderType } from '@fluvo/schemas';
import type { IdSource } from './deps.js';
import { type PositionNote, writePositionNotes } from './order-item-notes.js';
import type { FrozenOrderLine, OrderLineOffer } from './order-pricing.js';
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
};

export type OrderRevision = {
  readonly orderId: string;
  readonly revision: number;
  readonly lines: readonly RevisionLine[];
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
  }));
}

// Die drei Spalten des Angebotsstands einer gespeicherten Zeile als ein Wert (ADR 0065 Punkt 4). Ein nur teilweise
// gesetzter oder ungueltiger Stand verbietet die Datenbank; liest er sich trotzdem so, ist das eine verletzte
// Invariante. Die Meldung nennt keine Inhalte der Zeile.
export function frozenOfferOf(columns: {
  readonly offer_id: string | null;
  readonly offer_name_snapshot: string | null;
  readonly list_price_cents: string | number | null;
  readonly unit_price_cents: number;
}): OrderLineOffer | null {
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
    throw new Error('revision line: offer snapshot invalid (invariant)');
  }
  return parsed.data;
}

export async function writeOrderRevision(
  tx: Tx,
  deps: IdSource,
  rev: OrderRevision,
): Promise<void> {
  for (const line of rev.lines) {
    await tx.execute(sql`
      insert into order_items
        (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
         item_number_snapshot, variant_name_snapshot, quantity, unit_price_cents, tax_rate,
         tax_cents, choices_snapshot, options_snapshot, removals_snapshot, credit_cents,
         line_total_cents, offer_id, offer_name_snapshot, list_price_cents)
      values
        (${deps.newId()}, ${TENANT}, ${rev.orderId}, ${rev.revision}, ${line.position_no},
         ${line.item_name_snapshot}, ${line.item_number_snapshot}, ${line.variant_name_snapshot},
         ${line.quantity}, ${line.unit_price_cents}, ${line.tax_rate}, ${line.tax_cents},
         ${JSON.stringify(line.choices_snapshot ?? [])}::jsonb,
         ${JSON.stringify(line.options_snapshot ?? [])}::jsonb,
         ${JSON.stringify(line.removals_snapshot ?? [])}::jsonb, ${line.credit_cents},
         ${line.line_total_cents}, ${line.offer?.offer_id ?? null}, ${line.offer?.name ?? null},
         ${line.offer?.list_price_cents ?? null})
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
