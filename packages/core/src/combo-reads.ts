import { sql, type Tx } from '@fluvo/db';
import { ComboOfferSchema, type ComboOffer } from '@fluvo/schemas';
import { utcIso } from './offer-reads.js';
import { TENANT } from './sql-helpers.js';

// Die geltenden Kombi-Angebote eines Restaurants (ADR 0065 Punkt 6, Nachtrag 2026-11-19) in der Form, mit der die
// Rechnung zuordnet und vorschlaegt (`ComboOffer`): aktive, nicht entfernte Kombis mit ihren nicht entfernten
// Bestandteilen in Reihenfolge, deren Auswahl und inklusiven Belaegen. Ob eine Kombi am Geschaeftstag und fuer die
// Bestellart gilt, entscheidet die Zuordnung (`offerUnavailability`). Einmal je Rechnung gelesen, in einer Abfrage.

// Eine Kombi, die die Pruefung nicht besteht (etwa ohne Bestandteil oder mit zu vielen Stuecken), wirkt nicht — wie ein
// kaputt gepflegter Tagespreis. Verworfen wird die ganze Kombi, nie ein einzelner Bestandteil.
export function comboOffersOf(rows: readonly unknown[]): readonly ComboOffer[] {
  return rows.flatMap((row) => {
    const parsed = ComboOfferSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

// Der Tenant-Filter steht an jeder Tabelle, auch in den Unterabfragen, als zweite Sicherung neben RLS (Regel 6).
// Belag-Namen nach Code-Punkten (`collate "C"`), Gerichte nach ID: Gleicher Bestand ergibt gleiche Form.
export async function readComboOffers(tx: Tx): Promise<readonly ComboOffer[]> {
  const res = await tx.execute<{ combos: unknown }>(sql`
    select coalesce(
             (select json_agg(r order by r.id) from (
                select o.id, o.name, o.price_cents, o.weekdays, o.holidays, o.order_types, o.active,
                       ${utcIso(sql`o.archived_at`)} as archived_at,
                       coalesce(
                         (select json_agg(json_build_object(
                                   'quantity', c.quantity,
                                   'included_topping_count', c.included_topping_count,
                                   'category_id', c.category_id,
                                   'size_id', c.size_id,
                                   'items', coalesce(
                                     (select json_agg(json_build_object(
                                               'item_id', e.item_id, 'size_id', e.size_id, 'role', e.role,
                                               'archived_at', ${utcIso(sql`e.archived_at`)})
                                             order by e.item_id, e.size_id nulls first)
                                        from offer_combo_component_items e
                                       where e.tenant_id = ${TENANT} and e.component_id = c.id
                                         and e.archived_at is null),
                                     '[]'::json),
                                   'included_toppings', coalesce(
                                     (select json_agg(t.name order by t.name collate "C")
                                        from offer_combo_included_toppings t
                                       where t.tenant_id = ${TENANT} and t.component_id = c.id
                                         and t.archived_at is null),
                                     '[]'::json))
                                 order by c.sort_order)
                            from offer_combo_components c
                           where c.tenant_id = ${TENANT} and c.offer_id = o.id and c.archived_at is null),
                         '[]'::json
                       ) as parts
                  from offers o
                 where o.tenant_id = ${TENANT} and o.kind = 'combo' and o.active and o.archived_at is null
              ) r),
             '[]'::json
           ) as combos
  `);
  const combos = res.rows[0]?.combos;
  return comboOffersOf(Array.isArray(combos) ? combos : []);
}
