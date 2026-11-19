import { sql, type Tx } from '@fluvo/db';
import {
  AmendPreviewContextSchema,
  BusinessDateSchema,
  type AmendPreviewContext,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { resolveAmendLines, type AmendLineRequest } from './amend-lines.js';
import { previewOrderWith, type OrderPreview, type PreviewOptions } from './preview-order.js';
import { TENANT } from './sql-helpers.js';

// Vorschau beim Aendern einer Bestellung (ADR 0022, Nachtrag 2026-11-13): dieselbe Rechnung wie die Vorschau der
// Annahme, nur kommen die uebernommenen Positionen aus den eingefrorenen Zeilen der Bestellung statt aus der Karte —
// ueber denselben Weg, den `amendOrder` beim Speichern geht. Liest nur. Von einer uebernommenen Position der Eingabe
// zaehlen Menge und Gericht (fuer die Summe je Gericht), sonst nichts.

// `revision_changed`: Ein anderes Geraet hat inzwischen gespeichert; die Verweise zeigen ins Leere.
// `invalid_input`: Ein Verweis nennt eine Position, die es in der Fassung oder in der Eingabe nicht gibt.
export type AmendmentPreview =
  | { readonly ok: true; readonly preview: OrderPreview }
  | { readonly ok: false; readonly error: 'not_found' | 'revision_changed' | 'invalid_input' };

// Nur als einziger Aufruf einer eigenen Transaktion verwenden, wie `previewOrder`: Sie wird auf „nur lesen" gestellt.
export async function previewAmendment(
  tx: Tx,
  draft: OrderQuoteDraft,
  amend: AmendPreviewContext,
  now: Date,
  options: PreviewOptions = {},
): Promise<AmendmentPreview> {
  const context = AmendPreviewContextSchema.safeParse(amend);
  if (!context.success) return { ok: false, error: 'invalid_input' };
  const { order_id: orderId, expected_revision: expected, carried } = context.data;
  if (carried.some((line) => line.item_index >= draft.items.length)) {
    return { ok: false, error: 'invalid_input' };
  }

  await tx.execute(sql`set transaction read only`);
  // Der Tenant-Filter ist die zweite Sicherung neben RLS: Eine fremde Bestellung ist wie unbekannt.
  const orderRes = await tx.execute<{ current_revision: string | number; business_date: string }>(
    sql`select current_revision, business_date::text as business_date
          from orders where tenant_id = ${TENANT} and id = ${orderId}`,
  );
  const order = orderRes.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };
  if (Number(order.current_revision) !== expected) return { ok: false, error: 'revision_changed' };

  const from = new Map(carried.map((line) => [line.item_index, line.from_position_no]));
  const requests = draft.items.map((item, index): AmendLineRequest => {
    const positionNo = from.get(index);
    return positionNo === undefined
      ? { kind: 'priced', item }
      : { kind: 'carried', from_position_no: positionNo, quantity: item.quantity };
  });
  // Wie `amendOrder`: Tagespreis am gespeicherten Geschaeftstag der Bestellung und fuer die Bestellart des Entwurfs,
  // also die nach der Aenderung (ADR 0065 Punkt 5). Den Tag, den die Rechnung aus der Uhr bestimmt, nutzen die Waren
  // deshalb nicht; die Quelle unten reicht sie fertig herein. Die Vorschau rechnet mit der Bestellart des Entwurfs;
  // beim Speichern entscheidet der Server mit der dann gesendeten Bestellart.
  const businessDate = BusinessDateSchema.parse(order.business_date);
  const goods = await resolveAmendLines(tx, orderId, expected, requests, {
    business_date: businessDate,
    order_type: draft.order_type,
  });
  if (!goods.ok && goods.error === 'carried_position_missing') {
    return { ok: false, error: 'invalid_input' };
  }
  return {
    ok: true,
    preview: await previewOrderWith(tx, draft, now, options, {
      goods,
      business_date: businessDate,
    }),
  };
}
