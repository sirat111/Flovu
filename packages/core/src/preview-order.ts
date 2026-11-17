import { sql, type Tx } from '@fluvo/db';
import {
  isAwaitingPlace,
  type OrderPreviewResponse,
  type OrderQuote,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { expectsContactName } from './contact-name-rule.js';
import { readOpeningRules, resolveOpeningState } from './opening-state.js';
import {
  createOrderVerdict,
  quoteOrder,
  type CreateOrderVerdict,
  type QuotedGoodsSource,
} from './order-quote.js';
import {
  isOnRaster,
  rasterOf,
  rasterValues,
  requestedInstantOf,
  requestedScheduleOf,
  requestedTimeStateOf,
  type RequestedSchedule,
  type TimeRasterSettings,
} from './order-time.js';
import { TENANT } from './sql-helpers.js';

// Vorschau fuer die Annahme (ADR 0040): dieselbe Rechnung und dasselbe Urteil wie `createOrder`, nur
// lesend. Die Vorschau ist Hinweis — `createOrder` rechnet beim Anlegen neu. Zeitzone aus dem Tenant,
// Uhr hereingereicht; beides nie vom Aufrufer.

// Antwort-Form der Vorschau aus dem Schema (eine Definition); das Urteil ohne die eingefrorene
// Bestellung, die steht schon in der Rechnung.
export type OrderPreview = OrderPreviewResponse;

function previewVerdictOf(
  verdict: CreateOrderVerdict,
  schedule: RequestedSchedule,
): OrderPreview['verdict'] {
  if (verdict.ok) {
    return schedule.kind === 'time_missing'
      ? { ok: false, incomplete: 'requested_time_missing' }
      : { ok: true };
  }
  return 'incomplete' in verdict
    ? { ok: false, incomplete: verdict.incomplete }
    : { ok: false, error: verdict.error };
}

// Gesetzter Gesamtpreis neben der berechneten Summe — nur, wenn das Urteil ihn als Ausnahme
// angenommen hat (ADR 0048); gleich berechnet oder abgelehnt ist er `null`.
function manualTotalOf(verdict: CreateOrderVerdict): OrderPreview['manual_total'] {
  if (!verdict.ok || !verdict.manual_total) return null;
  return {
    total_cents: verdict.payable_total_cents,
    computed_total_cents: verdict.computed_total_cents,
  };
}

type TenantPreviewRow = TimeRasterSettings & {
  pickup_time_minutes: number;
  timezone: string;
  business_day_cutoff: string;
  require_name_takeaway: boolean;
};

// Der Wert zum Vorauswählen: bei Abholung und Mitnehmen der Abhol-Zeitwert des Restaurants, bei einer Lieferung der
// Wert der bestimmten Zone, sonst keiner.
function suggestedMinutesOf(quote: OrderQuote, pickupMinutes: number): number | null {
  if (quote.order_type !== 'delivery') return pickupMinutes;
  if (!quote.open) return null;
  const { delivery } = quote;
  if (isAwaitingPlace(delivery) || !delivery.ok) return null;
  return delivery.terms.delivery_time_minutes;
}

async function requestedStateOf(
  tx: Tx,
  draft: OrderQuoteDraft,
  tenant: TenantPreviewRow,
  now: Date,
): Promise<OrderPreview['time']['requested']> {
  const requested = draft.requested_time;
  if (requested === undefined) return null;
  // Ohne Uhrzeit zaehlt irgendeine Zeit dieses Kalendertags: Gelesen wird ab dem Vortag, dessen Fenster bis
  // hierher reichen koennen.
  const at = requestedInstantOf(
    { date: requested.date, time: requested.time ?? '12:00' },
    tenant.timezone,
  );
  const rules = await readOpeningRules(tx, tenant.timezone, at);
  return requestedTimeStateOf(
    requested,
    tenant.timezone,
    now,
    rules.windows,
    rules.closures,
    tenant.business_day_cutoff,
  );
}

// Nur als einziger Aufruf einer eigenen Transaktion verwenden: sie wird hier auf „nur lesen" gestellt,
// danach scheitert jedes Schreiben in derselben Transaktion.
// `goodsOf`: woher die Waren kommen; ohne Angabe aus der Karte. Nur die Vorschau beim Aendern reicht eine eigene
// Quelle herein (`previewAmendment`).
export async function previewOrder(
  tx: Tx,
  draft: OrderQuoteDraft,
  now: Date,
  goodsOf?: QuotedGoodsSource,
): Promise<OrderPreview> {
  // Die Datenbank selbst verbietet in dieser Transaktion jedes Schreiben (25006), nicht nur der Code.
  await tx.execute(sql`set transaction read only`);
  const tenantRes = await tx.execute<TenantPreviewRow>(
    sql`select timezone, business_day_cutoff, require_name_takeaway, delivery_time_step_minutes,
               delivery_time_max_minutes, pickup_time_step_minutes, pickup_time_max_minutes,
               pickup_time_minutes
          from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) {
    throw new Error('previewOrder: Tenant-Einstellungen nicht lesbar (kein Tenant-Kontext?)');
  }
  const quote = await quoteOrder(
    tx,
    draft,
    tenant.timezone,
    now,
    tenant.business_day_cutoff,
    goodsOf,
  );
  // Wer den Gesamtpreis setzen darf, entscheidet die Route (nur Sitzungen einer Person).
  const schedule = requestedScheduleOf(draft.requested_time, tenant.timezone, now);
  const verdict = createOrderVerdict(quote, {
    ...(draft.manual_total_cents === undefined
      ? {}
      : { manualTotalCents: draft.manual_total_cents }),
    ...(schedule.kind === 'past' ? { requestedTimePast: true } : {}),
  });
  const raster = rasterOf(draft.order_type, tenant);
  const suggested = suggestedMinutesOf(quote, tenant.pickup_time_minutes);
  return {
    quote,
    verdict: previewVerdictOf(verdict, schedule),
    contact_name_expected: expectsContactName(draft.order_type, tenant.require_name_takeaway),
    manual_total: manualTotalOf(verdict),
    time: {
      now: await resolveOpeningState(tx, tenant.timezone, now),
      raster_minutes: [...rasterValues(raster)],
      preselected_minutes: suggested !== null && isOnRaster(raster, suggested) ? suggested : null,
      requested: await requestedStateOf(tx, draft, tenant, now),
    },
  };
}
