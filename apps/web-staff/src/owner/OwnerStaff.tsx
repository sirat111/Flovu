import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { DeviceKind, StaffDevice, StaffPerson } from '@fluvo/schemas';
import type {
  CreatePersonOutcome,
  DeviceCommandOutcome,
  OwnerStaffApi,
  PersonCommandOutcome,
  RegisterDeviceOutcome,
  SetPinOutcome,
} from '../api/owner-staff';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import {
  BackIcon,
  CloseIcon,
  MobileIcon,
  NoteIcon,
  OfflineIcon,
  PlusIcon,
  TabletIcon,
  UserIcon,
} from '../icons';
import { withoutReload } from '../link-click';
import { describedByOf, useWriteLockReasonId, PageAccessReason } from '../operator/write-lock';
import { formatClock } from '../orders/format';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { pathForOwnerView } from '../view-url';
import {
  DeactivateSheet,
  NewDeviceSheet,
  NewPersonSheet,
  PinSheet,
  RevokeSheet,
  type StaffSheetCommon,
} from './StaffSheets';
import { useChangeLock } from './change-lock';
import { DEVICE_KIND_LABEL } from './device-text';
import { STAFF_ROLE_LABEL } from './owner-log-text';
import './owner.css';
import './owner-staff.css';

// Mitarbeiter und Geräte (Prototyp inhaber-mitarbeiter, ADR 0025, ADR 0026). Personen anlegen, PIN neu setzen,
// deaktivieren (nie löschen); Geräte einrichten und sperren. Der Inhaber selbst bekommt hier weder einen neuen Code
// noch lässt er sich deaktivieren: Das läuft über den Betreiber, und der Server lehnt es ab. Das Gerät der eigenen
// Sitzung lässt sich hier nicht sperren, sonst sperrte man sich selbst aus. „Wieder aktivieren“ gibt es nicht, weil
// der Kern es nicht kann. Eine Änderung zur Zeit; danach lädt die Seite den Stand des Servers neu.

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';
const BUSY_WHY = 'Wird gerade gespeichert.';
const PEOPLE_HEADING_KEY = 'people-heading';
const NEW_PERSON_KEY = 'newperson';
const NEW_DEVICE_KEY = 'newdevice';

const KIND_LABEL = DEVICE_KIND_LABEL;

const ROLE_LABEL = STAFF_ROLE_LABEL;

export interface OwnerStaffProps {
  readonly api: OwnerStaffApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „Stand von“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  readonly onSessionExpired: () => void;
  // Blatt offen: Kopf und Hinweise des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange: (open: boolean) => void;
  // Gesetzt: oben steht der Weg zurück zur Übersicht des Bereichs.
  readonly onShowOverview?: () => void;
}

type ListsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly people: readonly StaffPerson[];
      readonly devices: readonly StaffDevice[];
      readonly loadedAt: Date;
    };

// `back`: wohin der Fokus nach dem Schließen geht.
type Sheet =
  | { readonly kind: 'newperson'; readonly back: string }
  | { readonly kind: 'pin'; readonly userId: string; readonly name: string; readonly back: string }
  | {
      readonly kind: 'deactivate';
      readonly userId: string;
      readonly name: string;
      readonly back: string;
    }
  | { readonly kind: 'newdevice'; readonly back: string }
  | {
      readonly kind: 'revoke';
      readonly deviceId: string;
      readonly label: string;
      readonly back: string;
    };

interface Said {
  readonly id: number;
  readonly text: string;
}

type Outcome = { readonly status: string };

function deviceName(device: StaffDevice): string {
  return device.label ?? KIND_LABEL[device.kind];
}

function formatDate(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

function focusOwnerKey(root: HTMLElement | null, key: string): boolean {
  const target = root?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`);
  if (target === null || target === undefined) return false;
  target.focus();
  return true;
}

// Knopf, der gesperrt antippbar bleibt und den Grund sagt (nie stumm deaktiviert). Im Betreiber-Zugriff (ADR 0075) steht
// der Grund unter dem Seitentitel; der Knopf verweist darauf.
function PageButton({
  label,
  srLabel,
  why,
  icon,
  focusKey,
  popup = true,
  onBlocked,
  onPress,
}: {
  readonly label: string;
  readonly srLabel?: string;
  readonly why: string | null;
  readonly icon?: ReactNode;
  readonly focusKey: string;
  readonly popup?: boolean;
  readonly onBlocked: (why: string) => void;
  readonly onPress: () => void;
}) {
  const lockId = useWriteLockReasonId(why);
  return (
    <button
      type="button"
      className="btn"
      data-focus-key={focusKey}
      aria-haspopup={popup ? 'dialog' : undefined}
      aria-disabled={why === null ? undefined : true}
      aria-describedby={describedByOf(lockId)}
      onClick={() => {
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

export function OwnerStaff({
  api,
  connection,
  timezone,
  now = () => new Date(),
  onSessionExpired,
  onSheetChange,
  onShowOverview,
}: OwnerStaffProps) {
  const ids = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [lists, setLists] = useState<ListsState>({ kind: 'loading' });
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Said | null>(null);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);
  // Wohin der Fokus nach dem nächsten Zeichnen soll: Das Ziel entsteht oft erst dabei.
  const pendingFocusRef = useRef<string | null>(null);
  const retryFocusRef = useRef(false);
  const loadSeqRef = useRef(0);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });
  const { backCount } = useOutageChanges(connection);

  const blockedReason = useChangeLock(connection, OFFLINE_WHY, DEGRADED_WHY);
  const sheetWhy = blockedReason ?? (busy ? BUSY_WHY : null);

  // Ein offenes Blatt (auch der einmalige Geräte-Code) übersteht kein Neuladen durch ein Update.
  useWorkHold(sheet !== null || busy);

  const say = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  const load = useCallback(async () => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const [people, devices] = await Promise.all([api.listPeople(), api.listDevices()]);
    if (seq !== loadSeqRef.current) return;
    if (people.status === 'session_expired' || devices.status === 'session_expired') {
      onSessionExpiredRef.current();
      return;
    }
    if (people.status === 'ok' && devices.status === 'ok') {
      setLists({
        kind: 'ready',
        people: people.people,
        devices: devices.devices,
        loadedAt: nowRef.current(),
      });
    } else {
      setLists((current) => (current.kind === 'ready' ? current : { kind: 'failed' }));
    }
  }, [api]);

  useEffect(() => {
    headingRef.current?.focus();
    void load();
  }, [load]);

  // Bei jeder Rückkehr nach online neu laden: Der Stand kann veraltet sein.
  const seenBackCount = useRef(backCount);
  useEffect(() => {
    if (seenBackCount.current === backCount) return;
    seenBackCount.current = backCount;
    void load();
  }, [backCount, load]);

  const sheetOpen = sheet !== null;
  useEffect(() => {
    onSheetChange(sheetOpen);
  }, [sheetOpen, onSheetChange]);

  // Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim Tipp noch ausstehen und verbrauchte das Ziel,
  // bevor es dasteht.
  useLayoutEffect(() => {
    if (lists.kind !== 'ready' || !retryFocusRef.current) return;
    retryFocusRef.current = false;
    pendingFocusRef.current = PEOPLE_HEADING_KEY;
  }, [lists]);

  useLayoutEffect(() => {
    const key = pendingFocusRef.current;
    if (key === null) return;
    pendingFocusRef.current = null;
    if (!focusOwnerKey(rootRef.current, key)) focusOwnerKey(rootRef.current, PEOPLE_HEADING_KEY);
  });

  const closeSheet = useCallback(
    (focusKey?: string) => {
      if (sheet === null) return;
      pendingFocusRef.current = focusKey ?? sheet.back;
      setSheet(null);
    },
    [sheet],
  );

  // Eine Änderung zur Zeit. `null`: Es läuft schon eine, dieser Tipp zählt nicht. Danach immer der Stand des
  // Servers, auch nach einem unklaren Ausgang: Er zeigt, ob es angekommen ist.
  const run = useCallback(
    async <T extends Outcome>(send: () => Promise<T>): Promise<T | null> => {
      if (sendingRef.current) return null;
      sendingRef.current = true;
      setBusy(true);
      let outcome: T;
      try {
        outcome = await send();
      } finally {
        sendingRef.current = false;
        setBusy(false);
      }
      if (outcome.status === 'session_expired') onSessionExpiredRef.current();
      else void load();
      return outcome;
    },
    [load],
  );

  const goneText = 'Das gibt es nicht mehr. Die Liste ist neu geladen.';

  const createPerson = async (name: string, key: string): Promise<CreatePersonOutcome | null> => {
    const outcome = await run(() => api.createPerson(name, key));
    if (outcome?.status === 'ok') {
      setSheet({ kind: 'pin', userId: outcome.userId, name, back: `pin-${outcome.userId}` });
    }
    return outcome;
  };

  const setPin = async (
    userId: string,
    name: string,
    pin: string,
  ): Promise<SetPinOutcome | null> => {
    const outcome = await run(() => api.setPin(userId, pin));
    if (outcome?.status === 'ok') {
      closeSheet();
      say(`PIN für ${name} gesetzt.`);
    } else if (outcome?.status === 'not_found') {
      closeSheet(PEOPLE_HEADING_KEY);
      say(goneText);
    }
    return outcome;
  };

  const deactivate = async (userId: string, name: string): Promise<PersonCommandOutcome | null> => {
    const outcome = await run(() => api.deactivate(userId));
    if (outcome?.status === 'ok') {
      closeSheet(PEOPLE_HEADING_KEY);
      say(outcome.changed ? `${name} ist deaktiviert.` : `${name} war schon deaktiviert.`);
    } else if (outcome?.status === 'not_found') {
      closeSheet(PEOPLE_HEADING_KEY);
      say(goneText);
    }
    return outcome;
  };

  const revoke = async (deviceId: string, label: string): Promise<DeviceCommandOutcome | null> => {
    const outcome = await run(() => api.revokeDevice(deviceId));
    if (outcome?.status === 'ok') {
      closeSheet(NEW_DEVICE_KEY);
      say(outcome.changed ? `${label} ist gesperrt.` : `${label} war schon gesperrt.`);
    } else if (outcome?.status === 'not_found') {
      closeSheet(NEW_DEVICE_KEY);
      say(goneText);
    }
    return outcome;
  };

  const register = (
    kind: DeviceKind,
    label: string | undefined,
    key: string,
  ): Promise<RegisterDeviceOutcome | null> => run(() => api.registerDevice(kind, label, key));

  const ready = lists.kind === 'ready' ? lists : null;
  const offline = isOffline(connection);
  const peopleId = `${ids}-people`;
  const devicesId = `${ids}-devices`;
  const liveText = toast?.text ?? '';

  const common: StaffSheetCommon = {
    why: sheetWhy,
    busy,
    said: toast,
    onBlocked: say,
    onClose: () => {
      if (busy) {
        say(BUSY_WHY);
        return;
      }
      closeSheet();
    },
  };

  const person = (p: StaffPerson) => {
    const changeable = p.role === 'annahme' && p.active;
    return (
      <li key={p.id} className={`setrow setrow--icon${p.active ? '' : ' setrow--off'}`}>
        <span className="setrow__ic">{p.active ? <UserIcon /> : <CloseIcon />}</span>
        <div className="setrow__main">
          <b>{p.display_name}</b>
          <span>
            {ROLE_LABEL[p.role]} ·{' '}
            {!p.active ? (
              'Deaktiviert'
            ) : p.has_pin ? (
              'PIN gesetzt'
            ) : (
              <span className="is-warn">kein PIN</span>
            )}
          </span>
        </div>
        {changeable ? (
          <div className="setrow__acts">
            <PageButton
              label="PIN neu"
              srLabel={p.display_name}
              why={blockedReason}
              focusKey={`pin-${p.id}`}
              onBlocked={say}
              onPress={() =>
                setSheet({ kind: 'pin', userId: p.id, name: p.display_name, back: `pin-${p.id}` })
              }
            />
            <PageButton
              label="Deaktivieren"
              srLabel={p.display_name}
              why={blockedReason}
              focusKey={`off-${p.id}`}
              onBlocked={say}
              onPress={() =>
                setSheet({
                  kind: 'deactivate',
                  userId: p.id,
                  name: p.display_name,
                  back: `off-${p.id}`,
                })
              }
            />
          </div>
        ) : null}
      </li>
    );
  };

  const device = (d: StaffDevice) => {
    const name = deviceName(d);
    const revoked = d.revoked_at !== null;
    const facts = [
      ...(d.label === null ? [] : [KIND_LABEL[d.kind]]),
      `eingerichtet am ${formatDate(d.registered_at, timezone)}`,
      ...(d.current ? ['Dieses Gerät'] : []),
    ].join(' · ');
    return (
      <li key={d.id} className={`setrow setrow--icon${revoked ? ' setrow--off' : ''}`}>
        <span className="setrow__ic">
          {d.kind === 'owner_phone' ? <MobileIcon /> : <TabletIcon />}
        </span>
        <div className="setrow__main">
          <b>{name}</b>
          <span>
            {facts}
            {revoked ? (
              <>
                {' · '}
                <span className="is-error">Gesperrt</span>
              </>
            ) : null}
          </span>
        </div>
        {revoked || d.current ? null : (
          <div className="setrow__acts">
            <PageButton
              label="Sperren"
              srLabel={name}
              why={blockedReason}
              focusKey={`rev-${d.id}`}
              onBlocked={say}
              onPress={() =>
                setSheet({ kind: 'revoke', deviceId: d.id, label: name, back: `rev-${d.id}` })
              }
            />
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="owner-page owner-staff" ref={rootRef}>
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
          <h1 ref={headingRef} tabIndex={-1}>
            Mitarbeiter und Geräte
          </h1>
        </div>
        <PageAccessReason detail="Personen und Geräte kannst du ansehen, aber nicht ändern." />
        {offline && ready !== null ? (
          <div className="note note--error" role="status">
            <OfflineIcon />
            <div>
              <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
              <span>
                Angezeigt ist der Stand von {formatClock(ready.loadedAt.toISOString(), timezone)}.{' '}
                {connection === 'offline'
                  ? 'Ändern geht erst wieder mit Verbindung.'
                  : 'Ändern geht erst wieder, wenn der Server antwortet.'}
              </span>
            </div>
          </div>
        ) : null}
        {lists.kind === 'loading' ? (
          <section className="panel">
            <p className="panel__hint" role="status">
              Einen Moment…
            </p>
          </section>
        ) : null}
        {lists.kind === 'failed' ? (
          offline ? (
            <div className="note note--error" role="status">
              <NoteIcon />
              <div>
                <span>
                  Personen und Geräte laden ohne Verbindung nicht. Sie kommen, sobald wieder
                  Verbindung da ist.
                </span>
              </div>
            </div>
          ) : (
            <section className="panel">
              <p role="status">Personen und Geräte laden gerade nicht.</p>
              <div>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    retryFocusRef.current = true;
                    void load();
                  }}
                >
                  Erneut versuchen
                </button>
              </div>
            </section>
          )
        ) : null}
        {ready === null ? null : (
          <div className="page__grid">
            <section className="panel" aria-labelledby={peopleId}>
              <div className="panel__head">
                <h2 id={peopleId} tabIndex={-1} data-focus-key={PEOPLE_HEADING_KEY}>
                  Personen
                </h2>
                <PageButton
                  label="Person anlegen"
                  icon={<PlusIcon />}
                  why={blockedReason}
                  focusKey={NEW_PERSON_KEY}
                  onBlocked={say}
                  onPress={() => setSheet({ kind: 'newperson', back: NEW_PERSON_KEY })}
                />
              </div>
              <ul className="setrows">{ready.people.map(person)}</ul>
            </section>
            <section className="panel" aria-labelledby={devicesId}>
              <div className="panel__head">
                <h2 id={devicesId}>Geräte</h2>
                <PageButton
                  label="Gerät einrichten"
                  icon={<PlusIcon />}
                  why={blockedReason}
                  focusKey={NEW_DEVICE_KEY}
                  onBlocked={say}
                  onPress={() => setSheet({ kind: 'newdevice', back: NEW_DEVICE_KEY })}
                />
              </div>
              {ready.devices.length === 0 ? (
                <p className="panel__hint">Noch kein Gerät.</p>
              ) : (
                <ul className="setrows">{ready.devices.map(device)}</ul>
              )}
            </section>
          </div>
        )}
      </main>
      {sheet?.kind === 'newperson' ? (
        <NewPersonSheet common={common} onSubmit={createPerson} />
      ) : null}
      {sheet?.kind === 'pin' ? (
        <PinSheet
          key={sheet.userId}
          common={common}
          name={sheet.name}
          onSubmit={(pin) => setPin(sheet.userId, sheet.name, pin)}
        />
      ) : null}
      {sheet?.kind === 'deactivate' ? (
        <DeactivateSheet
          common={common}
          name={sheet.name}
          onConfirm={() => deactivate(sheet.userId, sheet.name)}
        />
      ) : null}
      {sheet?.kind === 'newdevice' ? (
        <NewDeviceSheet
          common={common}
          onSubmit={register}
          onDone={() => {
            closeSheet();
            say('Gerät angelegt. Der Code wird nicht mehr angezeigt.');
          }}
        />
      ) : null}
      {sheet?.kind === 'revoke' ? (
        <RevokeSheet
          common={common}
          label={sheet.label}
          onConfirm={() => revoke(sheet.deviceId, sheet.label)}
        />
      ) : null}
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
