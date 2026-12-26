import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type {
  AddClosureBody,
  AffectedPreorder,
  ClosureKind,
  OpeningHoursResponse,
  OpeningWindowInput,
  OpeningWindowProblem,
  OwnerClosure,
} from '@fluvo/schemas';
import type { HoursRejection, OwnerHoursApi } from '../api/owner-hours';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import { keepFocusInside } from '../focus-trap';
import {
  AlertIcon,
  BackIcon,
  CalendarIcon,
  ChevronIcon,
  ClockIcon,
  CloseIcon,
  OfflineIcon,
  PlusIcon,
  TickIcon,
} from '../icons';
import { withoutReload } from '../link-click';
import {
  BlockedLine,
  SheetReasonScope,
  useWriteLock,
  useWriteLockReasonId,
  PageAccessReason,
  PageAccessScope,
} from '../operator/write-lock';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { formatCents, formatClock, ORDER_TYPE_LABEL } from '../orders/format';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { useUnsavedGuard } from './use-unsaved-guard';
import { pathForOwnerView } from '../view-url';
import { ActButton } from './ActButton';
import { useChangeLock } from './change-lock';
import './owner.css';
import './owner-zones.css';
import './owner-hours.css';
import { SheetHeadRow } from '../SheetHead';
import { LoadOutageNote } from './LoadOutageNote';

const LOAD_SUBJECT = { name: 'Die Öffnungszeiten', plural: true, pronoun: 'Sie' } as const;

// Öffnungszeiten und Urlaub des Inhabers (Prototyp inhaber-oeffnungszeiten, FA-18): die Woche Montag bis Sonntag,
// je Tag die Fenster als Text und als Balken von Tagesgrenze zu Tagesgrenze, „heute“ als Wort markiert; je Tag ein
// Blatt mit mehreren Fenstern, auch über Mitternacht; datierte Ausnahmen eintragen und entfernen. Ob ein Fenster
// gilt (Tagesgrenze, Überschneidung), entscheidet der Server und sagt es je Fenster. Trifft eine Änderung
// angenommene Vorbestellungen, nennt die Seite sie und speichert erst nach „Trotzdem …“ mit genau diesen
// Bestellungen; fluvo storniert nichts. Nach jeder Änderung lädt die Seite neu, auch nach einem unklaren Ausgang.

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';
const BUSY_WHY = 'Wird gerade gespeichert.';
const SAVED_SUFFIX = 'Gilt ab dem nächsten Anruf.';
const BOTH_TIMES = 'Bitte Von und Bis ausfüllen.';
const PAGE_TITLE_KEY = 'page-title';
const NEW_CLOSURE_KEY = 'new-closure';
const SHEET_CLOSE_KEY = 'sheet-close';
const SHEET_TITLE_KEY = 'sheet-title';
const MINUTES_PER_DAY = 1440;

// Montag zuerst; `weekday` wie im Schema (0 = Sonntag).
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const DAY_NAME: Readonly<Record<number, string>> = {
  0: 'Sonntag',
  1: 'Montag',
  2: 'Dienstag',
  3: 'Mittwoch',
  4: 'Donnerstag',
  5: 'Freitag',
  6: 'Samstag',
};

const KIND_LABEL: Readonly<Record<ClosureKind, string>> = {
  urlaub: 'Urlaub',
  feiertag: 'Feiertag',
  ruhetag: 'Einmal geschlossen',
  sonderzeit: 'Andere Zeiten',
};
const KIND_ORDER: readonly ClosureKind[] = ['urlaub', 'feiertag', 'ruhetag', 'sonderzeit'];

export interface OwnerHoursProps {
  readonly api: OwnerHoursApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „heute“ und „Stand von“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  readonly onSessionExpired: () => void;
  // Blatt offen: Kopf und Leiste des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange: (open: boolean) => void;
  readonly onShowOverview?: () => void;
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly data: OpeningHoursResponse; readonly loadedAt: Date };

interface DraftWindow {
  readonly key: number;
  readonly open: string;
  readonly close: string;
}

interface DaySheet {
  readonly kind: 'day';
  readonly weekday: number;
  readonly windows: readonly DraftWindow[];
  // Die Fenster beim Öffnen: Woran sich zeigt, ob etwas geändert ist.
  readonly before: readonly OpeningWindowInput[];
  readonly errors: Readonly<Record<number, string>>;
  readonly form?: string | undefined;
}

interface ClosureErrors {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly open?: string | undefined;
  readonly close?: string | undefined;
  readonly form?: string | undefined;
}

interface ClosureSheet {
  readonly kind: 'closure';
  readonly closureKind: ClosureKind;
  readonly from: string;
  readonly to: string;
  readonly open: string;
  readonly close: string;
  readonly errors: ClosureErrors;
}

// Was nach „Trotzdem …“ noch einmal gesendet wird, jetzt mit den bestätigten Vorbestellungen.
type Retry =
  | { readonly action: 'day'; readonly weekday: number; readonly windows: OpeningWindowInput[] }
  | { readonly action: 'closure'; readonly body: AddClosureBody }
  | { readonly action: 'remove'; readonly closure: OwnerClosure };

interface ConfirmSheet {
  readonly kind: 'confirm';
  readonly what: string;
  readonly orders: readonly AffectedPreorder[];
  readonly retry: Retry;
  // Das Blatt, aus dem die Warnung kam; `null`, wenn sie von der Seite kam (Entfernen).
  readonly back: DaySheet | ClosureSheet | null;
  readonly form?: string | undefined;
}

type Sheet = DaySheet | ClosureSheet | ConfirmSheet;

// Steht im Blatt etwas, das beim Schließen verloren ginge? Die Warnung selbst nicht: Sie führt zurück in ihr Blatt.
function isChanged(sheet: Sheet): boolean {
  if (sheet.kind === 'confirm') return false;
  if (sheet.kind === 'closure') {
    return (
      sheet.closureKind !== 'urlaub' ||
      [sheet.from, sheet.to, sheet.open, sheet.close].some((value) => value !== '')
    );
  }
  const { windows, before } = sheet;
  return (
    windows.length !== before.length ||
    windows.some((w, n) => w.open !== before[n]?.open || w.close !== before[n]?.close)
  );
}

interface Said {
  readonly id: number;
  readonly text: string;
}

function toMinutes(clock: string): number {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
}

function crossesMidnight(open: string, close: string): boolean {
  return open !== '' && close !== '' && close < open;
}

const SHORT_DATE = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  timeZone: 'UTC',
});

// Kalenderdatum `YYYY-MM-DD` als „Do 24.12.“, in keiner Zeitzone verrutscht.
function dateShort(date: string): string {
  return SHORT_DATE.format(new Date(`${date}T12:00:00.000Z`)).replace('.,', '');
}

function dateRange(from: string, to: string): string {
  return from === to ? dateShort(from) : `${dateShort(from)} bis ${dateShort(to)}`;
}

// Kalenderdatum eines Zeitpunkts im Restaurant.
function localDate(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00.000Z`).getUTCDay();
}

function windowsText(windows: readonly { readonly open: string; readonly close: string }[]) {
  return windows.map((w) => `${w.open} bis ${w.close}`).join(', ');
}

function problemText(problem: OpeningWindowProblem, cutoff: string): string {
  switch (problem) {
    case 'same_times':
      return 'Von und Bis dürfen nicht gleich sein.';
    case 'cutoff_inside':
      return `Die Tagesgrenze um ${cutoff} liegt in diesem Fenster. Der Geschäftstag würde mitten im Betrieb umschlagen.`;
    case 'overlap':
      return 'Dieses Fenster überschneidet sich mit einem anderen, auch über Mitternacht.';
  }
}

function failureText(outcome: HoursRejection): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Das darfst du nicht.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal speichern.`;
    case 'invalid':
      return 'So lässt sich das nicht speichern. Zeiten und Daten prüfen.';
    case 'in_past':
      return 'Dieser Zeitraum ist schon vorbei.';
    default:
      return 'Keine sichere Antwort vom Server. Der Stand wird neu geladen. Noch einmal speichern schadet nicht.';
  }
}

function keptText(count: number): string {
  if (count === 0) return '';
  return count === 1
    ? ' 1 Vorbestellung bleibt bestehen.'
    : ` ${count} Vorbestellungen bleiben bestehen.`;
}

function closureLine(closure: OwnerClosure): string {
  const times =
    closure.kind === 'sonderzeit' ? `: ${closure.special_open} bis ${closure.special_close}` : '';
  const by = closure.created_by_name === null ? '' : ` · ${closure.created_by_name}`;
  return `${KIND_LABEL[closure.kind]}${times}${by}`;
}

function focusKey(root: HTMLElement | null, key: string): void {
  root?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
}

const everyTap = () => true;

// Balken von Tagesgrenze zu Tagesgrenze, damit ein Fenster über Mitternacht an einem Stück bleibt. Nur Anschauung
// für Sehende; die Zeiten stehen als Text daneben.
function DayBar({
  windows,
  cutoff,
}: {
  readonly windows: readonly { readonly open: string; readonly close: string }[];
  readonly cutoff: string;
}) {
  const start = toMinutes(cutoff);
  const pieces = windows.flatMap((w, n) => {
    const from = (toMinutes(w.open) - start + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const length = (toMinutes(w.close) - toMinutes(w.open) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    // Altbestand über die Tagesgrenze: zwei Stücke statt eines Balkens über den Rand.
    return from + length <= MINUTES_PER_DAY
      ? [{ key: `${n}`, x: from, width: length }]
      : [
          { key: `${n}a`, x: from, width: MINUTES_PER_DAY - from },
          { key: `${n}b`, x: 0, width: from + length - MINUTES_PER_DAY },
        ];
  });
  return (
    <svg
      className="daybar"
      viewBox={`0 0 ${MINUTES_PER_DAY} 10`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      {pieces.map((piece) => (
        <rect key={piece.key} x={piece.x} y={0} width={piece.width} height={10} />
      ))}
    </svg>
  );
}

// Die Woche, je Tag eine Zeile mit den Zeiten als Text und Balken; ein Tipp öffnet das Blatt des Tages. Die Zeile zeigt
// alles, was gespeichert ist; ohne Befugnis im Betreiber-Zugriff öffnet sie deshalb kein Blatt, sondern nennt den Grund,
// der unter dem Seitentitel steht.
function WeekList({
  data,
  labelledBy,
  today,
  onOpen,
  onBlocked,
}: {
  readonly data: OpeningHoursResponse;
  readonly labelledBy: string;
  readonly today: number;
  readonly onOpen: (weekday: number) => void;
  readonly onBlocked: (why: string) => void;
}) {
  const writeLock = useWriteLock('opening_hours');
  const lockId = useWriteLockReasonId(writeLock);
  return (
    <ul className="week" aria-labelledby={labelledBy}>
      {WEEK_ORDER.map((weekday) => {
        const day = data.week.find((d) => d.weekday === weekday);
        const windows = day?.windows ?? [];
        const isToday = weekday === today;
        return (
          <li key={weekday}>
            <button
              type="button"
              className={isToday ? 'dayrow dayrow--today' : 'dayrow'}
              data-focus-key={`day-${weekday}`}
              aria-haspopup={writeLock === null ? 'dialog' : undefined}
              aria-disabled={writeLock === null ? undefined : true}
              aria-describedby={lockId}
              onClick={() => (writeLock === null ? onOpen(weekday) : onBlocked(writeLock))}
            >
              <span className="dayrow__text">
                <b>{`${DAY_NAME[weekday] ?? ''}${isToday ? ' · heute' : ''}`}</b>
                {windows.length === 0 ? (
                  <span className="is-rest">Ruhetag</span>
                ) : (
                  <span>{windowsText(windows)}</span>
                )}
              </span>
              <ChevronIcon className="icon" />
              <DayBar windows={windows} cutoff={data.business_day_cutoff} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function InputField({
  id,
  label,
  hidden,
  type,
  value,
  error,
  hint,
  sharedError,
  onChange,
  onEnter,
}: {
  readonly id: string;
  readonly label: string;
  // Teil der Beschriftung nur für Vorleser („Zeitfenster 2“).
  readonly hidden?: string;
  readonly type: 'time' | 'date';
  readonly value: string;
  readonly error?: string | undefined;
  readonly hint?: string;
  // Fehler, der an einem Nachbarfeld steht, aber auch dieses Feld betrifft (Von und Bis eines Fensters).
  readonly sharedError?: string | undefined;
  readonly onChange: (value: string) => void;
  readonly onEnter: () => void;
}) {
  const described = [
    hint === undefined ? null : `${id}-hint`,
    error === undefined ? null : `${id}-err`,
    sharedError ?? null,
  ]
    .filter((d) => d !== null)
    .join(' ');
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
        {hidden === undefined ? null : <span className="visually-hidden"> {hidden}</span>}
      </label>
      <input
        className="field__input"
        id={id}
        data-focus-key={id}
        type={type}
        value={value}
        aria-invalid={error === undefined && sharedError === undefined ? undefined : true}
        aria-describedby={described === '' ? undefined : described}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event: ReactKeyboardEvent<HTMLInputElement>) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          onEnter();
        }}
      />
      {hint === undefined ? null : (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p className="field__error" id={`${id}-err`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// Im Betreiber-Zugriff (ADR 0075) ist die Seite mit der Befugnis `opening_hours` offen, sonst ganz gesperrt.
export function OwnerHours(props: OwnerHoursProps) {
  return (
    <PageAccessScope permission="opening_hours">
      <OwnerHoursPage {...props} />
    </PageAccessScope>
  );
}

function OwnerHoursPage({
  api,
  connection,
  timezone,
  now = () => new Date(),
  onSessionExpired,
  onSheetChange,
  onShowOverview,
}: OwnerHoursProps) {
  const ids = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Said | null>(null);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);
  const pendingFocusRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const windowKeyRef = useRef(0);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });
  const guard = useSheetTapGuard();
  const { backCount } = useOutageChanges(connection);
  const blockedReason = useChangeLock(connection, OFFLINE_WHY, DEGRADED_WHY, 'opening_hours');
  const why = blockedReason ?? (busy ? BUSY_WHY : null);
  useWorkHold(busy || sheet !== null);

  const say = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  const reload = useCallback(async () => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const result = await api.getHours();
    if (seq !== loadSeqRef.current) return;
    if (result.status === 'ok') {
      setLoad({ kind: 'ready', data: result.hours, loadedAt: nowRef.current() });
    } else if (result.status === 'session_expired') {
      onSessionExpiredRef.current();
    } else {
      setLoad((current) => (current.kind === 'ready' ? current : { kind: 'failed' }));
    }
  }, [api]);

  useEffect(() => {
    headingRef.current?.focus();
    void reload();
  }, [reload]);

  // Bei jeder Rückkehr nach online neu laden: Der Stand kann veraltet sein.
  const seenBackCount = useRef(backCount);
  useEffect(() => {
    if (seenBackCount.current === backCount) return;
    seenBackCount.current = backCount;
    void reload();
  }, [backCount, reload]);

  const sheetOpen = sheet !== null;
  useEffect(() => {
    onSheetChange(sheetOpen);
  }, [sheetOpen, onSheetChange]);

  // Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim Tipp noch ausstehen und verbrauchte das Ziel,
  // bevor es dasteht.
  useLayoutEffect(() => {
    const key = pendingFocusRef.current;
    if (key === null) return;
    pendingFocusRef.current = null;
    focusKey(rootRef.current, key);
  });

  const closeSheet = useCallback(() => {
    setSheet((current) => {
      if (current?.kind === 'day') pendingFocusRef.current = `day-${current.weekday}`;
      else if (current !== null) pendingFocusRef.current = NEW_CLOSURE_KEY;
      return null;
    });
  }, []);

  // Die Warnung führt zurück in ihr Blatt; kam sie von der Seite, schließt sie.
  const leaveConfirm = useCallback((current: ConfirmSheet) => {
    pendingFocusRef.current = SHEET_CLOSE_KEY;
    setSheet(current.back);
    if (current.back === null) pendingFocusRef.current = NEW_CLOSURE_KEY;
  }, []);

  const unsaved = useUnsavedGuard({
    open: sheetOpen,
    dirty: sheet !== null && isChanged(sheet),
    saving: busy,
    onClose: () => {
      if (sheet?.kind === 'confirm') leaveConfirm(sheet);
      else closeSheet();
    },
  });

  const data = load.kind === 'ready' ? load.data : null;
  const cutoff = data?.business_day_cutoff ?? '04:00';
  const today = weekdayOf(localDate(now(), timezone));

  const nextKey = () => {
    windowKeyRef.current += 1;
    return windowKeyRef.current;
  };

  const openDay = (weekday: number) => {
    const day = data?.week.find((d) => d.weekday === weekday);
    const before = (day?.windows ?? []).map((w) => ({ open: w.open, close: w.close }));
    pendingFocusRef.current = SHEET_CLOSE_KEY;
    setSheet({
      kind: 'day',
      weekday,
      windows: before.map((w) => ({ key: nextKey(), ...w })),
      before,
      errors: {},
    });
  };

  const openClosure = () => {
    pendingFocusRef.current = 'ckind-urlaub';
    setSheet({
      kind: 'closure',
      closureKind: 'urlaub',
      from: '',
      to: '',
      open: '',
      close: '',
      errors: {},
    });
  };

  // Eine Änderung zur Zeit. `null`: Es läuft schon eine, dieser Tipp zählt nicht.
  async function run<T extends { readonly status: string }>(
    send: () => Promise<T>,
  ): Promise<T | null> {
    if (sendingRef.current) return null;
    sendingRef.current = true;
    setBusy(true);
    try {
      return await send();
    } finally {
      sendingRef.current = false;
      setBusy(false);
      // Auch nach einem unklaren Ausgang: Der Stand des Servers zeigt, ob es angekommen ist.
      void reload();
    }
  }

  // Gemeinsame Antwort auf das, was jede Änderung zurückweisen kann. `true`: erledigt.
  const handledCommon = (outcome: HoursRejection): boolean => {
    if (outcome.status === 'session_expired') {
      onSessionExpiredRef.current();
      return true;
    }
    return false;
  };

  const warn = (
    what: string,
    orders: readonly AffectedPreorder[],
    retry: Retry,
    back: DaySheet | ClosureSheet | null,
  ) => {
    pendingFocusRef.current = SHEET_TITLE_KEY;
    setSheet({ kind: 'confirm', what, orders, retry, back });
  };

  const sendDay = async (
    weekday: number,
    windows: OpeningWindowInput[],
    confirmed: readonly AffectedPreorder[] | null,
    origin: DaySheet,
  ) => {
    const name = DAY_NAME[weekday] ?? '';
    const outcome = await run(() =>
      api.setDay(weekday, {
        windows,
        ...(confirmed === null ? {} : { confirmed_order_ids: confirmed.map((o) => o.id) }),
      }),
    );
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      setSheet(null);
      pendingFocusRef.current = `day-${weekday}`;
      say(
        outcome.changed
          ? `${name} gespeichert. ${SAVED_SUFFIX}${keptText(confirmed?.length ?? 0)}`
          : `${name}: nichts geändert.`,
      );
      return;
    }
    if (handledCommon(outcome)) return;
    if (outcome.status === 'preorders_affected') {
      const what = windows.length === 0 ? `${name}: Ruhetag` : `${name}: ${windowsText(windows)}`;
      warn(what, outcome.orders, { action: 'day', weekday, windows }, origin);
      return;
    }
    if (outcome.status === 'invalid_windows') {
      const errors: Record<number, string> = {};
      for (const issue of outcome.windows) errors[issue.index] = problemText(issue.problem, cutoff);
      setSheet({ ...origin, errors, form: undefined });
      const first = outcome.windows[0];
      pendingFocusRef.current = first === undefined ? SHEET_TITLE_KEY : `${ids}-wa-${first.index}`;
      return;
    }
    setSheet({ ...origin, form: failureText(outcome) });
    pendingFocusRef.current = SHEET_TITLE_KEY;
  };

  const saveDay = async (current: DaySheet) => {
    if (why !== null) {
      say(why);
      return;
    }
    const errors: Record<number, string> = {};
    current.windows.forEach((w, n) => {
      if (w.open === '' || w.close === '') errors[n] = BOTH_TIMES;
      else if (w.open === w.close) errors[n] = problemText('same_times', cutoff);
    });
    const first = Object.keys(errors)[0];
    if (first !== undefined) {
      setSheet({ ...current, errors, form: undefined });
      pendingFocusRef.current = `${ids}-wa-${first}`;
      return;
    }
    const windows = current.windows
      .map((w) => ({ open: w.open, close: w.close }))
      .sort((a, b) => toMinutes(a.open) - toMinutes(b.open));
    await sendDay(current.weekday, windows, null, { ...current, errors: {}, form: undefined });
  };

  const sendClosure = async (
    body: AddClosureBody,
    confirmed: readonly AffectedPreorder[] | null,
    origin: ClosureSheet,
  ) => {
    const outcome = await run(() =>
      api.addClosure(
        confirmed === null ? body : { ...body, confirmed_order_ids: confirmed.map((o) => o.id) },
      ),
    );
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      setSheet(null);
      pendingFocusRef.current = NEW_CLOSURE_KEY;
      say(`Eingetragen. ${SAVED_SUFFIX}${keptText(confirmed?.length ?? 0)}`);
      return;
    }
    if (handledCommon(outcome)) return;
    const what = `${KIND_LABEL[body.kind]} ${dateRange(body.date_from, body.date_to)}`;
    switch (outcome.status) {
      case 'preorders_affected':
        warn(what, outcome.orders, { action: 'closure', body }, origin);
        return;
      case 'closure_overlap': {
        const other = data?.closures.find((c) => c.id === outcome.closureId);
        const named =
          other === undefined
            ? 'einem anderen Eintrag'
            : `${dateRange(other.date_from, other.date_to)} (${KIND_LABEL[other.kind]})`;
        setSheet({
          ...origin,
          errors: { from: `Überschneidet sich mit ${named}. Erst diesen Eintrag entfernen.` },
        });
        pendingFocusRef.current = `${ids}-from`;
        return;
      }
      case 'invalid_windows': {
        const issue = outcome.windows[0];
        setSheet({
          ...origin,
          errors: {
            open: issue === undefined ? undefined : problemText(issue.problem, cutoff),
          },
        });
        pendingFocusRef.current = `${ids}-open`;
        return;
      }
      case 'in_past':
        setSheet({ ...origin, errors: { from: failureText(outcome) } });
        pendingFocusRef.current = `${ids}-from`;
        return;
      default:
        setSheet({ ...origin, errors: { form: failureText(outcome) } });
        pendingFocusRef.current = SHEET_TITLE_KEY;
    }
  };

  const saveClosure = async (current: ClosureSheet) => {
    if (why !== null) {
      say(why);
      return;
    }
    const to = current.to === '' ? current.from : current.to;
    const special = current.closureKind === 'sonderzeit';
    const errors: ClosureErrors = {
      ...(current.from === '' ? { from: 'Bitte ein Datum wählen.' } : {}),
      ...(current.from !== '' && to < current.from ? { to: 'Bis darf nicht vor Von liegen.' } : {}),
      ...(special && current.open === '' ? { open: 'Bitte eine Uhrzeit wählen.' } : {}),
      ...(special && current.close === '' ? { close: 'Bitte eine Uhrzeit wählen.' } : {}),
    };
    if (Object.keys(errors).length > 0) {
      setSheet({ ...current, errors });
      pendingFocusRef.current =
        errors.from !== undefined
          ? `${ids}-from`
          : errors.to !== undefined
            ? `${ids}-to`
            : errors.open !== undefined
              ? `${ids}-open`
              : `${ids}-close`;
      return;
    }
    const body: AddClosureBody =
      current.closureKind === 'sonderzeit'
        ? {
            kind: 'sonderzeit',
            date_from: current.from,
            date_to: to,
            special_open: current.open,
            special_close: current.close,
          }
        : { kind: current.closureKind, date_from: current.from, date_to: to };
    await sendClosure(body, null, { ...current, errors: {} });
  };

  const sendRemove = async (
    closure: OwnerClosure,
    confirmed: readonly AffectedPreorder[] | null,
  ) => {
    const outcome = await run(() =>
      api.removeClosure(
        closure.id,
        confirmed === null ? {} : { confirmed_order_ids: confirmed.map((o) => o.id) },
      ),
    );
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      setSheet(null);
      pendingFocusRef.current = NEW_CLOSURE_KEY;
      say(`Eintrag entfernt. Es gilt wieder die Wochenregel.${keptText(confirmed?.length ?? 0)}`);
      return;
    }
    if (handledCommon(outcome)) return;
    if (outcome.status === 'preorders_affected') {
      const what = `${KIND_LABEL[closure.kind]} ${dateRange(closure.date_from, closure.date_to)} entfernen`;
      warn(what, outcome.orders, { action: 'remove', closure }, null);
      return;
    }
    if (outcome.status === 'not_found') {
      setSheet(null);
      pendingFocusRef.current = NEW_CLOSURE_KEY;
      say('Diesen Eintrag gibt es nicht mehr. Die Liste ist neu geladen.');
      return;
    }
    setSheet(null);
    say(failureText(outcome));
  };

  const removeClosure = (closure: OwnerClosure) => {
    if (why !== null) {
      say(why);
      return;
    }
    void sendRemove(closure, null);
  };

  const confirmAnyway = async (current: ConfirmSheet) => {
    if (why !== null) {
      say(why);
      return;
    }
    const retry = current.retry;
    if (retry.action === 'day') {
      const origin =
        current.back?.kind === 'day'
          ? current.back
          : { kind: 'day' as const, weekday: retry.weekday, windows: [], before: [], errors: {} };
      await sendDay(retry.weekday, retry.windows, current.orders, origin);
      return;
    }
    if (retry.action === 'closure') {
      const origin: ClosureSheet =
        current.back?.kind === 'closure'
          ? current.back
          : {
              kind: 'closure',
              closureKind: retry.body.kind,
              from: retry.body.date_from,
              to: retry.body.date_to,
              open: '',
              close: '',
              errors: {},
            };
      await sendClosure(retry.body, current.orders, origin);
      return;
    }
    await sendRemove(retry.closure, current.orders);
  };

  const notes: ReactNode[] = [];
  if (isOffline(connection) && load.kind === 'ready') {
    notes.push(
      <div key="offline" className="note note--error" role="status">
        <OfflineIcon />
        <div>
          <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
          <span>
            Angezeigt ist der Stand von {formatClock(load.loadedAt.toISOString(), timezone)}.{' '}
            {connection === 'offline'
              ? 'Ändern geht erst wieder mit Verbindung.'
              : 'Ändern geht erst wieder, wenn der Server antwortet.'}
          </span>
        </div>
      </div>,
    );
  }
  if (data !== null && data.week.every((day) => day.windows.length === 0)) {
    notes.push(
      <div key="empty" className="note note--warning" role="status">
        <AlertIcon />
        <div>
          <b>Keine Öffnungszeiten eingetragen</b>
          <span>Ohne Öffnungszeit nehmen KI und Annahme keine Bestellung an.</span>
        </div>
      </div>,
    );
  }

  const weekId = `${ids}-week`;
  const closuresId = `${ids}-closures`;
  const liveText = toast?.text ?? '';

  return (
    <div className="owner-page" ref={rootRef}>
      <main className="page" inert={sheetOpen}>
        <div className="page__title">
          {onShowOverview === undefined ? null : (
            <a
              className="btn page__back"
              href={pathForOwnerView('overview')}
              onClick={withoutReload(onShowOverview)}
            >
              <BackIcon />
              Übersicht
            </a>
          )}
          <h1 ref={headingRef} tabIndex={-1} data-focus-key={PAGE_TITLE_KEY}>
            Öffnungszeiten und Urlaub
          </h1>
        </div>
        <PageAccessReason />
        {notes.length === 0 ? null : <div className="notes">{notes}</div>}
        {load.kind === 'loading' ? (
          <section className="panel">
            <p className="panel__hint" role="status">
              Einen Moment…
            </p>
          </section>
        ) : null}
        {load.kind === 'failed' ? (
          isOffline(connection) ? (
            <LoadOutageNote subject={LOAD_SUBJECT} connection={connection} />
          ) : (
            <section className="panel">
              <p role="status">Die Öffnungszeiten laden gerade nicht.</p>
              <div>
                <button type="button" className="btn btn--primary" onClick={() => void reload()}>
                  Erneut versuchen
                </button>
              </div>
            </section>
          )
        ) : null}
        {data === null ? null : (
          <div className="page__grid">
            <section className="panel owner-week" aria-labelledby={weekId}>
              <h2 id={weekId}>Woche</h2>
              <WeekList
                data={data}
                labelledBy={weekId}
                today={today}
                onOpen={openDay}
                onBlocked={say}
              />
              <p className="panel__hint">
                Heute früher schließen? Das geht über den Annahmestopp, nicht über die Woche.
              </p>
            </section>
            <section className="panel owner-closures" aria-labelledby={closuresId}>
              <div className="panel__head">
                <h2 id={closuresId}>Urlaub und einzelne Tage</h2>
                <ActButton
                  label="Eintragen"
                  icon={<PlusIcon />}
                  why={blockedReason}
                  focusKey={NEW_CLOSURE_KEY}
                  popup
                  counts={everyTap}
                  onBlocked={say}
                  onPress={openClosure}
                />
              </div>
              {data.closures.length === 0 ? (
                <p className="panel__hint">Nichts eingetragen.</p>
              ) : (
                <ul className="setrows">
                  {data.closures.map((closure) => (
                    <li className="setrow setrow--icon" key={closure.id}>
                      <span className="setrow__ic">
                        {closure.kind === 'sonderzeit' ? <ClockIcon /> : <CalendarIcon />}
                      </span>
                      <div className="setrow__main">
                        <b>{dateRange(closure.date_from, closure.date_to)}</b>
                        <span>{closureLine(closure)}</span>
                      </div>
                      <div className="setrow__acts">
                        <ActButton
                          label="Entfernen"
                          why={why}
                          srLabel={`${KIND_LABEL[closure.kind]} ${dateRange(closure.date_from, closure.date_to)}`}
                          focusKey={`remove-${closure.id}`}
                          counts={everyTap}
                          onBlocked={say}
                          onPress={() => removeClosure(closure)}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </main>
      {sheet === null || data === null ? null : (
        <>
          <div
            className="scrim"
            aria-hidden="true"
            onPointerDown={guard.onPointerDown}
            onClick={(event) => {
              if (guard.counts(event)) unsaved.close();
            }}
          />
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
          <div
            className="sheet sheet--line owner-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${ids}-sheet-title`}
            aria-describedby={sheet.kind === 'confirm' ? `${ids}-hit-text` : undefined}
            inert={unsaved.asking}
            onKeyDown={keepFocusInside}
            onPointerDown={guard.onPointerDown}
          >
            <SheetReasonScope>
              <SheetHeadRow>
                <h2 id={`${ids}-sheet-title`} tabIndex={-1} data-focus-key={SHEET_TITLE_KEY}>
                  {sheet.kind === 'day'
                    ? (DAY_NAME[sheet.weekday] ?? '')
                    : sheet.kind === 'closure'
                      ? 'Urlaub oder einzelner Tag'
                      : 'Vorbestellungen liegen in dieser Zeit'}
                </h2>
                <button
                  type="button"
                  className="btn sheet__close"
                  data-focus-key={SHEET_CLOSE_KEY}
                  onClick={(event) => {
                    if (guard.counts(event)) unsaved.close();
                  }}
                >
                  Zurück
                </button>
              </SheetHeadRow>
              {sheet.kind === 'day' ? (
                <DayForm
                  ids={ids}
                  sheet={sheet}
                  why={why}
                  busy={busy}
                  counts={guard.counts}
                  onBlocked={say}
                  onChange={setSheet}
                  onAdd={() => {
                    const index = sheet.windows.length;
                    setSheet({
                      ...sheet,
                      windows: [...sheet.windows, { key: nextKey(), open: '', close: '' }],
                    });
                    pendingFocusRef.current = `${ids}-wa-${index}`;
                  }}
                  onRemove={(index) => {
                    setSheet({
                      ...sheet,
                      windows: sheet.windows.filter((_, n) => n !== index),
                      errors: {},
                    });
                    pendingFocusRef.current = 'window-add';
                  }}
                  onSave={() => void saveDay(sheet)}
                />
              ) : null}
              {sheet.kind === 'closure' ? (
                <ClosureForm
                  ids={ids}
                  sheet={sheet}
                  why={why}
                  busy={busy}
                  counts={guard.counts}
                  onBlocked={say}
                  onChange={setSheet}
                  onSave={() => void saveClosure(sheet)}
                />
              ) : null}
              {sheet.kind === 'confirm' ? (
                <ConfirmForm
                  ids={ids}
                  sheet={sheet}
                  timezone={timezone}
                  why={why}
                  busy={busy}
                  counts={guard.counts}
                  onBlocked={say}
                  onConfirm={() => void confirmAnyway(sheet)}
                />
              ) : null}
              <p className="visually-hidden" role="status">
                {toast === null ? null : <span key={toast.id}>{toast.text}</span>}
              </p>
            </SheetReasonScope>
          </div>
          {unsaved.question}
        </>
      )}
      {/* Außerhalb des Dialogs spricht sie nur, solange keiner offen ist: `aria-modal` schirmt sie sonst ab. */}
      <p className="visually-hidden" role="status">
        {sheet === null ? liveText : ''}
      </p>
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />
        </div>
      )}
    </div>
  );
}

function DayForm({
  ids,
  sheet,
  why,
  busy,
  counts,
  onBlocked,
  onChange,
  onAdd,
  onRemove,
  onSave,
}: {
  readonly ids: string;
  readonly sheet: DaySheet;
  readonly why: string | null;
  // Läuft gerade eine Änderung, sagt der Hauptknopf es auch Vorlesern.
  readonly busy: boolean;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onChange: (next: DaySheet) => void;
  readonly onAdd: () => void;
  readonly onRemove: (index: number) => void;
  readonly onSave: () => void;
}) {
  const name = DAY_NAME[sheet.weekday] ?? '';
  const edit = (index: number, change: Partial<Pick<DraftWindow, 'open' | 'close'>>) => {
    const errors: Record<number, string> = { ...sheet.errors };
    delete errors[index];
    onChange({
      ...sheet,
      windows: sheet.windows.map((w, n) => (n === index ? { ...w, ...change } : w)),
      errors,
    });
  };
  return (
    <>
      <p className="panel__hint">{SAVED_SUFFIX}</p>
      <div className="sheet__body">
        {sheet.windows.length === 0 ? (
          <p className="panel__hint">Ruhetag: An diesem Tag ist geschlossen.</p>
        ) : (
          sheet.windows.map((w, n) => {
            const label = `Zeitfenster ${n + 1}`;
            const error = sheet.errors[n];
            return (
              <div className="sheet__group" key={w.key}>
                <div className="sheet__row sheet__row--end">
                  <InputField
                    id={`${ids}-wa-${n}`}
                    label="Von"
                    hidden={label}
                    type="time"
                    value={w.open}
                    error={error}
                    onChange={(open) => edit(n, { open })}
                    onEnter={onSave}
                  />
                  <InputField
                    id={`${ids}-wb-${n}`}
                    label="Bis"
                    hidden={label}
                    type="time"
                    value={w.close}
                    sharedError={error === undefined ? undefined : `${ids}-wa-${n}-err`}
                    onChange={(close) => edit(n, { close })}
                    onEnter={onSave}
                  />
                  <button
                    type="button"
                    className="btn"
                    data-focus-key={`window-remove-${n}`}
                    onClick={(event) => {
                      if (counts(event)) onRemove(n);
                    }}
                  >
                    <CloseIcon />
                    <span className="visually-hidden">{`${label} entfernen`}</span>
                  </button>
                </div>
                {crossesMidnight(w.open, w.close) ? (
                  <p className="panel__hint">{`Geht über Mitternacht und gehört ganz zum ${name}.`}</p>
                ) : null}
              </div>
            );
          })
        )}
        <div>
          <ActButton
            label="Zeitfenster hinzufügen"
            icon={<PlusIcon />}
            why={null}
            focusKey="window-add"
            counts={counts}
            onBlocked={onBlocked}
            onPress={onAdd}
          />
        </div>
        {sheet.windows.length === 0 ? null : (
          <p className="panel__hint">Ohne Zeitfenster ist der Tag Ruhetag.</p>
        )}
        {sheet.form === undefined ? null : (
          <p className="blocked" role="alert">
            {sheet.form}
          </p>
        )}
      </div>
      <div className="sheet__actions">
        <BlockedLine why={why} />
        <ActButton
          label="Speichern"
          kind="primary"
          big
          why={why}
          focusKey="day-save"
          busy={busy}
          counts={counts}
          onBlocked={onBlocked}
          onPress={onSave}
        />
      </div>
    </>
  );
}

function ClosureForm({
  ids,
  sheet,
  why,
  busy,
  counts,
  onBlocked,
  onChange,
  onSave,
}: {
  readonly ids: string;
  readonly sheet: ClosureSheet;
  readonly why: string | null;
  // Läuft gerade eine Änderung, sagt der Hauptknopf es auch Vorlesern.
  readonly busy: boolean;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onChange: (next: ClosureSheet) => void;
  readonly onSave: () => void;
}) {
  const kindId = `${ids}-ckind`;
  const edit = (change: Partial<ClosureSheet>, field: keyof ClosureErrors) =>
    onChange({
      ...sheet,
      ...change,
      errors: { ...sheet.errors, [field]: undefined, form: undefined },
    });
  return (
    <>
      <div className="sheet__body">
        <div className="sheet__group">
          <h3 id={kindId}>Was ist?</h3>
          <div className="chips" role="group" aria-labelledby={kindId}>
            {KIND_ORDER.map((kind) => {
              const on = sheet.closureKind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  className="btn"
                  aria-pressed={on}
                  data-focus-key={`ckind-${kind}`}
                  onClick={(event) => {
                    if (counts(event)) onChange({ ...sheet, closureKind: kind, errors: {} });
                  }}
                >
                  {on ? <TickIcon /> : null}
                  {KIND_LABEL[kind]}
                </button>
              );
            })}
          </div>
        </div>
        <div className="sheet__row">
          <InputField
            id={`${ids}-from`}
            label="Von"
            type="date"
            value={sheet.from}
            error={sheet.errors.from}
            onChange={(from) => edit({ from }, 'from')}
            onEnter={onSave}
          />
          <InputField
            id={`${ids}-to`}
            label="Bis"
            type="date"
            value={sheet.to}
            error={sheet.errors.to}
            hint="Leer: nur dieser eine Tag"
            onChange={(to) => edit({ to }, 'to')}
            onEnter={onSave}
          />
        </div>
        {sheet.closureKind === 'sonderzeit' ? (
          <div className="sheet__row">
            <InputField
              id={`${ids}-open`}
              label="Geöffnet von"
              type="time"
              value={sheet.open}
              error={sheet.errors.open}
              onChange={(open) => edit({ open }, 'open')}
              onEnter={onSave}
            />
            <InputField
              id={`${ids}-close`}
              label="bis"
              type="time"
              value={sheet.close}
              error={sheet.errors.close}
              onChange={(close) => edit({ close }, 'close')}
              onEnter={onSave}
            />
          </div>
        ) : (
          <p className="panel__hint">An diesen Tagen ist ganz geschlossen.</p>
        )}
        {sheet.errors.form === undefined ? null : (
          <p className="blocked" role="alert">
            {sheet.errors.form}
          </p>
        )}
      </div>
      <div className="sheet__actions">
        <BlockedLine why={why} />
        <ActButton
          label="Eintragen"
          kind="primary"
          big
          why={why}
          focusKey="closure-save"
          busy={busy}
          counts={counts}
          onBlocked={onBlocked}
          onPress={onSave}
        />
      </div>
    </>
  );
}

function ConfirmForm({
  ids,
  sheet,
  timezone,
  why,
  busy,
  counts,
  onBlocked,
  onConfirm,
}: {
  readonly ids: string;
  readonly sheet: ConfirmSheet;
  readonly timezone: string;
  readonly why: string | null;
  // Läuft gerade eine Änderung, sagt der Hauptknopf es auch Vorlesern.
  readonly busy: boolean;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onConfirm: () => void;
}) {
  const label =
    sheet.retry.action === 'day'
      ? 'Trotzdem speichern'
      : sheet.retry.action === 'closure'
        ? 'Trotzdem eintragen'
        : 'Trotzdem entfernen';
  return (
    <>
      <p className="panel__hint">{sheet.what}</p>
      <div className="sheet__body">
        <div className="note note--warning" id={`${ids}-hit-text`}>
          <AlertIcon />
          <div>
            <b>flovu storniert nichts und informiert niemanden</b>
            <span>
              {sheet.orders.length === 1
                ? 'Diese Vorbestellung bleibt bestehen. Kunden anrufen musst du selbst.'
                : `Diese ${sheet.orders.length} Vorbestellungen bleiben bestehen. Kunden anrufen musst du selbst.`}
            </span>
          </div>
        </div>
        <ul className="setrows">
          {sheet.orders.map((order) => (
            <li className="setrow" key={order.id}>
              <div className="setrow__main">
                <b>{`${order.order_number} · ${dateShort(localDate(new Date(order.requested_time), timezone))} · ${formatClock(order.requested_time, timezone)}`}</b>
                <span>{order.contact_name ?? 'Ohne Namen'}</span>
                <span>{`${ORDER_TYPE_LABEL[order.order_type]} · ${formatCents(order.total_cents)}`}</span>
              </div>
            </li>
          ))}
        </ul>
        {sheet.form === undefined ? null : (
          <p className="blocked" role="alert">
            {sheet.form}
          </p>
        )}
      </div>
      <div className="sheet__actions">
        <BlockedLine why={why} />
        <ActButton
          label={label}
          kind="attention"
          big
          why={why}
          focusKey="confirm-anyway"
          busy={busy}
          counts={counts}
          onBlocked={onBlocked}
          onPress={onConfirm}
        />
      </div>
    </>
  );
}
