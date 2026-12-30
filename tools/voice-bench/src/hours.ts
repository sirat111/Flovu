import {
  isTooSoon,
  largeOrderVerdict,
  requestedDateOf,
  requestedInstantOf,
  requestedTimeCheckOf,
  spokenClockOf,
  type RequestedTimeRules,
  type SaidTime,
} from '@fluvo/core';
import {
  DEFAULT_LARGE_ORDER_LEAD_HOURS,
  DEFAULT_LARGE_ORDER_THRESHOLD_ITEMS,
  RequestedDaySchema,
  type RequestedDay,
  type RequestedTime,
  type RequestedTimeCheck,
} from '@fluvo/schemas';

// Uhr und Öffnungszeiten des erfundenen Restaurants. Datum, Öffnungszeit, Vorlauf und Großbestellung entscheiden dieselben
// Regeln des Kerns wie im Betrieb; hier stehen nur die Werte, die dort aus der Datenbank kommen.

// Donnerstag, 19 Uhr in Berlin.
export const BENCH_NOW = new Date('2026-01-01T18:00:00Z');
const TIMEZONE = 'Europe/Berlin';
const CLOSES_AT = '22:00';

// Dienstag bis Sonntag am Abend, Montag ist Ruhetag (0 = Sonntag).
const RULES: RequestedTimeRules = {
  clock: { timezone: TIMEZONE, business_day_cutoff: '04:00' },
  windows: [2, 3, 4, 5, 6, 0].map((weekday) => ({
    weekday,
    open_time: '17:00',
    close_time: CLOSES_AT,
  })),
  closures: [],
};
const LARGE_ORDER = {
  threshold_items: DEFAULT_LARGE_ORDER_THRESHOLD_ITEMS,
  lead_hours: DEFAULT_LARGE_ORDER_LEAD_HOURS,
};

export const OPENING_NOW = {
  outcome: 'open',
  next_step: 'proceed',
  open_until: CLOSES_AT,
} as const;

export const checkWish = (said: SaidTime): RequestedTimeCheck | undefined =>
  requestedTimeCheckOf(said, RULES, BENCH_NOW);

const instantOf = (requested: RequestedTime | undefined): Date | null =>
  requested === undefined ? null : requestedInstantOf(requested, TIMEZONE);

export const isTooLarge = (
  items: readonly { readonly quantity: number }[],
  requested: RequestedTime | undefined,
): boolean =>
  largeOrderVerdict({ items, requestedAt: instantOf(requested) }, LARGE_ORDER, BENCH_NOW) ===
  'needs_human';

export function isWishTooSoon(requested: RequestedTime | undefined, usualMinutes: number): boolean {
  const at = instantOf(requested);
  return at !== null && isTooSoon(at, usualMinutes, BENCH_NOW);
}

// Der Tag und die Uhrzeit, die gemeint sind, in einer Form zum Vergleichen: „freitag“ und „tomorrow“ sind derselbe Tag,
// „19 Uhr“ und „19:00“ dieselbe Zeit. Eine unlesbare Uhrzeit zählt wie keine.
export function meantBy({ day = 'none', time }: SaidTime): string {
  const clock = time === undefined ? undefined : spokenClockOf(time);
  if (day === 'later') return day;
  if (day === 'none') return time === undefined ? day : `${day} ${clock ?? '?'}`;
  return `${requestedDateOf(day, clock ?? null, RULES.clock, BENCH_NOW)} ${clock ?? '?'}`;
}

// In derselben Form: wofür der Server die Bestellung vorgemerkt hat.
export const momentOf = (requested: RequestedTime | undefined): string =>
  requested === undefined ? 'none' : `${requested.date} ${requested.time}`;

// Jedes Kennwort, das hier und jetzt denselben Tag meint.
export const sameDays = ({ day, time }: SaidTime): readonly RequestedDay[] =>
  RequestedDaySchema.options.filter(
    (other) => meantBy({ day: other, time }) === meantBy({ day, time }),
  );

// So schreibt die KI eine Uhrzeit auf, die der Server lesen kann.
export function clockSpellings(time: string): readonly string[] {
  const [hours = '', minutes = ''] = time.split(':');
  const hour = String(Number(hours));
  const full = minutes === '00' ? `${hour} Uhr` : `${hour} Uhr ${minutes}`;
  return [...new Set([time, `${time} Uhr`, `${hours}.${minutes}`, full])];
}

const WEEKDAY = new Intl.DateTimeFormat('de-DE', { weekday: 'long', timeZone: 'UTC' });

// Ob ein vorgelesener Text Wochentag und Uhrzeit nennt, mit Ziffern wie in den Sätzen des Servers.
export function namesMoment(text: string, { date, time }: RequestedTime): boolean {
  const [hours = '', minutes = ''] = time.split(':');
  const onTheHour = minutes === '00' ? String.raw`|\s*uhr(?!\s*\d)` : '';
  const clock = new RegExp(
    String.raw`(?<!\d)0?${Number(hours)}(?:[:.]${minutes}(?!\d)|\s*uhr\s*${minutes}(?!\d)${onTheHour})`,
    'iu',
  );
  const weekday = WEEKDAY.format(new Date(`${date}T00:00:00Z`));
  return clock.test(text) && text.toLocaleLowerCase('de-DE').includes(weekday.toLowerCase());
}
