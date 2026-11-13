import { sql, type Tx } from '@fluvo/db';
import { TENANT } from './sql-helpers.js';

// Positionsnotizen (Klasse a nach ADR 0016). Sie stehen nur in `order_item_notes`, je Fassung
// und Position; das Ereignis bekommt allein die Anzahl. Der Text gelangt nie in Ereignis, Log oder
// Fehlermeldung.

export type PositionNote = { readonly position_no: number; readonly note: string };

// Die Positionsnummer folgt der Reihenfolge der Eingabe — genau wie beim Schreiben von `order_items`. Gilt fuer
// volle wie fuer uebernommene Positionen: Beide tragen ihre Notiz selbst.
export function positionNotesFromItems(
  items: readonly { readonly note?: string | undefined }[],
): readonly PositionNote[] {
  return items.flatMap((item, index) =>
    item.note === undefined ? [] : [{ position_no: index + 1, note: item.note }],
  );
}

export async function readPositionNotes(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<readonly PositionNote[]> {
  const res = await tx.execute<{ position_no: string | number; note: string }>(sql`
    select position_no, note from order_item_notes
     where tenant_id = ${TENANT} and order_id = ${orderId} and revision = ${revision}
     order by position_no
  `);
  return res.rows.map((r) => ({ position_no: Number(r.position_no), note: r.note }));
}

export async function writePositionNotes(
  tx: Tx,
  orderId: string,
  revision: number,
  notes: readonly PositionNote[],
): Promise<void> {
  for (const n of notes) {
    await tx.execute(sql`
      insert into order_item_notes (tenant_id, order_id, revision, position_no, note)
      values (${TENANT}, ${orderId}, ${revision}, ${n.position_no}, ${n.note})
    `);
  }
}
