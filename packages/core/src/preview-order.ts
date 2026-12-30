import { sql, type Tx } from '@fluvo/db';
import {
  isAwaitingPlace,
  type Actor,
  type BusinessDate,
  type ChosenCombos,
  type OrderPreviewResponse,
  type OrderQuote,
  type PreviewChosenCombos,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { onTopCentsOf } from './combo-pricing.js';
import { comboSuggestionsFor } from './combo-suggestions.js';
import { expectsContactName } from './contact-name-rule.js';
import { readOpeningRules, resolveOpeningState } from './opening-state.js';
import {
  createOrderVerdict,
  quoteOrderGoods,
  type CreateOrderVerdict,
  type QuotedGoods,
} from './order-quote.js';
import {
  isOnRaster,
  orderBusinessDateOf,
  rasterOf,
  rasterValues,
  requestedInstantOf,
  requestedScheduleOf,
  requestedTimeStateOf,
  type RequestedSchedule,
  type TimeRasterSettings,
} from './order-time.js';
import { promisedMinutesOf } from './promised-minutes.js';
import { TENANT } from './sql-helpers.js';
import { TENANT_CLOCK_COLUMNS, type TenantClock } from './tenant-clock.js';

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

type TenantSettingsRow = TimeRasterSettings & {
  pickup_time_minutes: number;
  require_name_takeaway: boolean;
};
type TenantPreviewRow = TenantSettingsRow & TenantClock;

// Der Wert zum Vorauswählen: die Zusage nach `promisedMinutesOf`, bei einer Lieferung mit dem Wert der bestimmten Zone.
export function suggestedMinutesOf(quote: OrderQuote, pickupMinutes: number): number | null {
  return promisedMinutesOf(quote.order_type, pickupMinutes, zoneMinutesOf(quote));
}

function zoneMinutesOf(quote: OrderQuote): number | null {
  if (quote.order_type !== 'delivery' || !quote.open) return null;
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

// `actor`: wer fragt, aus der Sitzung, nie aus dem Body; Kombis schlaegt die Vorschau nur dem vor, der eine
// waehlen darf (`mayChooseCombos`), ohne Akteur niemandem.
export interface PreviewOptions {
  readonly actor?: Actor;
  // `false`: keine Kombi-Vorschlaege rechnen, wenn der Aufrufer sie nicht zeigt.
  readonly suggestCombos?: boolean;
}

// Beim Aendern (`previewAmendment`): die Waren aus Karte und eingefrorenen Zeilen und der gespeicherte Geschaeftstag
// der Bestellung. Nur innerhalb des Kerns; von aussen gibt es dafuer `previewAmendment`.
export interface AmendedGoods {
  readonly goods: QuotedGoods;
  // Die Gruppen der geaenderten Fassung (uebernommene und neu gewaehlte) oder die abgelehnte neue Wahl.
  readonly combos: ChosenCombos;
  readonly business_date: BusinessDate;
}

// Je Stueck einer gewaehlten Kombi, was seine Zeile zum Anteil obendrauf traegt (Wahl, bezahlte Belaege und Extras,
// abzueglich Ausgleich): `line_total_cents − share_cents` der Zeile, wie im Detail. Der Server nennt es, damit der
// Zettel nichts rechnet. Eine Gruppe steht nur neben bepreisten Waren (`chosenMismatch` im Schema).
function previewCombosOf(combos: ChosenCombos, goods: OrderQuote['goods']): PreviewChosenCombos {
  if (!combos.ok) return combos;
  return {
    ok: true,
    groups: combos.groups.map((group) => ({
      ...group,
      pieces: group.pieces.map((piece) => {
        const line = goods.ok ? goods.lines[piece.item_index] : undefined;
        if (line === undefined)
          throw new Error('previewOrder: Kombi-Stueck ohne Zeile (Invariante)');
        return {
          ...piece,
          on_top_cents: onTopCentsOf({
            line_total_cents: line.line_total_cents,
            share_cents: piece.share_cents,
          }),
        };
      }),
    })),
  };
}

// Nur als einziger Aufruf einer eigenen Transaktion verwenden: sie wird hier auf „nur lesen" gestellt,
// danach scheitert jedes Schreiben in derselben Transaktion.
export function previewOrder(
  tx: Tx,
  draft: OrderQuoteDraft,
  now: Date,
  options: PreviewOptions = {},
): Promise<OrderPreview> {
  return previewOrderWith(tx, draft, now, options);
}

// Wie `previewOrder`; mit `amended` kommen die Waren nicht aus der Karte.
export async function previewOrderWith(
  tx: Tx,
  draft: OrderQuoteDraft,
  now: Date,
  options: PreviewOptions,
  amended?: AmendedGoods,
): Promise<OrderPreview> {
  // Die Datenbank selbst verbietet in dieser Transaktion jedes Schreiben (25006), nicht nur der Code.
  await tx.execute(sql`set transaction read only`);
  // Eine Abfrage fuer Uhr und Einstellungen des Restaurants.
  const tenantRes = await tx.execute<TenantPreviewRow>(
    sql`select ${TENANT_CLOCK_COLUMNS}, require_name_takeaway, delivery_time_step_minutes,
               delivery_time_max_minutes, pickup_time_step_minutes, pickup_time_max_minutes,
               pickup_time_minutes
          from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) {
    throw new Error('previewOrder: Tenant-Einstellungen nicht lesbar (kein Tenant-Kontext?)');
  }
  // Derselbe Geschaeftstag wie in `quoteOrder` und `createOrder` (ADR 0065 Punkt 5).
  const schedule = requestedScheduleOf(draft.requested_time, tenant.timezone, now);
  const businessDate = orderBusinessDateOf(
    schedule,
    tenant.timezone,
    now,
    tenant.business_day_cutoff,
  );
  // Wer eine Kombi waehlen darf, prueft die Rechnung am Akteur wie beim Anlegen.
  const { quote, goods, combos } = await quoteOrderGoods(
    tx,
    draft,
    tenant.timezone,
    now,
    businessDate,
    {
      ...(amended === undefined
        ? {}
        : { goodsOf: async () => ({ goods: amended.goods, combos: amended.combos }) }),
      ...(options.actor === undefined ? {} : { actor: options.actor }),
    },
  );
  // Wer den Gesamtpreis setzen darf, entscheidet die Route (nur Sitzungen einer Person).
  const verdict = createOrderVerdict(quote, {
    ...(draft.manual_total_cents === undefined
      ? {}
      : { manualTotalCents: draft.manual_total_cents }),
    ...(schedule.kind === 'past' ? { requestedTimePast: true } : {}),
    ...(combos.ok ? {} : { comboRejection: combos }),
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
    // Beim Aendern gilt der gespeicherte Geschaeftstag der Bestellung; uebernommene Positionen haben keinen Kartenbezug
    // und kommen darum nicht in Frage.
    combo_suggestions:
      options.suggestCombos === false
        ? []
        : await comboSuggestionsFor(tx, {
            actor: options.actor,
            goods,
            on: {
              business_date: amended?.business_date ?? businessDate,
              order_type: draft.order_type,
            },
          }),
    // Dieselben Gruppen, die `createOrder` mit derselben Wahl einfrieren wuerde, oder die abgelehnte Wahl.
    chosen_combos: previewCombosOf(combos, quote.goods),
  };
}
