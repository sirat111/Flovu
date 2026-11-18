import type {
  BusinessDate,
  OrderType,
  RequestedTime,
  RequestedTimeDraft,
  RequestedTimeState,
  RestDayReason,
} from '@fluvo/schemas';
import { businessDateFor, zonedWallTimeToUtc } from './business-date.js';
import {
  openingWindowsOn,
  restDayReasonOn,
  windowCarrying,
  type DatedClosure,
  type OpeningWindow,
} from './opening-hours-rule.js';
import { minutesOfDay } from './time-of-day.js';

// Zeitregeln einer Bestellung, rein und mit hereingereichter Uhr (FA-05 Schritt 5 und 1c): das Raster je
// Bestellart, die Faelligkeit und was der Server zu einer Wunschzeit sagt. Die eine Stelle fuer die Rechnung
// `due_at`; die Oberflaeche rechnet keine Faelligkeit.

const MS_PER_MINUTE = 60_000;

export interface TimeRaster {
  readonly step_minutes: number;
  readonly max_minutes: number;
}

// Die Einstellungen je Restaurant, wie sie in `tenants` stehen (ADR 0019).
export type TimeRasterSettings = {
  readonly delivery_time_step_minutes: number;
  readonly delivery_time_max_minutes: number;
  readonly pickup_time_step_minutes: number;
  readonly pickup_time_max_minutes: number;
};

// Abholung und Mitnehmen nutzen dasselbe Raster (FA-05 1a, 1b).
export function rasterOf(orderType: OrderType, settings: TimeRasterSettings): TimeRaster {
  return orderType === 'delivery'
    ? {
        step_minutes: settings.delivery_time_step_minutes,
        max_minutes: settings.delivery_time_max_minutes,
      }
    : {
        step_minutes: settings.pickup_time_step_minutes,
        max_minutes: settings.pickup_time_max_minutes,
      };
}

export function rasterValues(raster: TimeRaster): readonly number[] {
  const values: number[] = [];
  for (let m = raster.step_minutes; m <= raster.max_minutes; m += raster.step_minutes) {
    values.push(m);
  }
  return values;
}

export function isOnRaster(raster: TimeRaster, minutes: number): boolean {
  return minutes > 0 && minutes <= raster.max_minutes && minutes % raster.step_minutes === 0;
}

// Der Treiber liefert Zeiten als Date und Zahlen je nach Typ auch als Text.
export function dueAtOf(order: {
  readonly created_at: Date | string;
  readonly confirmed_minutes: string | number | null;
  readonly requested_time: Date | string | null;
}): string | null {
  if (order.requested_time !== null) return new Date(order.requested_time).toISOString();
  if (order.confirmed_minutes === null) return null;
  const created = new Date(order.created_at).getTime();
  return new Date(created + Number(order.confirmed_minutes) * MS_PER_MINUTE).toISOString();
}

function datePartsOf(date: string): {
  readonly year: number;
  readonly month: number;
  readonly day: number;
} {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    throw new Error('order-time: unerwartetes Datumsformat');
  }
  return { year, month, day };
}

// Datum und Uhrzeit sind die Wanduhr des Restaurants; das Datum ist der Kalendertag.
export function requestedInstantOf(requested: RequestedTime, timezone: string): Date {
  const { year, month, day } = datePartsOf(requested.date);
  return zonedWallTimeToUtc(year, month, day, minutesOfDay(requested.time), timezone);
}

// Eine Uhrzeit innerhalb eines Geschaeftstags: vor der Tagesgrenze gehoert sie zum Kalendertag danach. So bleibt
// der Geschaeftstag einer Vorbestellung beim Umstellen derselbe.
export function businessClockInstant(
  businessDate: string,
  clock: string,
  timezone: string,
  cutoff: string,
): Date {
  const { year, month, day } = datePartsOf(businessDate);
  const minutes = minutesOfDay(clock);
  const shift = minutes < minutesOfDay(cutoff) ? 1 : 0;
  const calendar = new Date(Date.UTC(year, month - 1, day + shift));
  return zonedWallTimeToUtc(
    calendar.getUTCFullYear(),
    calendar.getUTCMonth() + 1,
    calendar.getUTCDate(),
    minutes,
    timezone,
  );
}

// Uhrzeit eines Zeitpunkts in der Zeitzone des Restaurants, `HH:MM`.
export function clockIn(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(instant);
}

export type RequestedSchedule =
  | { readonly kind: 'none' }
  // Das gewaehlte Datum reist mit, damit der Geschaeftstag der Vorschau ohne die Eingabe bestimmbar ist.
  | { readonly kind: 'time_missing'; readonly date: BusinessDate }
  | { readonly kind: 'past' }
  | { readonly kind: 'at'; readonly instant: Date };

// Eine Rechnung fuer beide Pfade (ADR 0040, Nachtrag 2026-11-05): Was die Rechnung zu Wunschzeit und Uhr wissen
// muss. Ein vergangener Tag ist auch ohne Uhrzeit vorbei.
export function requestedScheduleOf(
  requested: RequestedTimeDraft | undefined,
  timezone: string,
  now: Date,
): RequestedSchedule {
  if (requested === undefined) return { kind: 'none' };
  if (requested.date < businessDateFor(now, timezone, '00:00')) return { kind: 'past' };
  if (requested.time === null) return { kind: 'time_missing', date: requested.date };
  const instant = requestedInstantOf({ date: requested.date, time: requested.time }, timezone);
  return instant.getTime() <= now.getTime() ? { kind: 'past' } : { kind: 'at', instant };
}

// Der Geschaeftstag einer Bestellung: `orders.business_date` und der Tag, nach dem ein Tagespreis gilt (ADR 0065
// Punkt 5). Eine Vorbestellung zaehlt zum Tag ihrer Wunschzeit (K3, Faelligkeit); solange in der Vorschau nur das
// Datum gewaehlt ist, zaehlt dieses Datum. Ohne gueltige Wunschzeit der laufende Tag — eine vergangene Wunschzeit
// wird abgelehnt, das Tor des Tagesabschlusses prueft dann den laufenden Tag.
export function orderBusinessDateOf(
  schedule: RequestedSchedule,
  timezone: string,
  now: Date,
  cutoff: string,
): BusinessDate {
  if (schedule.kind === 'at') return businessDateFor(schedule.instant, timezone, cutoff);
  if (schedule.kind === 'time_missing') return schedule.date;
  return businessDateFor(now, timezone, cutoff);
}

// Was die Annahme zu Datum und Uhrzeit liest. Die Uhrzeit entscheidet: Auch an einem Tag ohne eigenes Fenster
// kann sie in der Nacht vom Vortag getragen sein.
export function requestedTimeStateOf(
  requested: RequestedTimeDraft,
  timezone: string,
  now: Date,
  openingHours: readonly OpeningWindow[],
  closures: readonly DatedClosure[],
  cutoff = '04:00',
): RequestedTimeState {
  const serverTime = now.toISOString();
  const schedule = requestedScheduleOf(requested, timezone, now);
  if (schedule.kind === 'past') {
    return {
      state: 'past',
      field:
        requested.time === null || requested.date < businessDateFor(now, timezone, '00:00')
          ? 'date'
          : 'time',
      server_time: serverTime,
    };
  }
  const hours = openingWindowsOn(requested.date, openingHours, closures);
  const reason: RestDayReason = restDayReasonOn(requested.date, closures);
  if (schedule.kind === 'time_missing' || schedule.kind === 'none') {
    const [first, ...rest] = hours;
    if (first === undefined) return { state: 'rest_day', reason };
    return { state: 'time_missing', hours: [first, ...rest] };
  }
  const window = windowCarrying(schedule.instant, timezone, openingHours, closures);
  if (window !== null) {
    return {
      state: 'ok',
      window,
      due_at: schedule.instant.toISOString(),
      business_date: businessDateFor(schedule.instant, timezone, cutoff),
    };
  }
  const [first, ...rest] = hours;
  if (first === undefined) return { state: 'rest_day', reason };
  return { state: 'closed', hours: [first, ...rest] };
}
