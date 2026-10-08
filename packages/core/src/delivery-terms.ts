import { sql, type Tx } from '@fluvo/db';
import { type DeliveryAddress } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { isOpenAt, type DatedClosure, type OpeningWindow } from './opening-hours-rule.js';
import { resolveDeliveryZone, type ZoneArea } from './zone-assignment.js';

// Lieferpruefung (AP-020, herausgeloest aus create-order.ts in AP-023 B2, Verhalten unveraendert): Zone
// → Vollstaendigkeit → Oeffnungszeit. Liest nur Stammdaten des eigenen Tenants (RLS; `fluvo_app` hat
// auf diese Tabellen nur SELECT). Die Adresse geht nur in die reine Zuordnung, nie in eine
// Fehlermeldung. Von `createOrder` UND `amendOrder` (Bestellartwechsel zu Lieferung) genutzt.

// Werte der Zone, die in die Bestellung eingefroren werden.
export type DeliveryTerms = {
  readonly zone_id: string;
  readonly delivery_fee_cents: number;
  readonly min_order_cents: number;
};

// Erwartbare Ablehnungen der Lieferpruefung — Teilmenge von CreateOrderError und AmendOrderError, die
// beide Aufrufer unveraendert zurueckgeben koennen.
export type DeliveryTermsError = 'outside_delivery_area' | 'delivery_unavailable' | 'closed';

// Type-Aliase (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown>
// erfuellt ist.
type ZoneAreaRow = { zone_id: string; postal_code: string; district: string | null };
type ZoneRow = {
  delivery_fee_cents: string | number | null;
  min_order_cents: string | number | null;
};
type OpeningHoursRow = { weekday: string | number; open_time: string; close_time: string };
type ClosureRow = {
  kind: string;
  date_from: string | Date;
  date_to: string | Date;
  special_open: string | null;
  special_close: string | null;
};

function isoDate(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
}

const MS_PER_DAY = 86_400_000;

// Ortsdatum des Tenants minus einen Tag als `YYYY-MM-DD`. `businessDateFor` mit Tagesgrenze 00:00
// liefert das reine Kalenderdatum in der Zeitzone; „ein Tag zurueck" ist dann UTC-Arithmetik.
function localDateMinusOneDay(now: Date, timezone: string): string {
  const localDate = businessDateFor(now, timezone, '00:00');
  return new Date(Date.parse(`${localDate}T00:00:00.000Z`) - MS_PER_DAY).toISOString().slice(0, 10);
}

export async function resolveDeliveryTerms(
  tx: Tx,
  address: DeliveryAddress,
  timezone: string,
  now: Date,
): Promise<DeliveryTerms | { readonly ok: false; readonly error: DeliveryTermsError }> {
  const areasRes = await tx.execute<ZoneAreaRow>(
    sql`select zone_id, postal_code, district from delivery_zone_areas`,
  );
  const areas: readonly ZoneArea[] = areasRes.rows;
  const resolution = resolveDeliveryZone(
    { postal_code: address.postal_code, city_district: address.city_district },
    areas,
  );
  // Mehrdeutig = fehlerhafte Pflege; nichts raten, gleiche Antwort wie „ausserhalb" (FA-17 Runde 60).
  if (resolution.kind !== 'zone') return { ok: false, error: 'outside_delivery_area' };

  const zoneRes = await tx.execute<ZoneRow>(
    sql`select delivery_fee_cents, min_order_cents from delivery_zones where id = ${resolution.zone_id}`,
  );
  const zone = zoneRes.rows[0];
  // Die Zone ist ueber ihren Satz referenziert (FK) — fehlt sie, ist das eine verletzte Invariante.
  if (zone === undefined) throw new Error('resolveDeliveryTerms: Zone zum Satz nicht lesbar');
  if (zone.delivery_fee_cents === null || zone.min_order_cents === null) {
    return { ok: false, error: 'delivery_unavailable' };
  }

  const hoursRes = await tx.execute<OpeningHoursRow>(
    sql`select weekday, open_time, close_time from opening_hours`,
  );
  // Nur Ausnahmen im relevanten Bereich lesen: `isOpenAt` prueft den heutigen UND den gestrigen
  // Beginntag (Fenster ueber Mitternacht gehoeren zum Vortag) — eine Ausnahme ist also relevant,
  // solange sie nicht VOR gestern (Ortsdatum des Tenants) endet.
  const closuresRes = await tx.execute<ClosureRow>(sql`
    select kind, date_from, date_to, special_open, special_close
      from closures
     where date_to >= ${localDateMinusOneDay(now, timezone)}::date
  `);
  const windows: readonly OpeningWindow[] = hoursRes.rows.map((r) => ({
    weekday: Number(r.weekday),
    open_time: r.open_time,
    close_time: r.close_time,
  }));
  const closures: readonly DatedClosure[] = closuresRes.rows.map((r) => ({
    kind: r.kind,
    date_from: isoDate(r.date_from),
    date_to: isoDate(r.date_to),
    special_open: r.special_open,
    special_close: r.special_close,
  }));
  if (!isOpenAt(now, timezone, windows, closures)) return { ok: false, error: 'closed' };

  return {
    zone_id: resolution.zone_id,
    delivery_fee_cents: Number(zone.delivery_fee_cents),
    min_order_cents: Number(zone.min_order_cents),
  };
}
