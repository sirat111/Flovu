import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { OwnerOffersResponse } from '@fluvo/schemas';
import type { OwnerOffersApi } from '../api/owner-offers';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { BackIcon } from '../icons';
import { withoutReload } from '../link-click';
import { Toast } from '../orders/Toast';
import { pathForOwnerView } from '../view-url';
import { OfferHolidaysSection } from './OfferHolidays';
import { OfferList } from './OfferList';
import { OfferSheetHost } from './OfferSheetHost';
import { LoadPanel, OffersNotes } from './OffersNotes';
import { LIST_KEY, PAGE_TITLE_KEY } from './offer-toggle-text';
import { useAnnouncer, useFocusRequest, useKeepFocusAboveToast } from './offers-page-hooks';
import { useOfferEditing } from './use-offer-editing';
import type { OfferMenuApi } from './use-offer-menu';
import { defaultWait, type Wait } from './use-offer-send';
import { BUSY_WHY, shownFailure, useOfferToggle } from './use-offer-toggle';
import { useOffersLoad } from './use-offers-load';
import { LOADING_WHY, useOffersRetry } from './use-offers-retry';
import './owner.css';
import './owner-offers.css';
import './owner-offer-sheet.css';

export type { OfferMenuApi } from './use-offer-menu';

// Tagespreis-Angebote des Inhabers (Prototyp inhaber-angebote, ADR 0065 Punkt 2): je Angebot eine Karte mit Name,
// Zustand als Wort, Preis groß, Tagen, Bestellarten und der Auswahl in Kurzform, dazu Ein- und Ausschalten, Anlegen,
// Ändern und Entfernen im Blatt. Alles, was dasteht, kommt vom Server; ob ein Angebot wirkt, sagt er (Regel 5), die
// Seite rechnet nichts nach. Pflege nur online (ADR 0013/0051); nach jeder Änderung lädt die Seite neu, auch nach einem
// unklaren Ausgang. Die Gerichte zur Auswahl kommen über die Lesewege der Speisekarte (Regel 9). Darunter die
// Feiertage, an denen Angebote mit „Feiertag“ zusätzlich gelten (ADR 0065, Variante B).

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

function blockedBy(connection: ConnectionStatus): string | null {
  if (connection === 'offline') return OFFLINE_WHY;
  return connection === 'degraded' ? DEGRADED_WHY : null;
}

// Steht ein Angebot mit Hinweis nicht in der Liste, ließ es sich nicht lesen.
function unreadableIdsOf(data: OwnerOffersResponse | null): string[] {
  if (data === null) return [];
  const listed = new Set(data.offers.map((offer) => offer.id));
  return [...new Set(data.incomplete.map((issue) => issue.offer_id))].filter(
    (id) => !listed.has(id),
  );
}

export function OwnerOffers({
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
  const { said, toast, announce, toastDone, lastSaidId } = useAnnouncer();
  // Was das Blatt zuletzt sagte, liest die Seite nach dem Schließen nicht noch einmal vor.
  const [quietUpTo, setQuietUpTo] = useState(0);
  const requestFocus = useFocusRequest(rootRef);
  const { busyId, failure, toggle, clearFailure, isToggling } = useOfferToggle({
    api,
    reload,
    announce,
    onSessionExpired: expired,
    requestFocus,
  });
  const { retrying, retry } = useOffersRetry({
    reload,
    announce,
    onStart: clearFailure,
    requestFocus,
  });
  const { menuState, loadMenu, pageNote, sheets, actions } = useOfferEditing({
    api,
    menuApi,
    wait,
    reload,
    announce,
    requestFocus,
    onSessionExpired: expired,
    clearFailure,
    onClosed: () => setQuietUpTo(lastSaidId()),
    isToggling,
  });
  const holidayInputs = { api, wait, reload, announce, requestFocus, onSessionExpired: expired };
  const toggling = busyId !== null;
  const retryControl = {
    retrying,
    why: retrying ? LOADING_WHY : toggling ? BUSY_WHY : null,
    onRetry: () => void retry(),
    onBlocked: announce,
  };
  const changeWhy = blockedBy(connection);
  const why = changeWhy ?? (toggling ? BUSY_WHY : retrying ? LOADING_WHY : null);
  const sheetOpen = sheets.sheet !== null;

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
    <div className="owner-page owner-offers-page" ref={rootRef}>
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
            Angebote
          </h1>
          <p className="page__sub">Fester Preis je Gericht an bestimmten Tagen</p>
        </div>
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
        <OfferHolidaysSection ids={ids} data={data} why={changeWhy} inputs={holidayInputs} />
      </main>
      <OfferSheetHost
        ids={ids}
        sheets={sheets}
        actions={actions}
        data={data}
        menuState={menuState}
        loadMenu={loadMenu}
        said={said}
        changeWhy={changeWhy}
        busyId={busyId}
        toggleFailure={shown}
        announce={announce}
        requestFocus={requestFocus}
        toggle={toggle}
      />
      {/* Außerhalb des Blatts spricht sie nur, solange keins offen ist: `aria-modal` schirmt sie sonst ab. */}
      <p className="visually-hidden" role="status">
        {said === null || sheetOpen || said.id <= quietUpTo ? null : (
          <span key={said.id}>{said.text}</span>
        )}
      </p>
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => toastDone(toast.id)} />
        </div>
      )}
    </div>
  );
}
