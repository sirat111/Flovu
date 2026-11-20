import type {
  OpeningWindowText,
  OrderDetail,
  OrderType,
  RequestedTimeState,
  RestDayReason,
} from '@fluvo/schemas';
import { formatClock } from '../orders/format';
import { minutesLabel } from './delivery-format';
import type { DraftTime, DraftWhen } from './order-draft';
import type { OrderPreviewState } from './use-order-preview';

// Zeit auf „Neue Bestellung“ in Wörtern (Prototyp annahme-bestellung, `preStatus`). Ob die Wunschzeit geht, sagt
// nur der Server; hier wird es nur benannt, in der Zeitzone des Restaurants. Die Uhr kommt herein.

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MS_PER_DAY = 86_400_000;

const REST_DAY_WORD: Readonly<Record<RestDayReason, string>> = {
  ruhetag: 'Ruhetag',
  urlaub: 'Urlaub',
  feiertag: 'Feiertag',
};

// Ein Kalendertag ist ein reines Datum: als UTC-Mitternacht gelesen, damit er in keiner Zeitzone verrutscht.
export function shortDay(date: string): string {
  const at = new Date(Date.parse(`${date}T00:00:00.000Z`));
  return `${WEEKDAYS[at.getUTCDay()] ?? ''} ${at.getUTCDate()}.${at.getUTCMonth() + 1}.`;
}

// Ausgeschrieben für eine Ansage („Donnerstag, 22. Oktober“): Ein Vorleser liest „Do 22.10.“ sonst Zeichen für Zeichen.
const LONG_DAY = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

export function longDay(date: string): string {
  return LONG_DAY.format(new Date(Date.parse(`${date}T00:00:00.000Z`)));
}

export function requestedDayName(date: string, today: string): string {
  if (date === '') return 'Kein Datum';
  const offset = Math.round(
    (Date.parse(`${date}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / MS_PER_DAY,
  );
  if (offset === 0) return `Heute, ${shortDay(date)}`;
  if (offset === 1) return `Morgen, ${shortDay(date)}`;
  return shortDay(date);
}

// Der Kalendertag im Restaurant zu einem Zeitpunkt, `YYYY-MM-DD`.
export function todayIn(atMs: number, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(atMs));
}

function hoursText(hours: readonly OpeningWindowText[]): string {
  return hours.map((window) => `${window.open} bis ${window.close}`).join(', ');
}

export interface RequestedText {
  readonly tone: 'ok' | 'none' | 'bad';
  // Das Feld, das den Grund trägt; `null`: keines.
  readonly field: 'date' | 'time' | null;
  readonly title: string;
  readonly text: string;
  // Grund am Knopf „Bestellung anlegen“; `null`: es geht.
  readonly block: string | null;
}

const MISSING_DATE: RequestedText = {
  tone: 'none',
  field: 'date',
  title: 'Datum wählen',
  text: '',
  block: 'Erst das Datum wählen.',
};
const TIME_BLOCK = 'Erst die Uhrzeit wählen.';

export function requestedText({
  state,
  date,
  clock,
  timezone,
  checking = true,
}: {
  // `null`: Die Antwort des Servers ist noch unterwegs oder fehlt.
  readonly state: RequestedTimeState | null;
  readonly date: string;
  readonly clock: string;
  readonly timezone: string;
  // `false`: Es kommt gerade keine Antwort (keine Verbindung, Fehler). Beim Anlegen entscheidet der Server.
  readonly checking?: boolean;
}): RequestedText {
  if (date === '') return MISSING_DATE;
  if (state === null) {
    return {
      tone: 'none',
      field: null,
      title: checking ? 'Wird geprüft …' : 'Öffnungszeit gerade nicht prüfbar',
      text: '',
      block: clock === '' ? TIME_BLOCK : null,
    };
  }
  switch (state.state) {
    case 'time_missing':
      return {
        tone: 'none',
        field: null,
        title: `Geöffnet von ${hoursText(state.hours)}`,
        text: 'Uhrzeit wählen.',
        block: TIME_BLOCK,
      };
    case 'ok':
      return {
        tone: 'ok',
        field: null,
        title: `Geöffnet von ${hoursText([state.window])}`,
        text: '',
        block: null,
      };
    case 'closed': {
      const title = `Um ${clock} geschlossen`;
      const text = `Geöffnet von ${hoursText(state.hours)}.`;
      return { tone: 'bad', field: 'time', title, text, block: `${title}. ${text}` };
    }
    case 'rest_day': {
      const title = `${shortDay(date)}: ${REST_DAY_WORD[state.reason]}`;
      const text = 'Anderen Tag wählen.';
      return { tone: 'bad', field: 'date', title, text, block: `${title}. ${text}` };
    }
    case 'past': {
      if (state.field === 'date') {
        const title = `${shortDay(date)} ist schon vorbei`;
        const today = todayIn(Date.parse(state.server_time), timezone);
        return {
          tone: 'bad',
          field: 'date',
          title,
          text: `Heute ist ${shortDay(today)}`,
          block: `${title}.`,
        };
      }
      const title = `${clock} ist schon vorbei`;
      return {
        tone: 'bad',
        field: 'time',
        title,
        text: `Jetzt ist es ${formatClock(state.server_time, timezone)}.`,
        block: `${title}.`,
      };
    }
  }
}

// Zeile unter der Summe, je Bestellart in eigenen Worten.
export function durationHint(orderType: OrderType, minutes: number): string {
  const label = minutesLabel(minutes);
  if (orderType === 'delivery') return `Lieferzeit ${label}`;
  return orderType === 'pickup' ? `Abholung in ${label}` : `Fertig in ${label}`;
}

export function preorderHint(date: string, clock: string, today: string): string {
  const time = clock === '' ? 'Uhrzeit fehlt' : clock;
  return `Vorbestellung: ${requestedDayName(date, today)} · ${time}`;
}

// Die zugesagte Zeit einer angelegten Bestellung, nur zum Lesen: In der Ansicht „Ändern“ wird sie nicht umgestellt.
export function orderTimeHint(
  order: Pick<OrderDetail, 'is_preorder' | 'confirmed_minutes' | 'due_at'>,
  orderType: OrderType,
  timezone: string,
  nowMs: number,
): string | null {
  if (order.is_preorder && order.due_at !== null) {
    const date = todayIn(Date.parse(order.due_at), timezone);
    return preorderHint(date, formatClock(order.due_at, timezone), todayIn(nowMs, timezone));
  }
  return order.confirmed_minutes === null ? null : durationHint(orderType, order.confirmed_minutes);
}

// Ohne eigene Wahl gilt die Dauer; bei geschlossenem Restaurant geht von Hand nur die Vorbestellung.
export function whenOf(time: DraftTime, closedNow: boolean): DraftWhen {
  return time.when ?? (closedNow ? 'preorder' : 'minutes');
}

export function chosenMinutesOf(time: DraftTime, preselected: number | null): number | null {
  return time.minutes ?? preselected;
}

// Texte zur Zeit auf der Seite „Neue Bestellung“: was zur Wunschzeit einer Vorbestellung gilt, ob das die
// Anlage sperrt, und der Hinweis zur Zeit am Zettel (Wunschzeit oder Dauer).
export function timeTextsOf({
  time,
  orderType,
  when,
  preview,
  preselectedMinutes,
  timezone,
  today,
}: {
  readonly time: DraftTime;
  readonly orderType: OrderType;
  readonly when: DraftWhen;
  readonly preview: OrderPreviewState;
  readonly preselectedMinutes: number | null;
  readonly timezone: string;
  readonly today: string;
}) {
  const requestedState = preview.kind === 'ready' ? preview.preview.time.requested : null;
  const preorderText = requestedText({
    state: requestedState,
    date: time.date,
    clock: time.clock,
    timezone,
    checking: preview.kind === 'ready' || preview.kind === 'pending',
  });
  const preorderBlock = when === 'preorder' ? preorderText.block : null;
  const chosenMinutes = chosenMinutesOf(time, preselectedMinutes);
  const timeHint =
    when === 'preorder'
      ? preorderHint(time.date, time.clock, today)
      : chosenMinutes === null
        ? null
        : durationHint(orderType, chosenMinutes);
  return { preorderText, preorderBlock, timeHint };
}
