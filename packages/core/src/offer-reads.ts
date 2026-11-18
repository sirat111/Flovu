import { sql, type Tx } from '@fluvo/db';
import { DailyPriceOfferSchema, type DailyPriceOffer } from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Die Tagespreis-Angebote einer Rechnung (ADR 0065 Punkt 3): einmal je Rechnung gelesen, nicht je Position.

// Ein Angebot, das die Pruefung nicht besteht, wirkt nicht — wie die Karte kaputt Gepflegtes auslaesst. Verworfen wird
// das ganze Angebot, nicht ein einzelner Eintrag: Ohne seine Ausnahme bekaeme ein ausgenommenes Gericht sonst den
// Angebotspreis.
export function dailyPriceOffersOf(rows: readonly unknown[]): readonly DailyPriceOffer[] {
  return rows.flatMap((row) => {
    const parsed = DailyPriceOfferSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

// Zeitstempel als UTC-ISO-Text in der Form, die das Schema verlangt. Der Treiber liefert sonst ein `Date`,
// `json_build_object` einen Text mit Offset; beides fiele an der Pruefung durch, und das Angebot wirkte still nicht.
// Heute filtert die Abfrage Entferntes aus, die Spalten sind also leer; die Form haelt, falls ein Filter faellt.
type SqlFragment = ReturnType<typeof sql>;

function utcIso(column: SqlFragment): SqlFragment {
  return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

// Nur aktive, nicht entfernte Angebote mit ihren nicht entfernten Gerichten. Der Tenant-Filter ist die zweite Sicherung
// neben RLS (Regel 6), auch fuer die Gerichte.
export async function readDailyPriceOffers(tx: Tx): Promise<readonly DailyPriceOffer[]> {
  const res = await tx.execute<Record<string, unknown>>(sql`
    select o.id, o.kind, o.name, o.price_cents, o.weekdays, o.order_types, o.active, o.category_id, o.size_id,
           ${utcIso(sql`o.archived_at`)} as archived_at,
           coalesce(
             (select json_agg(json_build_object(
                       'item_id', e.item_id, 'size_id', e.size_id, 'role', e.role,
                       'archived_at', ${utcIso(sql`e.archived_at`)}))
                from offer_items e
               where e.tenant_id = ${TENANT} and e.offer_id = o.id and e.archived_at is null),
             '[]'::json
           ) as items
      from offers o
     where o.tenant_id = ${TENANT} and o.kind = 'daily_price' and o.active and o.archived_at is null
  `);
  return dailyPriceOffersOf(res.rows);
}
