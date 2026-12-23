import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import type { OwnerOffersResponse } from '@fluvo/schemas';
import type { OwnerOffersApi } from '../api/owner-offers';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { BackIcon } from '../icons';
import { BlockedNoticeContext } from './blocked-notice';
import { withoutReload } from '../link-click';
import { Toast } from '../orders/Toast';
import { pathForOwnerView } from '../view-url';
import { useChangeLock } from './change-lock';
import { ComboList } from './ComboList';
import { ComboSheetHost } from './ComboSheetHost';
import { OfferHolidaysSection } from './OfferHolidays';
import { OfferList } from './OfferList';
import { OfferSheetHost } from './OfferSheetHost';
import { LoadPanel, OffersNotes } from './OffersNotes';
import { LIST_KEY, PAGE_TITLE_KEY } from './offer-toggle-text';
import {
  useAnnouncer,
  useFocusRequest,
  useKeepFocusAboveToast,
  type Said,
} from './offers-page-hooks';
import { useComboList, useComboSheet } from './use-combo-page';
import { useOfferEditing } from './use-offer-editing';
import type { OfferMenuApi } from './use-offer-menu';
import { defaultWait, type Wait } from './use-offer-send';
import { BUSY_WHY, shownFailure, useOfferToggle } from './use-offer-toggle';
import { useOffersLoad } from './use-offers-load';
import { LOADING_WHY, useOffersRetry } from './use-offers-retry';
import './owner.css';
import './owner-offers.css';
import './owner-offer-sheet.css';
import './owner-combos.css';

export type { OfferMenuApi } from './use-offer-menu';
import { PageAccessReason, PageAccessScope } from '../operator/write-lock';

// Tagespreis-Angebote des Inhabers (Prototyp inhaber-angebote, ADR 0065 Punkt 2): je Angebot eine Karte mit Name,
// Zustand als Wort, Preis groß, Tagen, Bestellarten und der Auswahl in Kurzform, dazu Ein- und Ausschalten, Anlegen,
// Ändern und Entfernen im Blatt. Alles, was dasteht, kommt vom Server; ob ein Angebot wirkt, sagt er (Regel 5), die
// Seite rechnet nichts nach. Pflege nur online (ADR 0013/0051); nach jeder Änderung lädt die Seite neu, auch nach einem
// unklaren Ausgang. Die Gerichte zur Auswahl kommen über die Lesewege der Speisekarte (Regel 9). Darunter die
// Kombis, die mehrere Gerichte zu einem Preis bündeln (ADR 0065, Nachtrag 2026-11-19), und die Feiertage, an denen
// Angebote mit „Feiertag“ zusätzlich gelten (ADR 0065, Variante B).

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';

export interface OwnerOffersProps {
  readonly api: OwnerOffersApi;
  readonly menuApi: OfferMenuApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „Stand von“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  // Wartezeit vor dem Wiederholen eines noch laufenden gleichen Auftrags; hereingereicht für Tests ohne Wartezeit.
  readonly wait?: Wait;
  readonly onSessionExpired: () => void;
  readonly onShowOverview?: () => void;
  // Blatt offen: Kopf und Leiste des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange?: (open: boolean) => void;
}

// Warum Angebote und Kombis bzw. die Feiertage gerade nicht zu ändern sind. Feiertage trägt nur der Inhaber ein: Sie
// fragen ohne Befugnis und bleiben im Betreiber-Zugriff gesperrt.
function useOffersLocks(connection: ConnectionStatus) {
  return {
    offersWhy: useChangeLock(connection, OFFLINE_WHY, DEGRADED_WHY, 'offers'),
    holidaysWhy: useChangeLock(connection, OFFLINE_WHY, DEGRADED_WHY),
  };
}

// Sperrgründe der Seite: Ändern (Betreiber-Zugriff, ohne Verbindung), Schalten und Erneut laden (solange eins davon
// läuft).
function pageWhys(changeWhy: string | null, toggling: boolean, retrying: boolean) {
  const busy = toggling ? BUSY_WHY : retrying ? LOADING_WHY : null;
  return {
    changeWhy,
    why: changeWhy ?? busy,
    retryWhy: retrying ? LOADING_WHY : toggling ? BUSY_WHY : null,
  };
}

function PageTitle({
  headingRef,
  onShowOverview,
}: {
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onShowOverview: (() => void) | undefined;
}) {
  return (
    <>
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
          Angebote
        </h1>
        <p className="page__sub">Tagespreise, Kombis und Feiertage</p>
      </div>
      <PageAccessReason />
    </>
  );
}

// Ansage und Meldung unten. Außerhalb des Blatts spricht die Seite nur, solange keins offen ist: `aria-modal` schirmt
// sie sonst ab.
function PageVoice({
  said,
  silent,
  toast,
  onToastDone,
}: {
  readonly said: Said | null;
  readonly silent: boolean;
  readonly toast: Said | null;
  readonly onToastDone: (id: number) => void;
}) {
  return (
    <>
      <p className="visually-hidden" role="status">
        {said === null || silent ? null : <span key={said.id}>{said.text}</span>}
      </p>
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => onToastDone(toast.id)} />
        </div>
      )}
    </>
  );
}

// Steht ein Angebot mit Hinweis nicht in der Liste, ließ es sich nicht lesen.
function unreadableIdsOf(data: OwnerOffersResponse | null): string[] {
  if (data === null) return [];
  const listed = new Set(data.offers.map((offer) => offer.id));
  return [...new Set(data.incomplete.map((issue) => issue.offer_id))].filter(
    (id) => !listed.has(id),
  );
}

// Im Betreiber-Zugriff (ADR 0075) ist die Seite mit der Befugnis `offers` offen, bis auf die Feiertage; sonst gesperrt.
export function OwnerOffers(props: OwnerOffersProps) {
  return (
    <PageAccessScope permission="offers">
      <OwnerOffersPage {...props} />
    </PageAccessScope>
  );
}

function OwnerOffersPage({
  api,
  menuApi,
  connection,
  timezone,
  now = () => new Date(),
  wait = defaultWait,
  onSessionExpired,
  onShowOverview,
  onSheetChange,
}: OwnerOffersProps) {
  const ids = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onSessionExpiredRef = useRef(onSessionExpired);
  const onSheetChangeRef = useRef(onSheetChange);
  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
    onSheetChangeRef.current = onSheetChange;
  });
  const expired = useCallback(() => onSessionExpiredRef.current(), []);
  const { load, reload } = useOffersLoad({ api, connection, now, onSessionExpired: expired });
  const { said, toast, announce, notice, toastDone, lastSaidId } = useAnnouncer();
  // Was das Blatt zuletzt sagte, liest die Seite nach dem Schließen nicht noch einmal vor.
  const [quietUpTo, setQuietUpTo] = useState(0);
  const requestFocus = useFocusRequest(rootRef);
  // Was fast jeder Teil der Seite braucht.
  const shared = { api, announce, requestFocus, onSessionExpired: expired };
  const { busyId, failure, toggle, clearFailure, isToggling } = useOfferToggle({
    ...shared,
    reload,
    listed: (offers, offerId) => offers.offers.some((offer) => offer.id === offerId),
  });
  const combos = useComboList({ ...shared, connection, now, offersToggling: isToggling });
  const { retrying, retry } = useOffersRetry({
    reload,
    announce,
    onStart: clearFailure,
    requestFocus,
  });
  const onClosed = () => setQuietUpTo(lastSaidId());
  const editingInputs = { ...shared, wait, clearFailure, onClosed, isToggling: combos.anyToggling };
  const { menuState, loadMenu, pageNote, sheets, actions } = useOfferEditing({
    ...editingInputs,
    menuApi,
    reload,
  });
  const menu = { menuState, loadMenu };
  const comboSheet = useComboSheet({ ...editingInputs, ...menu, connection, list: combos });
  const toggling = busyId !== null || combos.toggle.busyId !== null;
  const { offersWhy, holidaysWhy } = useOffersLocks(connection);
  const { changeWhy, why, retryWhy } = pageWhys(offersWhy, toggling, retrying);
  const retryControl = {
    retrying,
    why: retryWhy,
    onRetry: () => void retry(),
    onBlocked: announce,
  };
  // Was beide Blätter zum Ansagen und für den Fokus brauchen.
  const voice = { said, announce, lastSaidId, requestFocus };
  const sheetOpen = sheets.sheet !== null || comboSheet.editing.sheet !== null;

  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    onSheetChangeRef.current?.(sheetOpen);
  }, [sheetOpen]);

  useKeepFocusAboveToast(rootRef, toast?.id ?? null);

  const data = load.kind === 'ready' ? load.data : null;
  const shown = shownFailure(failure, load.kind === 'ready' ? load.version : null);
  const unreadableIds = unreadableIdsOf(data);

  return (
    <BlockedNoticeContext.Provider value={notice}>
      <div className="owner-page owner-offers-page" ref={rootRef}>
        <main className="page" inert={sheetOpen}>
          <PageTitle headingRef={headingRef} onShowOverview={onShowOverview} />
          <OffersNotes
            load={load}
            connection={connection}
            timezone={timezone}
            unreadable={unreadableIds.length}
            pageFailure={shown?.offerId === null ? shown.text : pageNote}
            retry={retryControl}
          />
          <LoadPanel load={load} connection={connection} retry={retryControl} />
          {data === null ? null : (
            <OfferList
              data={data}
              unreadable={unreadableIds.length}
              unreadableIds={unreadableIds}
              why={why}
              newWhy={changeWhy}
              busyId={busyId}
              failure={shown}
              headingId={`${ids}-offers`}
              headingFocusKey={LIST_KEY}
              onBlocked={announce}
              onToggle={(offer) => void toggle(offer)}
              onNew={sheets.openNew}
              onEdit={sheets.openEdit}
              onRemoveUnreadable={sheets.openUnreadable}
            />
          )}
          <ComboList
            headingId={`${ids}-combos`}
            list={combos}
            editing={comboSheet.editing}
            connection={connection}
            why={why}
            newWhy={changeWhy}
            onBlocked={announce}
          />
          <OfferHolidaysSection
            ids={ids}
            data={data}
            why={holidaysWhy}
            inputs={{ ...shared, wait, reload }}
          />
        </main>
        <OfferSheetHost
          ids={ids}
          sheets={sheets}
          actions={actions}
          data={data}
          menuState={menuState}
          loadMenu={loadMenu}
          {...voice}
          changeWhy={changeWhy}
          busyId={busyId}
          toggleFailure={shown}
          toggle={toggle}
        />
        <ComboSheetHost
          ids={`${ids}-combo`}
          list={combos}
          {...comboSheet}
          {...menu}
          {...voice}
          changeWhy={changeWhy}
        />
        <PageVoice
          said={said}
          silent={sheetOpen || (said !== null && said.id <= quietUpTo)}
          toast={toast}
          onToastDone={toastDone}
        />
      </div>
    </BlockedNoticeContext.Provider>
  );
}
