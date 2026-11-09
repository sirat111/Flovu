import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  MAX_DISTRICT_LENGTH,
  MAX_POSTAL_CODE_LENGTH,
  MAX_ZONE_NAME_LENGTH,
  normalizeDistrict,
  normalizePostalCode,
  type DeliveryZonesResponse,
  type OwnerDeliveryZone,
  type OwnerDeliveryZoneIssue,
  type UpdateDeliveryZoneBody,
} from '@fluvo/schemas';
import type { OwnerZonesApi, ZoneRejection } from '../api/owner-zones';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import { keepFocusInside } from '../focus-trap';
import {
  AlertIcon,
  BackIcon,
  CloseIcon,
  NoteIcon,
  OfflineIcon,
  PinIcon,
  PlusIcon,
  TickIcon,
} from '../icons';
import { withoutReload } from '../link-click';
import { minutesLabel } from '../new-order/delivery-format';
import { euroInputText, parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { formatCents, formatClock } from '../orders/format';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { pathForOwnerView } from '../view-url';
import './owner.css';
import './owner-zones.css';

// Lieferzonen des Inhabers (Prototyp inhaber-lieferzonen, FA-17): je Zone eine Karte mit den drei Werten groß und
// ihren Orten, dazu die Abholzeit. Alles, was dasteht, kommt vom Server; Beträge werden hier nur vom Text in Cent
// gewandelt, ob sie gelten, sagt der Server (Regel 5). Eine Zone braucht Gebühr und Mindestwert (Q47); ein Ort
// gehört höchstens einer Zone — die Seite sagt es vor dem Senden, der Server entscheidet. Orte einer bestehenden Zone
// gelten sofort beim Hinzufügen oder Entfernen; Name und Werte mit „Speichern“. Nach jeder Änderung lädt die Seite
// neu, auch nach einem unklaren Ausgang. Pflege-Hinweise (ADR 0041) stehen oben mit ihrer Folge.

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';
const BUSY_WHY = 'Wird gerade gespeichert.';
const SAVED_SUFFIX = 'Gilt ab dem nächsten Anruf und der nächsten Bestellung.';
const NAME_ERROR = 'Bitte einen Namen eingeben.';
const FEE_ERROR = 'Bitte die Liefergebühr eingeben, zum Beispiel 2,50.';
const MIN_ERROR = 'Bitte den Mindestbestellwert eingeben, zum Beispiel 15,00.';
const PLZ_ERROR = 'Bitte eine PLZ eingeben.';
const NO_PLACE_ERROR = 'Bitte mindestens einen Ort hinzufügen.';
const NO_DELIVERY = 'Die KI und die Annahme können dorthin nicht liefern.';
const PAGE_TITLE_KEY = 'page-title';
const NEW_ZONE_KEY = 'new-zone';
const SHEET_CLOSE_KEY = 'sheet-close';
const SHEET_TITLE_KEY = 'sheet-title';

export interface OwnerZonesProps {
  readonly api: OwnerZonesApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „Stand von“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  readonly onSessionExpired: () => void;
  // Blatt offen: Kopf und Leiste des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange: (open: boolean) => void;
  readonly onShowOverview?: () => void;
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly data: DeliveryZonesResponse; readonly loadedAt: Date };

interface Place {
  readonly postal_code: string;
  readonly district: string | null;
}

interface SheetErrors {
  readonly name?: string | undefined;
  readonly fee?: string | undefined;
  readonly min?: string | undefined;
  readonly area?: string | undefined;
  readonly form?: string | undefined;
}

interface ZoneSheet {
  // `null`: neue Zone.
  readonly zoneId: string | null;
  readonly title: string;
  readonly name: string;
  readonly minutes: number | null;
  readonly fee: string;
  readonly min: string;
  // Nur für eine neue Zone; die Orte einer bestehenden kommen vom Server.
  readonly areas: readonly Place[];
  readonly plz: string;
  readonly district: string;
  readonly errors: SheetErrors;
  readonly ask: boolean;
}

interface Said {
  readonly id: number;
  readonly text: string;
}

function placeLabel(place: Place): string {
  return place.district === null || place.district === ''
    ? place.postal_code
    : `${place.postal_code} ${place.district}`;
}

// Dieselbe Vergleichsform wie der Server (`resolveDeliveryZone`); entscheiden tut er.
function placeKey(place: Place): string {
  return `${normalizePostalCode(place.postal_code)}|${normalizeDistrict(place.district) ?? ''}`;
}

function zoneName(zone: OwnerDeliveryZone): string {
  return zone.name === '' ? 'Zone ohne Namen' : zone.name;
}

function failureText(outcome: ZoneRejection): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Das darf nur der Inhaber.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal speichern.`;
    case 'invalid':
      return 'So lässt sich das nicht speichern. Name, Beträge und Orte prüfen.';
    case 'off_raster':
      return 'Diese Zeit passt nicht mehr zum Zeitraster. Bitte neu wählen.';
    case 'values_missing':
      return 'Liefergebühr und Mindestbestellwert sind Pflicht.';
    default:
      return 'Keine sichere Antwort vom Server. Der Stand wird neu geladen. Noch einmal speichern schadet nicht.';
  }
}

function amountText(cents: number | null): string {
  return cents === null ? '' : euroInputText(cents);
}

function missingText(zone: OwnerDeliveryZone): string | null {
  const fee = zone.delivery_fee_cents === null;
  const min = zone.min_order_cents === null;
  if (fee && min) return 'Liefergebühr und Mindestbestellwert fehlen';
  if (fee) return 'Liefergebühr fehlt';
  if (min) return 'Mindestbestellwert fehlt';
  return null;
}

function focusKey(root: HTMLElement | null, key: string): void {
  root?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
}

// Knopf, der gesperrt antippbar bleibt und seinen Grund nennt (nie stumm deaktiviert).
function ActButton({
  label,
  why,
  kind,
  big,
  icon,
  srLabel,
  focus,
  popup,
  pressed,
  counts,
  onBlocked,
  onPress,
}: {
  readonly label: ReactNode;
  readonly why: string | null;
  readonly kind?: 'primary';
  readonly big?: boolean;
  readonly icon?: ReactNode;
  readonly srLabel?: string;
  readonly focus: string;
  readonly popup?: boolean;
  readonly pressed?: boolean;
  readonly counts?: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onPress: () => void;
}) {
  const classes = ['btn', kind === undefined ? '' : `btn--${kind}`, big === true ? 'btn--big' : '']
    .filter((c) => c !== '')
    .join(' ');
  return (
    <button
      type="button"
      className={classes}
      data-focus-key={focus}
      aria-disabled={why === null ? undefined : true}
      aria-haspopup={popup === true ? 'dialog' : undefined}
      aria-pressed={pressed}
      onClick={(event) => {
        if (counts !== undefined && !counts(event)) return;
        if (why !== null) {
          onBlocked(why);
          return;
        }
        onPress();
      }}
    >
      {icon}
      {label}
      {srLabel === undefined ? null : <span className="visually-hidden">: {srLabel}</span>}
      {why === null ? null : <span className="visually-hidden">. Gesperrt. {why}</span>}
    </button>
  );
}

function Field({
  id,
  label,
  optional,
  value,
  error,
  hint,
  describedBy,
  inputMode,
  maxLength,
  onChange,
  onEnter,
}: {
  readonly id: string;
  readonly label: string;
  readonly optional?: boolean;
  readonly value: string;
  readonly error?: string | undefined;
  readonly hint?: string;
  readonly describedBy?: string | undefined;
  readonly inputMode?: 'decimal' | 'numeric';
  readonly maxLength?: number;
  readonly onChange: (value: string) => void;
  readonly onEnter: () => void;
}) {
  const described = [
    hint === undefined ? null : `${id}-hint`,
    error === undefined ? null : `${id}-err`,
    describedBy ?? null,
  ]
    .filter((d) => d !== null)
    .join(' ');
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
        {optional === true ? (
          <>
            {' '}
            <span className="field__opt">· freiwillig</span>
          </>
        ) : null}
      </label>
      <input
        className="field__input"
        id={id}
        data-focus-key={id}
        type="text"
        autoComplete="off"
        enterKeyHint="done"
        inputMode={inputMode}
        maxLength={maxLength}
        value={value}
        aria-invalid={error === undefined ? undefined : true}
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

export function OwnerZones({
  api,
  connection,
  timezone,
  now = () => new Date(),
  onSessionExpired,
  onSheetChange,
  onShowOverview,
}: OwnerZonesProps) {
  const ids = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [sheet, setSheet] = useState<ZoneSheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Said | null>(null);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);
  const pendingFocusRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });
  const guard = useSheetTapGuard();
  const { backCount } = useOutageChanges(connection);

  const blockedReason =
    connection === 'offline' ? OFFLINE_WHY : connection === 'degraded' ? DEGRADED_WHY : null;
  const why = blockedReason ?? (busy ? BUSY_WHY : null);
  useWorkHold(busy || sheet !== null);

  const say = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  const reload = useCallback(async () => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const result = await api.getZones();
    if (seq !== loadSeqRef.current) return;
    if (result.status === 'ok') {
      setLoad({ kind: 'ready', data: result.zones, loadedAt: nowRef.current() });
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

  useEffect(() => {
    const key = pendingFocusRef.current;
    if (key === null) return;
    pendingFocusRef.current = null;
    focusKey(rootRef.current, key);
  });

  const closeSheet = useCallback(() => {
    setSheet((current) => {
      if (current !== null) {
        pendingFocusRef.current = current.zoneId === null ? NEW_ZONE_KEY : `edit-${current.zoneId}`;
      }
      return null;
    });
  }, []);

  const sheetRefState = useRef(sheet);
  useEffect(() => {
    sheetRefState.current = sheet;
  });
  useEffect(() => {
    // Escape verlässt zuerst die Rückfrage, dann das Blatt.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const current = sheetRefState.current;
      if (current === null) return;
      if (current.ask) {
        setSheet({ ...current, ask: false });
        pendingFocusRef.current = 'remove-zone';
        return;
      }
      closeSheet();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeSheet]);

  const data = load.kind === 'ready' ? load.data : null;
  const zones = data?.zones ?? [];
  const sheetZone =
    sheet === null || sheet.zoneId === null
      ? null
      : (zones.find((zone) => zone.id === sheet.zoneId) ?? null);

  const openSheet = (zone: OwnerDeliveryZone | null) => {
    pendingFocusRef.current = SHEET_CLOSE_KEY;
    setSheet({
      zoneId: zone?.id ?? null,
      title: zone === null ? 'Neue Zone' : zoneName(zone),
      name: zone?.name ?? `Zone ${zones.length + 1}`,
      minutes: zone?.delivery_time_minutes ?? null,
      fee: amountText(zone?.delivery_fee_cents ?? null),
      min: amountText(zone?.min_order_cents ?? null),
      areas: [],
      plz: '',
      district: '',
      errors: {},
      ask: false,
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

  // Gemeinsame Antwort auf eine Ablehnung: Sitzung weg, Zone weg oder Meldung am Blatt.
  const rejected = (outcome: ZoneRejection, sent: ZoneSheet, field: 'form' | 'area') => {
    if (outcome.status === 'session_expired') {
      onSessionExpiredRef.current();
      return;
    }
    if (outcome.status === 'not_found') {
      setSheet(null);
      pendingFocusRef.current = PAGE_TITLE_KEY;
      say('Diese Zone gibt es nicht mehr. Die Liste ist neu geladen.');
      return;
    }
    setSheet({ ...sent, errors: { ...sent.errors, [field]: failureText(outcome) } });
    pendingFocusRef.current = field === 'area' ? `${ids}-plz` : `${ids}-name`;
  };

  // `holder` ist die Zone, die den Ort hat; `'this'` steht fuer die Zone im Blatt, auch eine neue.
  const takenText = (place: Place, holder: string | 'this', ownZone: string | null): string => {
    const holderZone = zones.find((zone) => zone.id === holder);
    const where =
      holder === 'this' || holder === ownZone
        ? 'dieser Zone'
        : holderZone === undefined
          ? 'einer anderen Zone'
          : zoneName(holderZone);
    return `${placeLabel(place)} gehört schon zu ${where}. Ein Ort darf nur zu einer Zone gehören.`;
  };

  const addPlace = async () => {
    if (sheet === null) return;
    const place: Place = {
      postal_code: sheet.plz.trim(),
      district: sheet.district.trim() === '' ? null : sheet.district.trim(),
    };
    const clean: ZoneSheet = { ...sheet, errors: { ...sheet.errors, area: undefined } };
    if (place.postal_code === '') {
      setSheet({ ...clean, errors: { ...clean.errors, area: PLZ_ERROR } });
      pendingFocusRef.current = `${ids}-plz`;
      return;
    }
    const key = placeKey(place);
    const holder = zones.find((zone) => zone.areas.some((a) => placeKey(a) === key));
    const inSheet = sheet.areas.some((a) => placeKey(a) === key);
    if (holder !== undefined || inSheet) {
      setSheet({
        ...clean,
        errors: {
          ...clean.errors,
          area: takenText(place, holder?.id ?? 'this', sheet.zoneId),
        },
      });
      pendingFocusRef.current = `${ids}-plz`;
      return;
    }
    if (sheet.zoneId === null) {
      setSheet({ ...clean, areas: [...sheet.areas, place], plz: '', district: '' });
      pendingFocusRef.current = `${ids}-plz`;
      say(`${placeLabel(place)} hinzugefügt. Gilt mit „Anlegen“.`);
      return;
    }
    if (why !== null) {
      say(why);
      return;
    }
    const zoneId = sheet.zoneId;
    const outcome = await run(() => api.addArea(zoneId, place));
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      setSheet((current) =>
        current === null ? null : { ...current, plz: '', district: '', errors: {} },
      );
      pendingFocusRef.current = `${ids}-plz`;
      say(`${placeLabel(place)} hinzugefügt. ${SAVED_SUFFIX}`);
      return;
    }
    if (outcome.status === 'area_taken') {
      setSheet({
        ...clean,
        errors: { ...clean.errors, area: takenText(place, outcome.zoneId, zoneId) },
      });
      pendingFocusRef.current = `${ids}-plz`;
      return;
    }
    rejected(outcome, clean, 'area');
  };

  const removePlace = async (place: Place & { readonly id?: string }, index: number) => {
    if (sheet === null) return;
    if (sheet.zoneId === null || place.id === undefined) {
      setSheet({ ...sheet, areas: sheet.areas.filter((_, n) => n !== index) });
      pendingFocusRef.current = `${ids}-plz`;
      say(`${placeLabel(place)} entfernt.`);
      return;
    }
    if (why !== null) {
      say(why);
      return;
    }
    const areaId = place.id;
    const outcome = await run(() => api.removeArea(areaId));
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      pendingFocusRef.current = `${ids}-plz`;
      say(`${placeLabel(place)} entfernt. ${SAVED_SUFFIX}`);
      return;
    }
    rejected(outcome, sheet, 'area');
  };

  const save = async () => {
    if (sheet === null) return;
    if (why !== null) {
      say(why);
      return;
    }
    const name = sheet.name.trim();
    const fee = parseEuroInput(sheet.fee);
    const min = parseEuroInput(sheet.min);
    const errors: SheetErrors = {
      ...(name === '' ? { name: NAME_ERROR } : {}),
      ...(fee === null ? { fee: FEE_ERROR } : {}),
      ...(min === null ? { min: MIN_ERROR } : {}),
      ...(sheet.zoneId === null && sheet.areas.length === 0 ? { area: NO_PLACE_ERROR } : {}),
    };
    if (fee === null || min === null || name === '' || errors.area !== undefined) {
      setSheet({ ...sheet, errors });
      pendingFocusRef.current =
        errors.name !== undefined
          ? `${ids}-name`
          : errors.fee !== undefined
            ? `${ids}-fee`
            : errors.min !== undefined
              ? `${ids}-min`
              : `${ids}-plz`;
      return;
    }
    const sent: ZoneSheet = { ...sheet, errors: {} };
    if (sheet.zoneId === null) {
      const outcome = await run(() =>
        api.createZone({
          name,
          delivery_time_minutes: sheet.minutes,
          delivery_fee_cents: fee,
          min_order_cents: min,
          areas: sheet.areas.map((a) => ({ postal_code: a.postal_code, district: a.district })),
        }),
      );
      if (outcome === null) return;
      if (outcome.status === 'ok') {
        setSheet(null);
        pendingFocusRef.current = `edit-${outcome.zoneId}`;
        say(`${name} angelegt. ${SAVED_SUFFIX}`);
        return;
      }
      if (outcome.status === 'area_taken') {
        const place = outcome.areaIndex === null ? undefined : sheet.areas[outcome.areaIndex];
        setSheet({
          ...sent,
          errors: {
            area:
              place === undefined
                ? 'Ein Ort gehört schon zu einer anderen Zone. Ein Ort darf nur zu einer Zone gehören.'
                : takenText(place, outcome.zoneId, null),
          },
        });
        pendingFocusRef.current = `${ids}-plz`;
        return;
      }
      rejected(outcome, sent, 'form');
      return;
    }
    const zone = sheetZone;
    if (zone === null) return;
    const body: UpdateDeliveryZoneBody = {
      ...(name === zone.name ? {} : { name }),
      ...(sheet.minutes === zone.delivery_time_minutes
        ? {}
        : { delivery_time_minutes: sheet.minutes }),
      ...(fee === zone.delivery_fee_cents ? {} : { delivery_fee_cents: fee }),
      ...(min === zone.min_order_cents ? {} : { min_order_cents: min }),
    };
    if (Object.keys(body).length === 0) {
      closeSheet();
      return;
    }
    const zoneId = zone.id;
    const outcome = await run(() => api.updateZone(zoneId, body));
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      setSheet(null);
      pendingFocusRef.current = `edit-${zoneId}`;
      say(`${name} gespeichert. ${SAVED_SUFFIX}`);
      return;
    }
    rejected(outcome, sent, 'form');
  };

  const removeZone = async () => {
    if (sheet === null || sheet.zoneId === null) return;
    if (why !== null) {
      say(why);
      return;
    }
    const zoneId = sheet.zoneId;
    const name = sheet.title;
    const outcome = await run(() => api.archiveZone(zoneId));
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      setSheet(null);
      pendingFocusRef.current = NEW_ZONE_KEY;
      say(`${name} entfernt. Angenommene Bestellungen behalten ihre Werte.`);
      return;
    }
    rejected(outcome, { ...sheet, ask: false }, 'form');
  };

  const setPickup = async (minutes: number) => {
    if (data === null || data.pickup_time_minutes === minutes) return;
    const outcome = await run(() => api.setPickupTime(minutes));
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      say(`Abholung: ca. ${minutesLabel(minutes)}. ${SAVED_SUFFIX}`);
      return;
    }
    if (outcome.status === 'session_expired') {
      onSessionExpiredRef.current();
      return;
    }
    say(failureText(outcome));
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
  for (const zone of zones) {
    const missing = missingText(zone);
    if (missing === null) continue;
    notes.push(
      <div key={`missing-${zone.id}`} className="note note--warning" role="status">
        <AlertIcon />
        <div>
          <b>{`${zoneName(zone)}: ${missing}`}</b>
          <span>{NO_DELIVERY}</span>
        </div>
      </div>,
    );
  }
  for (const [index, issue] of (data?.incomplete ?? []).entries()) {
    const note = issueNote(issue, zones);
    if (note === null) continue;
    notes.push(
      <div key={`issue-${index}`} className="note note--warning" role="status">
        <AlertIcon />
        <div>
          <b>{note.title}</b>
          <span>{note.detail}</span>
        </div>
      </div>,
    );
  }

  const zonesId = `${ids}-zones`;
  const pickupId = `${ids}-pickup`;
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
            Lieferzonen
          </h1>
        </div>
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
            <div className="note note--error" role="status">
              <NoteIcon />
              <div>
                <span>
                  Die Lieferzonen laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung
                  da ist.
                </span>
              </div>
            </div>
          ) : (
            <section className="panel">
              <p role="status">Die Lieferzonen laden gerade nicht.</p>
              <div>
                <button type="button" className="btn btn--primary" onClick={() => void reload()}>
                  Erneut versuchen
                </button>
              </div>
            </section>
          )
        ) : null}
        {data === null ? null : (
          <div className="page__grid page__grid--zones">
            <section className="panel owner-zones" aria-labelledby={zonesId}>
              <div className="panel__head">
                <h2 id={zonesId}>Lieferzonen</h2>
                <ActButton
                  label="Neue Zone"
                  icon={<PlusIcon />}
                  why={blockedReason}
                  focus={NEW_ZONE_KEY}
                  popup
                  onBlocked={say}
                  onPress={() => openSheet(null)}
                />
              </div>
              {zones.length === 0 ? (
                <p className="panel__hint">
                  Noch keine Zone. Ohne Zone keine Lieferung, Abholung läuft.
                </p>
              ) : (
                <ul className="zcards">
                  {zones.map((zone) => (
                    <ZoneCard key={zone.id} zone={zone} onEdit={() => openSheet(zone)} />
                  ))}
                </ul>
              )}
            </section>
            <section className="panel owner-pickup" aria-labelledby={pickupId}>
              <div className="panel__head">
                <h2 id={pickupId}>Abholung</h2>
              </div>
              <p className="sumline">
                <span>KI und Annahme sagen</span>
                <b>in ca. {minutesLabel(data.pickup_time_minutes)}</b>
              </p>
              <div className="chips" role="group" aria-label="Abhol-Zeit">
                {data.pickup_raster_minutes.map((minutes) => (
                  <ActButton
                    key={minutes}
                    label={minutesLabel(minutes)}
                    icon={data.pickup_time_minutes === minutes ? <TickIcon /> : null}
                    pressed={data.pickup_time_minutes === minutes}
                    why={why}
                    focus={`pickup-${minutes}`}
                    onBlocked={say}
                    onPress={() => void setPickup(minutes)}
                  />
                ))}
              </div>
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
              if (guard.counts(event)) closeSheet();
            }}
          />
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
          <div
            ref={sheetRef}
            className="sheet sheet--line owner-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${ids}-sheet-title`}
            onKeyDown={keepFocusInside}
            onPointerDown={guard.onPointerDown}
          >
            <div className="sheet__head">
              <h2 id={`${ids}-sheet-title`} tabIndex={-1} data-focus-key={SHEET_TITLE_KEY}>
                {sheet.ask ? `${sheet.title} entfernen?` : sheet.title}
              </h2>
              <button
                type="button"
                className="btn sheet__close"
                data-focus-key={SHEET_CLOSE_KEY}
                onClick={(event) => {
                  if (guard.counts(event)) closeSheet();
                }}
              >
                Zurück
              </button>
            </div>
            {sheet.ask ? (
              <>
                <div className="sheet__body">
                  <ul className="consequences">
                    <li>Adressen dieser Orte liegen dann in keiner Zone mehr.</li>
                    <li>Die KI übergibt solche Anrufe an die Annahme.</li>
                    <li>Angenommene Bestellungen behalten ihre Werte.</li>
                  </ul>
                  {sheet.errors.form === undefined ? null : (
                    <p className="blocked" role="alert">
                      {sheet.errors.form}
                    </p>
                  )}
                </div>
                <div className="sheet__actions">
                  <ActButton
                    label="Zone entfernen"
                    kind="primary"
                    big
                    why={why}
                    focus="remove-zone-yes"
                    counts={guard.counts}
                    onBlocked={say}
                    onPress={() => void removeZone()}
                  />
                  <ActButton
                    label="Abbrechen"
                    why={null}
                    focus="remove-zone-no"
                    counts={guard.counts}
                    onBlocked={say}
                    onPress={() => {
                      setSheet({ ...sheet, ask: false, errors: {} });
                      pendingFocusRef.current = 'remove-zone';
                    }}
                  />
                </div>
              </>
            ) : (
              <ZoneForm
                ids={ids}
                sheet={sheet}
                zone={sheetZone}
                raster={data.delivery_raster_minutes}
                why={why}
                counts={guard.counts}
                onBlocked={say}
                onChange={setSheet}
                onAddPlace={() => void addPlace()}
                onRemovePlace={(place, index) => void removePlace(place, index)}
                onAskRemove={() => {
                  setSheet({ ...sheet, ask: true, errors: {} });
                  // Die Frage selbst bekommt den Fokus, damit sie mit ihren Folgen vorgelesen wird.
                  pendingFocusRef.current = SHEET_TITLE_KEY;
                }}
                onSave={() => void save()}
              />
            )}
            <p className="visually-hidden" role="status">
              {toast === null ? null : <span key={toast.id}>{toast.text}</span>}
            </p>
          </div>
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

function issueNote(
  issue: OwnerDeliveryZoneIssue,
  zones: readonly OwnerDeliveryZone[],
): { readonly title: string; readonly detail: string } | null {
  if (issue.problem === 'invalid_zone') {
    return {
      title: 'Eine Zone lässt sich nicht anzeigen',
      detail: 'Ihre gespeicherten Werte passen nicht. Bitte beim Betreiber melden.',
    };
  }
  // Fehlende Werte sagt schon der Hinweis der Zone.
  if (issue.problem === 'zone_incomplete') return null;
  const zone = zones.find((z) => z.areas.some((a) => a.id === issue.place_id));
  const area = zone?.areas.find((a) => a.id === issue.place_id);
  const label = area === undefined ? 'Ein Ort' : placeLabel(area);
  const inZone = zone === undefined ? '' : ` (${zoneName(zone)})`;
  switch (issue.problem) {
    case 'ambiguous_area':
      return {
        title: `${label}${inZone}: in zwei Zonen`,
        detail: 'Die Annahme kann diesen Ort nicht anbieten. Den Ort aus einer Zone entfernen.',
      };
    case 'duplicate_area':
      return {
        title: `${label}${inZone}: doppelt eingetragen`,
        detail: 'Die Annahme bietet ihn nur einmal an. Den doppelten Eintrag entfernen.',
      };
    default:
      return {
        title: `${label}${inZone}`,
        detail: 'Die Annahme kann diesen Ort nicht anbieten. PLZ und Ortsteil prüfen.',
      };
  }
}

// Karte je Zone: die drei Werte groß. Fehlt ein Wert, steht das Wort da, nicht nur die Farbe.
function ZoneCard({
  zone,
  onEdit,
}: {
  readonly zone: OwnerDeliveryZone;
  readonly onEdit: () => void;
}) {
  const value = (label: string, text: string | null) => (
    <div>
      <dt>{label}</dt>
      <dd className={text === null ? 'is-warn' : undefined}>
        {text === null ? (
          <>
            <AlertIcon />
            fehlt
          </>
        ) : (
          text
        )}
      </dd>
    </div>
  );
  return (
    <li className="zcard">
      <div className="zcard__head">
        <b>{zoneName(zone)}</b>
        <button
          type="button"
          className="btn"
          aria-haspopup="dialog"
          data-focus-key={`edit-${zone.id}`}
          onClick={onEdit}
        >
          Bearbeiten<span className="visually-hidden">: {zoneName(zone)}</span>
        </button>
      </div>
      <dl className="zcard__vals">
        {value(
          'Lieferzeit',
          zone.delivery_time_minutes === null ? null : minutesLabel(zone.delivery_time_minutes),
        )}
        {value(
          'Gebühr',
          zone.delivery_fee_cents === null ? null : formatCents(zone.delivery_fee_cents),
        )}
        {value(
          'Mindestwert',
          zone.min_order_cents === null ? null : formatCents(zone.min_order_cents),
        )}
      </dl>
      <p className="zcard__where">
        <PinIcon />
        {zone.areas.length === 0 ? (
          <span className="is-error">Noch kein Ort</span>
        ) : (
          <span>{zone.areas.map(placeLabel).join(' · ')}</span>
        )}
      </p>
    </li>
  );
}

function ZoneForm({
  ids,
  sheet,
  zone,
  raster,
  why,
  counts,
  onBlocked,
  onChange,
  onAddPlace,
  onRemovePlace,
  onAskRemove,
  onSave,
}: {
  readonly ids: string;
  readonly sheet: ZoneSheet;
  readonly zone: OwnerDeliveryZone | null;
  readonly raster: readonly number[];
  readonly why: string | null;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onChange: (next: ZoneSheet) => void;
  readonly onAddPlace: () => void;
  readonly onRemovePlace: (place: Place & { readonly id?: string }, index: number) => void;
  readonly onAskRemove: () => void;
  readonly onSave: () => void;
}) {
  const timeId = `${ids}-time`;
  const placesId = `${ids}-places`;
  // Ein gespeicherter Wert neben dem Raster bleibt sichtbar gewählt, bis jemand ihn ändert.
  const choices =
    sheet.minutes !== null && !raster.includes(sheet.minutes)
      ? [...raster, sheet.minutes].sort((a, b) => a - b)
      : raster;
  const places: readonly (Place & { readonly id?: string })[] =
    sheet.zoneId === null ? sheet.areas : (zone?.areas ?? []);
  const edit = (change: Partial<ZoneSheet>) => onChange({ ...sheet, ...change });
  return (
    <>
      <p className="panel__hint">Gilt ab dem nächsten Anruf.</p>
      <div className="sheet__body">
        <Field
          id={`${ids}-name`}
          label="Name"
          value={sheet.name}
          error={sheet.errors.name}
          maxLength={MAX_ZONE_NAME_LENGTH}
          onChange={(name) => edit({ name, errors: { ...sheet.errors, name: undefined } })}
          onEnter={onSave}
        />
        <div className="sheet__group">
          <h3 id={timeId}>Lieferzeit</h3>
          <div className="chips" role="group" aria-labelledby={timeId}>
            {choices.map((minutes) => {
              const on = sheet.minutes === minutes;
              return (
                <ActButton
                  key={minutes}
                  label={minutesLabel(minutes)}
                  icon={on ? <TickIcon /> : null}
                  pressed={on}
                  why={null}
                  focus={`zone-time-${minutes}`}
                  counts={counts}
                  onBlocked={onBlocked}
                  onPress={() => edit({ minutes: on ? null : minutes })}
                />
              );
            })}
          </div>
          {sheet.minutes === null ? (
            <p className="panel__hint">Ohne Lieferzeit sagt die KI „ca. eine Stunde“.</p>
          ) : null}
        </div>
        <div className="sheet__row">
          <Field
            id={`${ids}-fee`}
            label="Liefergebühr in €"
            value={sheet.fee}
            error={sheet.errors.fee}
            inputMode="decimal"
            onChange={(fee) => edit({ fee, errors: { ...sheet.errors, fee: undefined } })}
            onEnter={onSave}
          />
          <Field
            id={`${ids}-min`}
            label="Mindestbestellwert in €"
            value={sheet.min}
            error={sheet.errors.min}
            hint="Warenwert ohne Gebühr"
            inputMode="decimal"
            onChange={(min) => edit({ min, errors: { ...sheet.errors, min: undefined } })}
            onEnter={onSave}
          />
        </div>
        <div className="sheet__group">
          <h3 id={placesId}>Orte dieser Zone</h3>
          {places.length === 0 ? (
            <p className="blocked">Noch kein Ort.</p>
          ) : (
            <ul className="setrows" aria-labelledby={placesId}>
              {places.map((place, index) => (
                <li className="setrow" key={place.id ?? placeKey(place)}>
                  <div className="setrow__main">
                    <b>{placeLabel(place)}</b>
                    {place.district === null ? <span>Ganze PLZ</span> : null}
                  </div>
                  <div className="setrow__acts">
                    <ActButton
                      icon={<CloseIcon />}
                      label={
                        <span className="visually-hidden">{`${placeLabel(place)} entfernen`}</span>
                      }
                      why={sheet.zoneId === null ? null : why}
                      focus={`place-remove-${index}`}
                      counts={counts}
                      onBlocked={onBlocked}
                      onPress={() => onRemovePlace(place, index)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="sheet__row">
            <Field
              id={`${ids}-plz`}
              label="PLZ"
              value={sheet.plz}
              inputMode="numeric"
              maxLength={MAX_POSTAL_CODE_LENGTH}
              error={sheet.errors.area}
              onChange={(plz) => edit({ plz, errors: { ...sheet.errors, area: undefined } })}
              onEnter={onAddPlace}
            />
            <Field
              id={`${ids}-district`}
              label="Ortsteil"
              optional
              value={sheet.district}
              maxLength={MAX_DISTRICT_LENGTH}
              onChange={(district) =>
                edit({ district, errors: { ...sheet.errors, area: undefined } })
              }
              onEnter={onAddPlace}
            />
          </div>
          <div>
            <ActButton
              label="Ort hinzufügen"
              icon={<PlusIcon />}
              why={sheet.zoneId === null ? null : why}
              focus="place-add"
              counts={counts}
              onBlocked={onBlocked}
              onPress={onAddPlace}
            />
          </div>
          <p className="panel__hint">
            {sheet.zoneId === null
              ? 'Ohne Ortsteil gilt die ganze PLZ. Die Orte kommen mit „Anlegen“ dazu.'
              : 'Ohne Ortsteil gilt die ganze PLZ. Ein Ort gilt sofort.'}
          </p>
        </div>
        {sheet.zoneId === null ? null : (
          <div className="sheet__group">
            <ActButton
              label="Zone entfernen"
              why={why}
              focus="remove-zone"
              counts={counts}
              onBlocked={onBlocked}
              onPress={onAskRemove}
            />
          </div>
        )}
        {sheet.errors.form === undefined ? null : (
          <p className="blocked" role="alert">
            {sheet.errors.form}
          </p>
        )}
      </div>
      <div className="sheet__actions">
        {why === null ? null : <p className="blocked">{why}</p>}
        <ActButton
          label={sheet.zoneId === null ? 'Anlegen' : 'Speichern'}
          kind="primary"
          big
          why={why}
          focus="zone-save"
          counts={counts}
          onBlocked={onBlocked}
          onPress={onSave}
        />
      </div>
    </>
  );
}
