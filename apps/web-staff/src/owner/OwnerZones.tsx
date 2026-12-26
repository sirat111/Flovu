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
import {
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
import { AlertIcon, BackIcon, OfflineIcon, PinIcon, PlusIcon, TickIcon } from '../icons';
import { withoutReload } from '../link-click';
import {
  BlockedLine,
  describedByOf,
  SheetReasonScope,
  useWriteLock,
  useWriteLockReasonId,
  PageAccessReason,
  PageAccessScope,
} from '../operator/write-lock';
import { minutesLabel } from '../new-order/delivery-format';
import { euroInputText, parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { formatCents, formatClock } from '../orders/format';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { useUnsavedGuard } from './use-unsaved-guard';
import { pathForOwnerView } from '../view-url';
import { useChangeLock } from './change-lock';
import { NO_STREETS_CARD, noStreetsDetail, noStreetsTitle } from './zones-text';
import './owner.css';
import './owner-zones.css';
import { SheetHeadRow } from '../SheetHead';
import { LoadOutageNote } from './LoadOutageNote';

const LOAD_SUBJECT = { name: 'Die Lieferzonen', plural: true, pronoun: 'Sie' } as const;

// Lieferzonen des Inhabers (Prototyp inhaber-lieferzonen, FA-17, ADR 0053): je Zone eine Karte mit den drei Werten
// groß und ihrer PLZ, dazu die Abholzeit. Eine Zone ist ein benannter Ortsteil mit genau einer PLZ; mehrere Zonen
// dürfen dieselbe PLZ haben, der Name unterscheidet sie, und allein auf ihrer PLZ gilt eine Zone für die ganze PLZ.
// Alles, was dasteht, kommt vom Server; Beträge werden hier nur vom Text in Cent gewandelt, ob sie gelten, sagt der
// Server (Regel 5). Eine Zone braucht PLZ, Gebühr und Mindestwert (Q47); ihr Name ist im Restaurant eindeutig — die
// Seite sagt es vor dem Senden, der Server entscheidet. Nach jeder Änderung lädt die Seite neu, auch nach einem
// unklaren Ausgang. Pflege-Hinweise (ADR 0041) stehen oben mit ihrer Folge.

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';
const BUSY_WHY = 'Wird gerade gespeichert.';
const SAVED_SUFFIX = 'Gilt ab dem nächsten Anruf und der nächsten Bestellung.';
const NAME_ERROR = 'Bitte einen Namen eingeben.';
const FEE_ERROR = 'Bitte die Liefergebühr eingeben, zum Beispiel 2,50.';
const MIN_ERROR = 'Bitte den Mindestbestellwert eingeben, zum Beispiel 15,00.';
const PLZ_ERROR = 'Bitte eine PLZ eingeben.';
const NAME_HINT = 'So wählt die Annahme die Zone, zum Beispiel Musterstadt/Nord.';
const PLZ_HINT =
  'Teilen sich Zonen eine PLZ, unterscheidet sie der Name. Allein gilt eine Zone für die ganze PLZ.';
const ONE_NAME_EACH = 'Jede Zone braucht einen eigenen Namen.';
const FORM_ERROR_KEY = 'zone-form-error';

// Welches Feld des Blatts eine Ablehnung des Servers meint (Feldpfad der Prüfung), mit der Meldung dazu.
const FIELD_OF_PATH: Readonly<
  Record<string, { readonly field: keyof SheetErrors; readonly text: string }>
> = {
  name: { field: 'name', text: 'Dieser Name lässt sich so nicht speichern. Bitte prüfen.' },
  postal_code: { field: 'plz', text: 'Diese PLZ lässt sich so nicht speichern. Bitte prüfen.' },
  delivery_fee_cents: {
    field: 'fee',
    text: 'Dieser Betrag lässt sich so nicht speichern. Bitte prüfen.',
  },
  min_order_cents: {
    field: 'min',
    text: 'Dieser Betrag lässt sich so nicht speichern. Bitte prüfen.',
  },
};

function takenText(name: string): string {
  return `${name} gibt es schon. ${ONE_NAME_EACH}`;
}

// Der Hinweis, wenn auf der PLZ im Blatt schon eine andere aktive Zone liegt: Danach entscheidet der Name.
function sharedPostalText(
  plz: string,
  zones: readonly OwnerDeliveryZone[],
  zoneId: string | null,
): string | null {
  const postal = plz.trim();
  if (postal === '') return null;
  const others = zones.filter(
    (zone) => zone.id !== zoneId && samePostalCode(zone.postal_code, postal),
  );
  const [only] = others;
  if (only === undefined) return null;
  const own = zones.find((zone) => zone.id === zoneId);
  const joins = own === undefined || !samePostalCode(own.postal_code, postal);
  if (joins && others.length === 1) {
    return `Auf PLZ ${postal} liegt schon Zone ${zoneName(only)}. Danach gilt keine der beiden mehr für die ganze PLZ – Adressen werden über den Namen zugeordnet.`;
  }
  return `Auf PLZ ${postal} liegen auch ${others.map(zoneName).join(', ')}. Adressen werden über den Namen zugeordnet.`;
}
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

interface SheetErrors {
  readonly name?: string | undefined;
  readonly plz?: string | undefined;
  readonly fee?: string | undefined;
  readonly min?: string | undefined;
  readonly form?: string | undefined;
}

interface ZoneSheet {
  // `null`: neue Zone.
  readonly zoneId: string | null;
  readonly title: string;
  readonly name: string;
  readonly plz: string;
  readonly minutes: number | null;
  readonly fee: string;
  readonly min: string;
  readonly errors: SheetErrors;
  readonly ask: boolean;
  // Die Eingaben beim Öffnen: Woran sich zeigt, ob etwas geändert ist.
  readonly before: ZoneFields;
}

type ZoneFields = Pick<ZoneSheet, 'name' | 'plz' | 'minutes' | 'fee' | 'min'>;

function isChanged(sheet: ZoneSheet): boolean {
  const { before } = sheet;
  return (
    sheet.name !== before.name ||
    sheet.plz !== before.plz ||
    sheet.minutes !== before.minutes ||
    sheet.fee !== before.fee ||
    sheet.min !== before.min
  );
}

interface Said {
  readonly id: number;
  readonly text: string;
}

// Dieselbe Vergleichsform wie der Server (Eindeutigkeit des Namens, Zuordnung); entscheiden tut er.
function sameName(a: string, b: string): boolean {
  return normalizeDistrict(a) === normalizeDistrict(b);
}

function samePostalCode(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && normalizePostalCode(a) === normalizePostalCode(b);
}

function zoneName(zone: OwnerDeliveryZone): string {
  return zone.name === '' ? 'Zone ohne Namen' : zone.name;
}

type ZoneWithPostalCode = OwnerDeliveryZone & { readonly postal_code: string };

// Ohne PLZ sagt schon der Hinweis „PLZ fehlt“, was zu tun ist.
function lacksStreets(zone: OwnerDeliveryZone): zone is ZoneWithPostalCode {
  return zone.postal_code !== null && !zone.has_streets;
}

// Zonen ohne Straßen je PLZ (in der Reihenfolge der Liste), damit eine geteilte PLZ nur einen Hinweis bekommt.
function streetlessByPostalCode(
  zones: readonly OwnerDeliveryZone[],
): ReadonlyMap<string, readonly ZoneWithPostalCode[]> {
  const groups = new Map<string, ZoneWithPostalCode[]>();
  for (const zone of zones.filter(lacksStreets)) {
    const key = normalizePostalCode(zone.postal_code);
    groups.set(key, [...(groups.get(key) ?? []), zone]);
  }
  return groups;
}

// Pflege-Hinweise der Zonen: zuerst die Warnungen mit ihrer Folge, dann ein ruhiger Hinweis je PLZ ohne Straßen —
// der sperrt nichts, und beheben kann es nur der Betreiber.
function zoneNotes(
  zones: readonly OwnerDeliveryZone[],
  incomplete: readonly OwnerDeliveryZoneIssue[],
): ReactNode[] {
  const notes: ReactNode[] = [];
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
  for (const [index, issue] of incomplete.entries()) {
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
  for (const [key, group] of streetlessByPostalCode(zones)) {
    notes.push(
      <div key={`streets-${key}`} className="note note--info" role="status">
        <PinIcon />
        <div>
          <b>{noStreetsTitle(group.map(zoneName))}</b>
          <span>{noStreetsDetail(group[0]?.postal_code ?? key)}</span>
        </div>
      </div>,
    );
  }
  return notes;
}

function failureText(outcome: ZoneRejection): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Das darfst du nicht.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal speichern.`;
    case 'invalid':
      return 'So lässt sich das nicht speichern. Name, PLZ und Beträge prüfen.';
    case 'off_raster':
      return 'Diese Zeit steht nicht mehr zur Auswahl. Bitte neu wählen.';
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
  describedBy,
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
  readonly describedBy?: string | undefined;
  readonly counts?: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onPress: () => void;
}) {
  const classes = ['btn', kind === undefined ? '' : `btn--${kind}`, big === true ? 'btn--big' : '']
    .filter((c) => c !== '')
    .join(' ');
  // Im Betreiber-Zugriff (ADR 0075) steht der Grund sichtbar unter dem Seitentitel; der Knopf verweist darauf und kündigt kein
  // Blatt an, das dort nie aufgeht.
  const lockId = useWriteLockReasonId(why);
  return (
    <button
      type="button"
      className={classes}
      data-focus-key={focus}
      aria-disabled={why === null ? undefined : true}
      aria-haspopup={popup === true && lockId === undefined ? 'dialog' : undefined}
      aria-pressed={pressed}
      aria-describedby={describedByOf(describedBy, lockId)}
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
      {why === null || lockId !== undefined ? null : (
        <span className="visually-hidden">. Gesperrt. {why}</span>
      )}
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

// Im Betreiber-Zugriff (ADR 0075) ist die Seite mit der Befugnis `delivery_zones` offen, sonst ganz gesperrt.
export function OwnerZones(props: OwnerZonesProps) {
  return (
    <PageAccessScope permission="delivery_zones">
      <OwnerZonesPage {...props} />
    </PageAccessScope>
  );
}

function OwnerZonesPage({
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

  const blockedReason = useChangeLock(connection, OFFLINE_WHY, DEGRADED_WHY, 'delivery_zones');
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
      if (current !== null) {
        pendingFocusRef.current = current.zoneId === null ? NEW_ZONE_KEY : `edit-${current.zoneId}`;
      }
      return null;
    });
  }, []);

  const unsaved = useUnsavedGuard({
    open: sheetOpen,
    dirty: sheet !== null && isChanged(sheet),
    saving: busy,
    onClose: closeSheet,
    // „Zone entfernen?“ führt zurück ins Formular; die Eingaben bleiben.
    step: {
      open: sheet?.ask === true,
      dirty: false,
      cancel: () => {
        setSheet((current) => (current === null ? null : { ...current, ask: false }));
        pendingFocusRef.current = 'remove-zone';
      },
    },
  });

  const data = load.kind === 'ready' ? load.data : null;
  const zones = data?.zones ?? [];
  const sheetZone =
    sheet === null || sheet.zoneId === null
      ? null
      : (zones.find((zone) => zone.id === sheet.zoneId) ?? null);

  const openSheet = (zone: OwnerDeliveryZone | null) => {
    const before: ZoneFields = {
      name: zone?.name ?? '',
      plz: zone?.postal_code ?? '',
      minutes: zone?.delivery_time_minutes ?? null,
      fee: amountText(zone?.delivery_fee_cents ?? null),
      min: amountText(zone?.min_order_cents ?? null),
    };
    pendingFocusRef.current = SHEET_CLOSE_KEY;
    setSheet({
      zoneId: zone?.id ?? null,
      title: zone === null ? 'Neue Zone' : zoneName(zone),
      ...before,
      before,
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

  // Gemeinsame Antwort auf eine Ablehnung: Sitzung weg, Zone weg, doppelter Name am Feld oder Meldung am Blatt.
  const rejected = (outcome: ZoneRejection, sent: ZoneSheet) => {
    if (outcome.status === 'session_expired') {
      onSessionExpiredRef.current();
      return;
    }
    if (outcome.status === 'not_found') {
      gone();
      return;
    }
    if (outcome.status === 'name_taken') {
      setSheet({ ...sent, errors: { ...sent.errors, name: takenText(sent.name.trim()) } });
      pendingFocusRef.current = `${ids}-name`;
      return;
    }
    // Nennt der Server ein Feld, steht die Meldung dort und der Fokus darauf; sonst auf der Meldung am Speichern.
    const named =
      outcome.status === 'invalid'
        ? outcome.paths.map((path) => FIELD_OF_PATH[path]).find((entry) => entry !== undefined)
        : undefined;
    if (named !== undefined) {
      setSheet({ ...sent, errors: { ...sent.errors, [named.field]: named.text } });
      pendingFocusRef.current = `${ids}-${named.field}`;
      return;
    }
    setSheet({ ...sent, errors: { ...sent.errors, form: failureText(outcome) } });
    pendingFocusRef.current = FORM_ERROR_KEY;
  };

  // Die Zone steht nicht mehr in der Liste (eine andere Sitzung hat sie entfernt): wie `not_found`.
  const gone = () => {
    setSheet(null);
    pendingFocusRef.current = PAGE_TITLE_KEY;
    say('Diese Zone gibt es nicht mehr. Die Liste ist neu geladen.');
  };

  const save = async () => {
    if (sheet === null) return;
    if (why !== null) {
      say(why);
      return;
    }
    const name = sheet.name.trim();
    const plz = sheet.plz.trim();
    const fee = parseEuroInput(sheet.fee);
    const min = parseEuroInput(sheet.min);
    const twin =
      name === ''
        ? undefined
        : zones.find((zone) => zone.id !== sheet.zoneId && sameName(zone.name, name));
    const errors: SheetErrors = {
      ...(name === '' ? { name: NAME_ERROR } : {}),
      ...(twin === undefined ? {} : { name: takenText(zoneName(twin)) }),
      ...(plz === '' ? { plz: PLZ_ERROR } : {}),
      ...(fee === null ? { fee: FEE_ERROR } : {}),
      ...(min === null ? { min: MIN_ERROR } : {}),
    };
    if (fee === null || min === null || errors.name !== undefined || errors.plz !== undefined) {
      setSheet({ ...sheet, errors });
      pendingFocusRef.current =
        errors.name !== undefined
          ? `${ids}-name`
          : errors.plz !== undefined
            ? `${ids}-plz`
            : errors.fee !== undefined
              ? `${ids}-fee`
              : `${ids}-min`;
      return;
    }
    const sent: ZoneSheet = { ...sheet, errors: {} };
    if (sheet.zoneId === null) {
      const outcome = await run(() =>
        api.createZone({
          name,
          postal_code: plz,
          delivery_time_minutes: sheet.minutes,
          delivery_fee_cents: fee,
          min_order_cents: min,
        }),
      );
      if (outcome === null) return;
      if (outcome.status === 'ok') {
        setSheet(null);
        pendingFocusRef.current = `edit-${outcome.zoneId}`;
        say(`${name} angelegt. ${SAVED_SUFFIX}`);
        return;
      }
      rejected(outcome, sent);
      return;
    }
    const zone = sheetZone;
    if (zone === null) {
      gone();
      return;
    }
    const body: UpdateDeliveryZoneBody = {
      ...(name === zone.name ? {} : { name }),
      // Dieselbe PLZ in anderer Schreibweise ist keine Änderung (wie beim Server).
      ...(samePostalCode(plz, zone.postal_code) ? {} : { postal_code: plz }),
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
    rejected(outcome, sent);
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
    rejected(outcome, { ...sheet, ask: false });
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
  notes.push(...zoneNotes(zones, data?.incomplete ?? []));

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
                    <ZoneCard
                      key={zone.id}
                      zone={zone}
                      neighbours={zones.filter(
                        (other) =>
                          other.id !== zone.id &&
                          samePostalCode(other.postal_code, zone.postal_code),
                      )}
                      onBlocked={say}
                      onEdit={() => openSheet(zone)}
                    />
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
              if (guard.counts(event)) unsaved.close();
            }}
          />
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
          <div
            ref={sheetRef}
            className="sheet sheet--line owner-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${ids}-sheet-title`}
            inert={unsaved.asking}
            onKeyDown={keepFocusInside}
            onPointerDown={guard.onPointerDown}
          >
            <SheetReasonScope>
              <SheetHeadRow>
                <h2 id={`${ids}-sheet-title`} tabIndex={-1} data-focus-key={SHEET_TITLE_KEY}>
                  {sheet.ask ? `${sheet.title} entfernen?` : sheet.title}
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
              {sheet.ask ? (
                <>
                  <div className="sheet__body">
                    <ul className="consequences">
                      <li>
                        Adressen dieser Zone liegen dann in keiner Zone mehr. Bleibt auf ihrer PLZ
                        genau eine andere Zone, gilt diese für die ganze PLZ.
                      </li>
                      <li>Die KI übergibt solche Anrufe an die Annahme.</li>
                      <li>Angenommene Bestellungen behalten ihre Werte.</li>
                    </ul>
                    {sheet.errors.form === undefined ? null : (
                      <p
                        className="blocked"
                        role="alert"
                        id={`${ids}-form-err`}
                        tabIndex={-1}
                        data-focus-key={FORM_ERROR_KEY}
                      >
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
                      describedBy={sheet.errors.form === undefined ? undefined : `${ids}-form-err`}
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
                  zones={zones}
                  raster={data.delivery_raster_minutes}
                  why={why}
                  counts={guard.counts}
                  onBlocked={say}
                  onChange={setSheet}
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
  const zone = zones.find((z) => z.id === issue.zone_id);
  const label = zone === undefined ? 'Eine Zone' : zoneName(zone);
  switch (issue.problem) {
    case 'postal_code_missing':
      return { title: `${label}: PLZ fehlt`, detail: `${NO_DELIVERY} Bitte die PLZ eintragen.` };
    case 'ambiguous_name':
      return {
        title: `${label}: gleicher Name auf derselben PLZ`,
        detail: 'Die Annahme kann diese Zone nicht anbieten. Einen der beiden Namen ändern.',
      };
    case 'name_collision':
      return {
        title: `${label}: Name doppelt`,
        detail: 'Die Annahme kann diese Zone nicht anbieten. Einen eigenen Namen wählen.',
      };
    default:
      return {
        title: label,
        detail: 'Die Annahme kann diese Zone nicht anbieten. Name und PLZ prüfen.',
      };
  }
}

// Karte je Zone: die drei Werte groß. Fehlt ein Wert, steht das Wort da, nicht nur die Farbe. Sie zeigt alles, was
// gespeichert ist; ohne Befugnis im Betreiber-Zugriff öffnet „Bearbeiten“ deshalb kein Blatt, sondern nennt den Grund.
function ZoneCard({
  zone,
  neighbours,
  onBlocked,
  onEdit,
}: {
  readonly zone: OwnerDeliveryZone;
  // Die anderen Zonen auf derselben PLZ.
  readonly neighbours: readonly OwnerDeliveryZone[];
  readonly onBlocked: (why: string) => void;
  readonly onEdit: () => void;
}) {
  const writeLock = useWriteLock('delivery_zones');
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
        <ActButton
          label="Bearbeiten"
          srLabel={zoneName(zone)}
          why={writeLock}
          focus={`edit-${zone.id}`}
          popup
          onBlocked={onBlocked}
          onPress={onEdit}
        />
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
        {zone.postal_code === null ? (
          <span className="is-error">PLZ fehlt</span>
        ) : (
          <span>
            {`PLZ ${zone.postal_code} · ${
              neighbours.length === 0
                ? 'ganze PLZ'
                : `geteilt mit ${neighbours.map(zoneName).join(', ')}`
            }${zone.has_streets ? '' : NO_STREETS_CARD}`}
          </span>
        )}
      </p>
    </li>
  );
}

function ZoneForm({
  ids,
  sheet,
  zones,
  raster,
  why,
  counts,
  onBlocked,
  onChange,
  onAskRemove,
  onSave,
}: {
  readonly ids: string;
  readonly sheet: ZoneSheet;
  readonly zones: readonly OwnerDeliveryZone[];
  readonly raster: readonly number[];
  readonly why: string | null;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onChange: (next: ZoneSheet) => void;
  readonly onAskRemove: () => void;
  readonly onSave: () => void;
}) {
  const timeId = `${ids}-time`;
  // Ein gespeicherter Wert neben dem Raster bleibt sichtbar gewählt, bis jemand ihn ändert.
  const choices =
    sheet.minutes !== null && !raster.includes(sheet.minutes)
      ? [...raster, sheet.minutes].sort((a, b) => a - b)
      : raster;
  const edit = (change: Partial<ZoneSheet>) => onChange({ ...sheet, ...change });
  const shared = sharedPostalText(sheet.plz, zones, sheet.zoneId);
  const sharedId = `${ids}-plz-shared`;
  const formErrorId = `${ids}-form-err`;
  return (
    <>
      <p className="panel__hint">Gilt ab dem nächsten Anruf.</p>
      <div className="sheet__body">
        <Field
          id={`${ids}-name`}
          label="Name"
          value={sheet.name}
          error={sheet.errors.name}
          hint={NAME_HINT}
          maxLength={MAX_ZONE_NAME_LENGTH}
          onChange={(name) => edit({ name, errors: { ...sheet.errors, name: undefined } })}
          onEnter={onSave}
        />
        <Field
          id={`${ids}-plz`}
          label="PLZ"
          value={sheet.plz}
          error={sheet.errors.plz}
          hint={PLZ_HINT}
          inputMode="numeric"
          maxLength={MAX_POSTAL_CODE_LENGTH}
          describedBy={shared === null ? undefined : sharedId}
          onChange={(plz) => edit({ plz, errors: { ...sheet.errors, plz: undefined } })}
          onEnter={onSave}
        />
        {shared === null ? null : (
          <p className="panel__hint" id={sharedId}>
            {shared}
          </p>
        )}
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
          <p
            className="blocked"
            role="alert"
            id={formErrorId}
            tabIndex={-1}
            data-focus-key={FORM_ERROR_KEY}
          >
            {sheet.errors.form}
          </p>
        )}
      </div>
      <div className="sheet__actions">
        <BlockedLine why={why} />
        <ActButton
          label={sheet.zoneId === null ? 'Anlegen' : 'Speichern'}
          kind="primary"
          big
          why={why}
          describedBy={sheet.errors.form === undefined ? undefined : formErrorId}
          focus="zone-save"
          counts={counts}
          onBlocked={onBlocked}
          onPress={onSave}
        />
      </div>
    </>
  );
}
