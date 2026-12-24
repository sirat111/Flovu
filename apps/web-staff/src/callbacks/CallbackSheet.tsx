import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CallbackDraft, CallbackTicketView, DeliveryPlace } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import { keepFocusInside } from '../focus-trap';
import {
  AlertIcon,
  DocumentIcon,
  InfoIcon,
  PhoneIcon,
  PinIcon,
  TickIcon,
  UserIcon,
} from '../icons';
import type { OutageCause } from '../connectivity/outage-cause';
import type { PlacesState } from '../new-order/DeliveryFields';
import type { MenuState } from '../new-order/MenuPanel';
import { NO_ENTRIES, entriesByVariant } from '../new-order/menu-entries';
import { useMenu, usePlaces } from '../new-order/NewOrderPage';
import { createDraft } from '../new-order/order-draft';
import { ticketLinesOf } from '../new-order/ticket-lines';
import { useSheetHistory } from '../new-order/use-sheet-history';
import { BlockedLine, LockedHere, useWriteLock } from '../operator/write-lock';
import { BlockedSaidRegion } from '../orders/BlockedSaidRegion';
import { ORDER_TYPE_LABEL } from '../orders/format';
import { useSheetEscape } from '../orders/use-sheet-escape';
import { SheetPrintSaidRegion } from '../printing/print-said';
import { useWorkHold } from '../pwa/work-holds';
import { SheetLiveNote } from '../live/SheetLiveNote';
import {
  REASON_TEXT,
  ageText,
  draftAddressText,
  offlineText,
  phoneText,
  telHref,
  ticketTitle,
} from './callback-texts';
import { fillFromTicket } from './ticket-draft';
import { SheetHeadRow } from '../SheetHead';

// Blatt eines Rückruf-Zettels (Prototyp annahme-uebersicht, rueckruf.js): groß die Nummer, darunter, was die KI schon
// aufgenommen hat. Haupthandlung ist „In Annahme übernehmen“, mit einer Bestellung „Bestellung … ansehen“, sonst
// „Erledigt“. Es bleibt offen, wenn jemand anders den Zettel erledigt: Wer gerade telefoniert, verliert die Nummer
// nicht. Nummer, Name und Adresse stehen nur im Blatt, nie in Adresse, Verlauf oder Ansage.

// Ein Zettel ohne Nummer im Blatt: Das ist für die Person die wichtigste Auskunft.
const NO_PHONE_DETAIL =
  'Die Nummer war unterdrückt, und es wurde keine genannt. Ein Rückruf ist nicht möglich.';
const GONE_TEXT = 'Inzwischen an anderer Stelle erledigt oder gelöscht.';

type SheetSaid = { readonly id: number; readonly text: string } | null;

function DraftBlock({ draft, menu }: { readonly draft: CallbackDraft; readonly menu: MenuState }) {
  const headingId = useId();
  const lines = useMemo(() => {
    const entries = menu.kind === 'ready' ? entriesByVariant(menu.menu) : NO_ENTRIES;
    const filled = fillFromTicket(
      createDraft('', 'delivery'),
      { draft, callback_phone: null },
      null,
    );
    return ticketLinesOf(filled.draft, entries, null, menu).lines;
  }, [draft, menu]);
  const address = draftAddressText(draft.delivery_address);
  const type = draft.order_type === undefined ? '' : ` · ${ORDER_TYPE_LABEL[draft.order_type]}`;
  return (
    <section className="call__draft" aria-labelledby={headingId}>
      <h3 className="form__title" id={headingId}>
        {`Bisher aufgenommen${type}`}
      </h3>
      {lines.length === 0 ? null : (
        // eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari mit VoiceOver lässt sie sonst als Liste fallen
        <ul className="lines" role="list" aria-label="Positionen">
          {lines.map((line) => (
            <li key={line.lineId}>
              <span>{line.quantity}×</span>
              <span>
                {line.label}
                {line.extras.length === 0 ? null : <small>{line.extras.join(', ')}</small>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="who">
        <p>
          <UserIcon />
          <span>{draft.contact_name ?? 'ohne Namen'}</span>
        </p>
        {address === null ? null : (
          <p>
            <PinIcon />
            <span>{address}</span>
          </p>
        )}
        {address !== null && draft.delivery_address_remembered === true ? (
          <p className="ordernote">
            <AlertIcon />
            <span>Gemerkte Adresse, vom Anrufer nicht genannt: abfragen, nicht vorlesen.</span>
          </p>
        ) : null}
        <p className="ordernote">
          <DocumentIcon />
          <span>Sonderwünsche sind nicht übernommen – bitte nachfragen.</span>
        </p>
      </div>
    </section>
  );
}

function PhoneBlock({ phone }: { readonly phone: string | null }) {
  if (phone === null) {
    return (
      <div className="note note--info">
        <InfoIcon />
        <div>
          <b>Keine Nummer</b>
          <span>{NO_PHONE_DETAIL}</span>
        </div>
      </div>
    );
  }
  return (
    <a className="btn call__dial" href={telHref(phone)}>
      <PhoneIcon />
      <span>
        <span className="visually-hidden">Anrufen:</span> {phoneText(phone)}
      </span>
    </a>
  );
}

function TicketContent({
  ticket,
  menu,
}: {
  readonly ticket: CallbackTicketView;
  readonly menu: MenuState;
}) {
  if (ticket.draft !== null) return <DraftBlock draft={ticket.draft} menu={menu} />;
  return (
    <p className="call__hint">
      {ticket.order === null
        ? 'Das Gespräch endete, bevor etwas aufgenommen war.'
        : `Aus diesem Gespräch ist Bestellung ${ticket.order.order_number} entstanden. Name, Adresse und Gerichte stehen dort.`}
    </p>
  );
}

function GoneNote() {
  return (
    <div className="note note--info">
      <InfoIcon />
      <div>
        <b>{GONE_TEXT}</b>
      </div>
    </div>
  );
}

function IncompleteNote() {
  return (
    <div className="note note--warning">
      <AlertIcon />
      <div>
        <b>Angaben unvollständig</b>
        <span>Etwas fehlt oder war nicht lesbar. Alles noch einmal durchgehen.</span>
      </div>
    </div>
  );
}

// Was im Ausfall scheiterte, wird nach der Rückkehr einmal nachgeholt, auch wenn es erst danach scheitert. `true`,
// solange die Daten noch kommen können.
function useRetryOnce(
  kind: (MenuState | PlacesState)['kind'],
  retry: () => void,
  offline: boolean,
): boolean {
  const [due, setDue] = useState(offline);
  const [lastKind, setLastKind] = useState(kind);
  if (offline && !due) setDue(true);
  else if (lastKind !== kind) {
    setLastKind(kind);
    // Das Nachholen läuft.
    if (lastKind === 'failed') setDue(offline);
  }
  const retrying = due && !offline && kind === 'failed';
  useEffect(() => {
    if (retrying) retry();
  }, [retrying, retry]);
  return kind === 'loading' || retrying;
}

// Karte für die Namen der Gerichte, Orte für die Übernahme.
function useOrderingData(ordering: NewOrderApi, offline: boolean, onSessionExpired: () => void) {
  const { state: menu, retry: retryMenu } = useMenu(ordering, onSessionExpired);
  const { state: places, retry: retryPlaces } = usePlaces(ordering, onSessionExpired);
  useRetryOnce(menu.kind, retryMenu, offline);
  const placesPending = useRetryOnce(places.kind, retryPlaces, offline);
  return { menu, places, placesPending };
}

// Übernommen wird erst, wenn feststeht, ob die Orte des Liefergebiets da sind; ein Tipp davor wartet so lange. Er gilt
// nicht mehr, wenn dabei die Verbindung abreißt, der Zettel verschwindet oder eine Bestellung bekommt.
function useTakeWhenPlacesKnown(
  ticket: CallbackTicketView,
  places: PlacesState,
  loading: boolean,
  gone: boolean,
  offline: boolean,
  onTakeOver: CallbackSheetProps['onTakeOver'],
) {
  const [refusal, setRefusal] = useState<SheetSaid>(null);
  const [taking, setTaking] = useState(false);
  if (taking && (offline || gone || ticket.order !== null)) setTaking(false);
  const takeOver = () => {
    const refused = onTakeOver(places.kind === 'ready' ? places.places : null);
    if (refused === null) return;
    setTaking(false);
    setRefusal((last) => ({ id: (last?.id ?? 0) + 1, text: refused }));
  };
  const takeOverRef = useRef(takeOver);
  useEffect(() => {
    takeOverRef.current = takeOver;
  });
  useEffect(() => {
    if (taking && !loading) takeOverRef.current();
  }, [taking, loading]);
  const take = () => {
    if (taking) return;
    if (ticket.draft?.delivery_address !== undefined && loading) setTaking(true);
    else takeOver();
  };
  return { take, taking, refusal };
}

const RESOLVE_LABEL = (
  <>
    <TickIcon />
    Erledigt
  </>
);

type MainAction = 'order' | 'take' | 'resolve';

function mainActionOf(ticket: CallbackTicketView): MainAction {
  if (ticket.order !== null) return 'order';
  return ticket.draft !== null ? 'take' : 'resolve';
}

function mainLabelOf(ticket: CallbackTicketView, taking: boolean): ReactNode {
  if (ticket.order !== null) return `Bestellung ${ticket.order.order_number} ansehen`;
  if (ticket.draft === null) return RESOLVE_LABEL;
  return taking ? 'Wird übernommen …' : 'In Annahme übernehmen';
}

// Ansehen der Bestellung geht immer, auch im Ausfall und wenn der Zettel schon erledigt ist.
function SheetActions({
  ticket,
  gone,
  taking,
  refusal,
  takeLock,
  resolveLock,
  offlineBy,
  onShowOrder,
  onTake,
  onResolve,
}: {
  readonly ticket: CallbackTicketView;
  readonly gone: boolean;
  readonly taking: boolean;
  readonly refusal: SheetSaid;
  // Sperren des Betreiber-Zugriffs, je Handlung; der Grund steht einmal direkt über dem, was gesperrt ist.
  readonly takeLock: string | null;
  readonly resolveLock: string | null;
  // Element mit dem Grund ohne Verbindung; mit Verbindung `undefined`.
  readonly offlineBy: string | undefined;
  readonly onShowOrder: CallbackSheetProps['onShowOrder'];
  readonly onTake: () => void;
  readonly onResolve: () => void;
}) {
  const lockId = useId();
  const { order } = ticket;
  if (gone && order === null) return null;
  const main = mainActionOf(ticket);
  const lockOf = (accessLock: string | null) => {
    const by = accessLock === null ? offlineBy : lockId;
    return by === undefined ? {} : ({ 'aria-disabled': true, 'aria-describedby': by } as const);
  };
  const mainLock = { order: null, take: takeLock, resolve: resolveLock }[main];
  const run = {
    order: () => {
      if (order !== null) onShowOrder(order);
    },
    take: onTake,
    resolve: onResolve,
  } as const;
  // Ein Knopf, dessen Aufgabe wechseln kann (das Gespräch bekam noch eine Bestellung): So bleibt sein Fokus stehen.
  const mainButton = (
    <button
      type="button"
      className="btn btn--primary btn--big"
      {...(main === 'order' ? {} : lockOf(mainLock))}
      aria-busy={taking || undefined}
      onClick={run[main]}
    >
      {mainLabelOf(ticket, taking)}
    </button>
  );
  const resolveButton =
    main === 'resolve' || gone ? null : (
      <div className="secondary">
        <button type="button" className="btn" {...lockOf(resolveLock)} onClick={onResolve}>
          {RESOLVE_LABEL}
        </button>
      </div>
    );
  return (
    <div className="sheet__actions">
      {refusal === null || gone ? null : (
        <p key={refusal.id} className="blocked" role="alert">
          {refusal.text}
        </p>
      )}
      {/* Beim Personal immer derselbe Aufbau, sonst entstünde der Knopf beim Wechsel seiner Aufgabe neu. */}
      {resolveLock === null ? (
        <>
          {mainButton}
          {resolveButton}
        </>
      ) : (
        <>
          {mainLock === null ? mainButton : null}
          {mainLock === null && resolveButton === null ? null : (
            <LockedHere why={resolveLock} id={lockId}>
              {mainLock === null ? null : mainButton}
              {resolveButton}
            </LockedHere>
          )}
        </>
      )}
    </div>
  );
}

export interface CallbackSheetProps {
  readonly ticket: CallbackTicketView;
  // Der Server nennt den Zettel nicht mehr offen.
  readonly gone: boolean;
  readonly nowMs: number;
  readonly timezone: string;
  readonly offline: boolean;
  // Welcher Ausfall es ist, für den Satz am gesperrten Knopf.
  readonly outageCause: OutageCause;
  readonly ordering: NewOrderApi;
  readonly onClose: () => void;
  readonly onSessionExpired: () => void;
  readonly onResolve: () => void;
  readonly onShowOrder: (order: NonNullable<CallbackTicketView['order']>) => void;
  // Übernommen wird mit den geladenen Orten; `null`, wenn es keine gibt. Die Rückgabe nennt, warum es nicht geht.
  readonly onTakeOver: (places: readonly DeliveryPlace[] | null) => string | null;
}

export function CallbackSheet({
  ticket,
  gone,
  nowMs,
  timezone,
  offline,
  outageCause,
  ordering,
  onClose,
  onSessionExpired,
  onResolve,
  onShowOrder,
  onTakeOver,
}: CallbackSheetProps) {
  const titleId = useId();
  const reasonId = useId();
  const whyId = useId();
  const sheetRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { menu, places, placesPending } = useOrderingData(ordering, offline, onSessionExpired);
  const [said, setSaid] = useState<SheetSaid>(null);

  useSheetHistory(true, onClose, undefined, 'orders');
  useSheetEscape(onClose, true);
  // Ein Neuladen der App schlösse das Blatt mitten im Anruf; die Adresse trägt es nicht.
  useWorkHold(true);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  // Verschwindet der fokussierte Knopf (jemand anders war schneller), bleibt der Fokus im Blatt.
  useEffect(() => {
    if (gone && sheetRef.current?.contains(document.activeElement) !== true) {
      headingRef.current?.focus();
    }
  }, [gone]);
  const { take, taking, refusal } = useTakeWhenPlacesKnown(
    ticket,
    places,
    placesPending,
    gone,
    offline,
    onTakeOver,
  );
  // Im Betreiber-Zugriff (ADR 0075) öffnet die Befugnis für Bestellungen das Übernehmen; erledigen darf den Zettel nur das
  // Restaurant. Die Sperre geht der Störung vor und steht bei den Knöpfen.
  const takeLock = useWriteLock('orders');
  const resolveLock = useWriteLock();
  const offlineMatters =
    resolveLock === null || (takeLock === null && mainActionOf(ticket) === 'take');
  const offlineWhy =
    offline && offlineMatters ? offlineText(ticket, resolveLock === null, outageCause) : null;
  const unlessBlocked = (lock: string | null, run: () => void) => () => {
    const why = lock ?? offlineWhy;
    if (why === null) run();
    else setSaid((last) => ({ id: (last?.id ?? 0) + 1, text: why }));
  };
  return (
    <>
      <div className="scrim" aria-hidden="true" onClick={onClose} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss */}
      <aside
        ref={sheetRef}
        className="sheet sheet--line sheet--call"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={reasonId}
        onKeyDown={keepFocusInside}
      >
        <SheetHeadRow>
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {ticketTitle(ticket.created_at, nowMs, timezone)}
          </h2>
          <button type="button" className="btn sheet__close" onClick={onClose}>
            Schließen
          </button>
        </SheetHeadRow>
        <SheetLiveNote headingRef={headingRef} />
        <p className="call__why" id={reasonId}>
          <b>{REASON_TEXT[ticket.reason]}</b>
          <span>{`wartet ${ageText(ticket.created_at, nowMs)}`}</span>
          {ticket.incomplete ? (
            <span className="visually-hidden">, Angaben unvollständig</span>
          ) : null}
        </p>
        {gone ? <GoneNote /> : null}
        {gone ? null : <BlockedLine why={offlineWhy} id={whyId} />}
        <PhoneBlock phone={ticket.callback_phone} />
        {ticket.incomplete ? <IncompleteNote /> : null}
        <TicketContent ticket={ticket} menu={menu} />
        <SheetActions
          ticket={ticket}
          gone={gone}
          taking={taking}
          refusal={refusal}
          takeLock={takeLock}
          resolveLock={resolveLock}
          offlineBy={offlineWhy === null ? undefined : whyId}
          onShowOrder={onShowOrder}
          onTake={unlessBlocked(takeLock, take)}
          onResolve={unlessBlocked(resolveLock, onResolve)}
        />
        {/* Die Ansagen stehen im Blatt: Was außerhalb von `aria-modal` liegt, hört ein Vorleser nicht. */}
        <p className="visually-hidden" role="status">
          {gone ? GONE_TEXT : offlineWhy}
        </p>
        <BlockedSaidRegion said={said === null ? null : { ...said, where: 'sheet' }} />
        <SheetPrintSaidRegion />
      </aside>
    </>
  );
}
