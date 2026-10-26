import { sql, type Tx } from '@fluvo/db';
import { type DeliveryZone } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { isOpenAt, type DatedClosure, type OpeningWindow } from './opening-hours-rule.js';
import { resolveDeliveryZone, type ZoneArea, type ZoneLookupAddress } from './zone-assignment.js';

// Lieferpruefung in der Reihenfolge Zone, Vollstaendigkeit der Zone, Oeffnungszeit; gemeinsam fuer
// `createOrder`, `amendOrder` und die Rechnung `quoteOrder`. Die Adresse geht nur in die reine
// Zuordnung, nie in eine Fehlermeldung.

// Werte der Zone: Zone, Gebuehr und Mindestbestellwert werden in die Bestellung eingefroren; Name und
// Lieferzeit dienen nur der Anzeige. Gebuehr und Mindestbestellwert sind hier immer gesetzt (sonst
// `delivery_unavailable`); eine nicht gepflegte Lieferzeit bleibt `null` („keine Angabe") und ist kein
// Grund zur Ablehnung.
export type DeliveryTerms = {
  readonly zone_id: DeliveryZone['id'];
  readonly zone_name: DeliveryZone['name'];
  readonly delivery_fee_cents: NonNullable<DeliveryZone['delivery_fee_cents']>;
  readonly min_order_cents: NonNullable<DeliveryZone['min_order_cents']>;
  readonly delivery_time_minutes: DeliveryZone['delivery_time_minutes'];
};

// Teilmenge von CreateOrderError und AmendOrderError, damit beide Aufrufer sie unveraendert
// zurueckgeben koennen.
export type DeliveryTermsError = 'outside_delivery_area' | 'delivery_unavailable' | 'closed';

export type DeliveryTermsResult =
  | { readonly ok: true; readonly terms: DeliveryTerms }
  | { readonly ok: false; readonly error: DeliveryTermsError };

// Type-Aliase statt interface, damit der Constraint Record<string, unknown> von execute<…> passt.
type ZoneAreaRow = { zone_id: string; postal_code: string; district: string | null };
type ZoneRow = {
  name: string;
  delivery_fee_cents: string | number | null;
  min_order_cents: string | number | null;
  delivery_time_minutes: string | number | null;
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
  address: ZoneLookupAddress,
  timezone: string,
  now: Date,
): Promise<DeliveryTermsResult> {
  const areasRes = await tx.execute<ZoneAreaRow>(
    sql`select zone_id, postal_code, district from delivery_zone_areas`,
  );
  const areas: readonly ZoneArea[] = areasRes.rows;
  const resolution = resolveDeliveryZone(address, areas);
  // Mehrdeutig heisst fehlerhafte Pflege: nichts raten, gleiche Antwort wie „ausserhalb" (FA-17).
  if (resolution.kind !== 'zone') return { ok: false, error: 'outside_delivery_area' };

  const zoneRes = await tx.execute<ZoneRow>(sql`
    select name, delivery_fee_cents, min_order_cents, delivery_time_minutes
      from delivery_zones where id = ${resolution.zone_id}
  `);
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
    ok: true,
    terms: {
      zone_id: resolution.zone_id,
      zone_name: zone.name,
      delivery_fee_cents: Number(zone.delivery_fee_cents),
      min_order_cents: Number(zone.min_order_cents),
      delivery_time_minutes:
        zone.delivery_time_minutes === null ? null : Number(zone.delivery_time_minutes),
    },
  };
}
