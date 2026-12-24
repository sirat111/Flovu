import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  isAwaitingPlace,
  MAX_ORDER_POSITIONS,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_QUANTITY,
  type OrderingMenuOption,
  type OrderTimeChoice,
  type OrderType,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, CreateRejectionCode, NewOrderApi } from '../api/new-order';
import type { PrintingStatusApi } from '../api/printing';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { OutageCauseProvider } from '../connectivity/outage-cause';
import { INVISIBLE_CHAR_TEXT } from '../orders/format';
import { toLoadFailure } from '../today/load-failure';
import type { MenuState } from './MenuPanel';
import { LIMIT_TEXT } from './limit-text';
import { usePositionSheet } from './use-position-sheet';
import { usePhoneSuggestion } from './use-remembered-customer';
import {
  CUSTOMER_FIELD_LABEL,
  PhoneField,
  fieldErrorText,
  type CustomerFieldErrors,
} from './CustomerFields';
import { ADDRESS_FIELD_LABEL, type AddressFieldErrors, type PlacesState } from './DeliveryFields';
import { OrderConfirmation } from './OrderConfirmation';
import { CustomerPanel } from './CustomerPanel';
import { customerEditsOf } from './customer-edits';
import { ticketLinesOf } from './ticket-lines';
import { createActionsOf } from './create-actions';
import {
  connectionReasonOf,
  createFactsOf,
  outageTextOf,
  PLACE_MISSING_TEXT,
  type MissingField,
} from './create-block';
import type { CreateSheet } from './CreateSheet';
import {
  DraftSheets,
  createSheetOf,
  sheetGroupOf,
  sheetTotalOf,
  type DraftSheet,
} from './DraftSheets';
import { PLACE_REJECTION_TEXT, TO_PICKUP_TEXT, placeSentence } from './delivery-format';
import { opensKeyboard } from './keyboard-open';
import { closedBlockText, closedDetailText, nextOpeningKnown } from './opening-text';
import { choiceBlockText } from './line-choices';
import { timeTextsOf, todayIn, whenOf } from './time-text';
import { useTicketCombos } from './use-ticket-combos';
import {
  changeQuantity,
  chooseWhen,
  hasContent,
  isLocked,
  openPieces,
  setOrderType,
  withListedPlace,
  setStep,
  shownPieceOf,
  addressFieldOfPath,
  openRejectionKey,
  type AddressErrorField,
  type CustomerField,
  type DraftStep,
  type DraftEdit,
  type DraftEditFailure,
  type DraftRejection,
  type LockReason,
  type OrderDraft,
} from './order-draft';
import { FIELD_OF_PATH, positionOfPath } from './rejection-paths';
import {
  fillTargetOf,
  useDraftFocusRefs,
  useFocusAfterOutcome,
  useFocusDispatcher,
  useLineFocusAfterPreview,
  useNoticeFocus,
  useRefocusAfterLoss,
  type FocusTarget,
} from './use-draft-focus';
import { useClosedRecheck, useDraftAccess } from './use-draft-access';
import { useCreateOrder } from './use-create-order';
import {
  useItemsStepState,
  useMenuEntries,
  useRevealAfterRender,
  useSearchAnswer,
} from './use-items-step';
import { ItemsStep } from './ItemsStep';
import { useManualTotal } from './use-manual-total';
import { useSheetHistory } from './use-sheet-history';
import { OrderTicket, matchingServerLines } from './OrderTicket';
import { createPreviewMemo, useOrderPreview, type PreviewMemo } from './use-order-preview';
import { SEARCH_OFFLINE_TEXT } from './announcements';
import { AnnouncementRegions } from './AnnouncementRegions';
import { DraftNotes } from './DraftNotes';
import { EntryTop } from './EntryTop';
import { DraftActions } from './DraftActions';
import {
  useAnnouncer,
  useClosedAnnouncement,
  useDeliveryStatusAnnouncement,
  useMenuAnnouncement,
  usePlaceCheckAnnouncement,
  usePlacesFailedAnnouncement,
  useSumAnnouncement,
} from './use-draft-announcements';

// Seite „Neue Bestellung“, Schritt „Artikel“ (Prototyp annahme-bestellung): links Bestellart und Karte,
// rechts der Bestellzettel. Der Entwurf gehört dem Aufrufer (`draft`/`onDraftChange`), damit er einen
// Wechsel der Ansicht übersteht. Die Karte lädt die Seite beim Öffnen; die Vorschau des Servers rechnet
// nach einer Tipp-Pause. Ansagen laufen über drei Live-Regionen, die von Anfang an im Baum stehen: eine
// für Handgriffe (aufgenommen, Menge, entfernt, Grenze), eine für den Stand der Karte (lädt, Fehler) und
// eine für den Stand der Summe (nie mit Betrag, nur wenn er sich gegenüber der letzten Ansage ändert).
// Nach dem Entfernen steht der Fokus auf der Mengenwahl der Nachbarzeile, bei leerem Zettel auf dessen
// Überschrift; nach „Summe erneut berechnen“ ebenfalls auf der Überschrift des Zettels (der Knopf
// verschwindet). Über der Karte steht das Suchfeld (`ItemSearch`): mit Begriff zeigt die Seite die
// Treffer des Servers statt der Kategorien, je Treffer die Größen aus der geladenen Karte; nach dem
// Aufnehmen aus den Treffern steht der Fokus wieder im Feld mit markiertem Begriff. Eine Position antippen
// öffnet das Positionsblatt (Extras der Größe, Notiz); beim Schließen werden gleiche Positionen
// zusammengefasst, der Fokus geht zurück auf die Position. Außerhalb der Öffnungszeit steht bei den
// Hinweisen der Seite, wann wieder geöffnet wird (Uhrzeit des Servers, Zeitzone des Restaurants), und
// „Bestellung anlegen“ ist mit Grund gesperrt (ADR 0040, Nachtrag 2026-11-03); auf dem leeren Zettel ist
// das noch nicht bekannt, weil keine Vorschau hinausgeht. Kein Inhalt, auch kein Suchbegriff, geht in
// Adresse, Konsole oder Browser-Speicher (Regel 8).

export { LIMIT_TEXT };

// Meldung an den Adressfeldern: nach einem Versuch anzulegen am leeren Ort; nach einer Ablehnung am
// Ort, wenn sie am Ort hing, sonst je beanstandetem Pfad, nie mit einem Wert.
function addressErrorsOf(
  rejection: DraftRejection | null,
  placeMissing: boolean,
): AddressFieldErrors {
  const errors: Partial<Record<AddressErrorField, string>> = {};
  if (placeMissing) errors.place = PLACE_MISSING_TEXT;
  if (rejection === null) return errors;
  if (rejection.error === 'outside_delivery_area' || rejection.error === 'delivery_unavailable') {
    errors.place = placeSentence(rejection.error);
  }
  for (const path of rejection.paths) {
    const field = addressFieldOfPath(path);
    if (field === undefined) continue;
    errors[field] =
      field === 'place' ? 'So nicht möglich. Eine Zone aus der Liste wählen.' : INVISIBLE_CHAR_TEXT;
  }
  return errors;
}

// Grund einer sicheren Ablehnung, mit nächstem Schritt; vollständig je Code. Nie ein Wert aus der
// Eingabe (Regel 8) — nur Feldname oder Nummer der Position.
// `withPaper`: im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier und ohne die Ausnahmen einer Person.
function rejectionReason(
  rejection: DraftRejection | null,
  preorder: boolean,
  withPaper: boolean,
  exceptions: boolean,
): string | null {
  if (rejection === null) return null;
  switch (rejection.error) {
    case 'item_unavailable':
      return 'eine Position ist momentan aus. Entfernen oder ersetzen, dann erneut anlegen.';
    case 'not_found':
      return 'eine Position steht nicht mehr auf der Karte. Entfernen, dann erneut anlegen.';
    case 'price_missing':
      return 'eine Position oder ein Extra dieser Position hat keinen Preis auf der Karte. Entfernen oder den Inhaber fragen.';
    case 'invalid_input': {
      const path = rejection.paths[0];
      const field = path === undefined ? undefined : FIELD_OF_PATH.get(path);
      if (field !== undefined) {
        const label = CUSTOMER_FIELD_LABEL[field];
        return `${label} ist so nicht möglich. ${label} prüfen, dann erneut anlegen.`;
      }
      const addressField = path === undefined ? undefined : addressFieldOfPath(path);
      if (addressField !== undefined) {
        const label = ADDRESS_FIELD_LABEL[addressField];
        return addressField === 'place'
          ? `${label} ist so nicht möglich. ${label} prüfen, dann erneut anlegen.`
          : `${label} ist so nicht möglich. Feld leeren und neu tippen, dann erneut anlegen.`;
      }
      const position = path === undefined ? null : positionOfPath(path);
      if (position !== null) {
        return `Position ${position + 1} ist so nicht möglich. Menge prüfen, dann erneut anlegen.`;
      }
      return 'eine Angabe ist so nicht möglich. Angaben prüfen, dann erneut anlegen.';
    }
    case 'closed':
      return preorder
        ? 'zur Wunschzeit hat das Restaurant geschlossen. Datum oder Uhrzeit ändern, dann erneut anlegen.'
        : `das Restaurant hat gerade geschlossen. ${withPaper ? 'Auf Papier aufnehmen oder später' : 'Später'} erneut anlegen.`;
    case 'requested_time_past':
      return 'die Wunschzeit ist schon vorbei. Datum oder Uhrzeit ändern, dann erneut anlegen.';
    case 'day_closed':
      return preorder
        ? 'der Tag der Wunschzeit ist schon abgeschlossen. Datum oder Uhrzeit ändern, dann erneut anlegen.'
        : `der Tag ist schon abgeschlossen. ${withPaper ? 'Auf Papier aufnehmen und beim' : 'Beim'} Inhaber melden.`;
    case 'below_minimum_order':
      return `unter dem Mindestbestellwert. Artikel ergänzen${exceptions ? ' oder als Ausnahme anlegen' : ', dann erneut anlegen'}.`;
    case 'outside_delivery_area':
      return `${PLACE_REJECTION_TEXT.outside_delivery_area.inSentence}. ${TO_PICKUP_TEXT}`;
    case 'delivery_unavailable':
      return `${PLACE_REJECTION_TEXT.delivery_unavailable.inSentence}. ${TO_PICKUP_TEXT}`;
    case 'manual_total_exceeds_limit':
      return 'der Gesamtpreis ist zu hoch. Betrag prüfen, dann erneut anlegen.';
    // Die Annahme von Hand schickt keine erwartete Summe (ADR 0070); kommt der Code doch an, hat sich die Summe geändert.
    case 'total_changed':
      return 'die Summe hat sich geändert. Summe prüfen, dann erneut anlegen.';
    // Die Seite sperrt das Anlegen ohne Wahl schon vorher; kommt es doch an, sagt es dasselbe (ADR 0055).
    case 'choice_missing':
      return 'bei einer Position fehlt die Wahl. Position antippen und wählen.';
    case 'choice_conflict':
      return 'bei einer Position sind zwei Wahlen aus einer Gruppe. Position antippen und eine wählen.';
    // Eine gewählte Kombi passt nicht (ADR 0065 Punkt 6); den Grund nennt die Gruppe am Zettel.
    case 'combo_not_allowed':
    case 'combo_not_found':
    case 'combo_not_valid_today':
    case 'combo_wrong_order_type':
    case 'combo_position_unknown':
    case 'combo_position_carried':
    case 'combo_position_conflict':
    case 'combo_position_not_single':
    case 'combo_mismatch':
    case 'combo_not_cheaper':
    case 'combo_over_limit':
      return 'die gewählte Kombi gilt so nicht. Anpassen oder „Kombi lösen“, dann erneut anlegen.';
    case 'forbidden_origin':
      return 'die Anfrage kam nicht von dieser Seite. Seite neu laden, dann erneut anlegen.';
    case 'forbidden':
      return 'das darfst du nicht.';
    case 'unknown':
      return `der Server hat die Anfrage abgelehnt. Erneut anlegen; hilft das nicht, ${withPaper ? 'auf Papier aufnehmen' : 'beim Inhaber melden'}.`;
    default: {
      const unknown: never = rejection.error;
      return unknown;
    }
  }
}

// Meldung am Feld für jeden beanstandeten Kundenpfad.
function fieldErrorsOf(rejection: DraftRejection | null): CustomerFieldErrors {
  if (rejection === null) return {};
  const errors: Partial<Record<CustomerField, string>> = {};
  for (const path of rejection.paths) {
    const field = FIELD_OF_PATH.get(path);
    if (field !== undefined) {
      // Unzulässiges Zeichen statt zu langer Eingabe: die Längenmeldung führte hier in die Irre.
      errors[field] = rejection.formatPaths?.includes(path)
        ? INVISIBLE_CHAR_TEXT
        : fieldErrorText(field);
    }
  }
  return errors;
}

export { SEARCH_OFFLINE_TEXT };

export {
  entriesByVariant,
  hitStateText,
  itemsById,
  type ItemOnMenu,
  type MenuEntry,
} from './menu-entries';

export { extrasOf, lineLabel, removalsOf } from './ticket-lines';

const SHEET_LOST_TEXT = 'Die Position steht nicht mehr auf dem Zettel.';
const SHEET_WITHOUT_MENU_TEXT = 'Extras und Notiz erst, wenn die Karte geladen ist.';

export function useMenu(api: NewOrderApi, onSessionExpired: () => void) {
  const [state, setState] = useState<MenuState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  useEffect(() => {
    let current = true;
    void (async () => {
      let next: MenuState;
      try {
        const result = await api.getMenu();
        if (result.status === 'ok') next = { kind: 'ready', menu: result.menu };
        else if (result.status === 'session_expired') next = { kind: 'expired' };
        else next = { kind: 'failed', failure: toLoadFailure(result.status) };
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, gilt die Karte als nicht geladen.
        next = { kind: 'failed', failure: 'error' };
      }
      if (!current) return;
      if (next.kind === 'expired') onExpiredRef.current();
      setState(next);
    })();
    return () => {
      current = false;
    };
  }, [api, attempt]);

  const retry = () => {
    setState({ kind: 'loading' });
    setAttempt((n) => n + 1);
  };
  return { state, retry };
}

// Orte des Liefergebiets, einmal je Seite geladen (wie die Karte); ohne Orte keine Ortswahl.
export function usePlaces(api: NewOrderApi, onSessionExpired: () => void) {
  const [state, setState] = useState<PlacesState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  useEffect(() => {
    let current = true;
    void (async () => {
      let next: PlacesState;
      try {
        const result = await api.getDeliveryPlaces();
        if (result.status === 'ok') {
          next = { kind: 'ready', places: result.places, incompleteCount: result.incompleteCount };
        } else if (result.status === 'session_expired') next = { kind: 'expired' };
        else next = { kind: 'failed', failure: toLoadFailure(result.status) };
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, gelten die Orte als nicht geladen.
        next = { kind: 'failed', failure: 'error' };
      }
      if (!current) return;
      if (next.kind === 'expired') onExpiredRef.current();
      setState(next);
    })();
    return () => {
      current = false;
    };
  }, [api, attempt]);

  const retry = useCallback(() => {
    setState({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  return useMemo(() => ({ state, retry }), [state, retry]);
}

// Leerer Zettel im Schritt „Artikel“ (Prototyp).
const EMPTY_ITEMS_TEXT = 'Noch leer. Artikel per Nummer oder Name suchen und die Größe antippen.';

// Bis 760 px rückt die Rufnummer unter Bestellart und Schritte, über die Karte (Prototyp `placePhone`).
const NARROW_QUERY = '(max-width: 760px)';

function useNarrow(): boolean {
  const query = typeof window.matchMedia === 'function' ? window.matchMedia(NARROW_QUERY) : null;
  const [narrow, setNarrow] = useState(query?.matches ?? false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(list.matches);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

// Seite „Neue Bestellung“: Hauptüberschrift, Karte (einmal geladen) und die gemerkten Vorschauen; darunter
// die angezeigte Eingabe, je Eingabe neu eingehängt (`key`). So trägt nichts — Ansagen, Blatt, Fokusziel,
// Summe der Bestätigung — von einer Eingabe in die nächste. Die Hauptüberschrift bekommt den Fokus nur
// beim Wechsel der Ansicht (setzt die Hülle), nicht beim Wechsel der Eingabe.
export function NewOrderPage({ headingRef, now = Date.now, ...props }: NewOrderPageProps) {
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const loaded = useMenu(props.api, props.onSessionExpired);
  const places = usePlaces(props.api, props.onSessionExpired);
  // Ein Zwischenspeicher, kein Zustand zum Zeichnen: er wird nur gelesen, wenn eine Eingabe einhängt. Die
  // Uhr gilt ab dem ersten Zeichnen (sie wechselt nicht).
  const [previewMemo] = useState<PreviewMemo>(() => createPreviewMemo(now));
  // Lädt die Karte neu, können Preise anders sein: gemerkte Vorschauen gelten dann nicht mehr. Lädt sie
  // nach der Rückkehr von selbst neu, bleibt das Laden still (`quietLoading`): den Wechsel sagt die Hülle
  // an; wer selbst neu lädt, hört „Karte wird geladen“.
  const { retry: reloadMenu } = loaded;
  const [quietLoading, setQuietLoading] = useState(false);
  const menu = useMemo(() => {
    const reload = (quiet: boolean) => {
      setQuietLoading(quiet);
      previewMemo.entries.clear();
      reloadMenu();
    };
    return {
      state: loaded.state,
      quietLoading,
      retry: () => reload(false),
      retryQuietly: () => reload(true),
    };
  }, [loaded.state, quietLoading, reloadMenu, previewMemo]);
  // Nach der Rückkehr laden Karte und Ortsliste einmal von selbst neu, wenn sie gescheitert sind (offline
  // steht dort kein Knopf zum Neuladen).
  const offline = isOffline(props.connection ?? 'online');
  const wasOfflineRef = useRef(offline);
  const menuRef = useRef(menu);
  const placesRef = useRef(places);
  useLayoutEffect(() => {
    menuRef.current = menu;
    placesRef.current = places;
  });
  useEffect(() => {
    const wasOffline = wasOfflineRef.current;
    wasOfflineRef.current = offline;
    if (!wasOffline || offline) return;
    if (menuRef.current.state.kind === 'failed') menuRef.current.retryQuietly();
    if (placesRef.current.state.kind === 'failed') placesRef.current.retry();
  }, [offline]);
  return (
    <>
      <h1 ref={headingRef ?? ownHeadingRef} tabIndex={-1} className="visually-hidden">
        Neue Bestellung
      </h1>
      <OutageCauseProvider connection={props.connection ?? 'online'}>
        <DraftPage
          key={props.draft.id}
          {...props}
          now={now}
          menu={menu}
          places={places}
          previewMemo={previewMemo}
        />
      </OutageCauseProvider>
    </>
  );
}

interface DraftPageProps extends Omit<NewOrderPageProps, 'headingRef' | 'now'> {
  readonly now: () => number;
  readonly menu: {
    readonly state: MenuState;
    // Lädt die Karte gerade still neu (nach der Rückkehr): dann kein „Karte wird geladen“.
    readonly quietLoading: boolean;
    readonly retry: () => void;
  };
  readonly places: { readonly state: PlacesState; readonly retry: () => void };
  readonly previewMemo: PreviewMemo;
}

export interface NewOrderPageProps {
  readonly api: NewOrderApi;
  readonly draft: OrderDraft;
  // Eingabe auf der Seite: gilt nur, wenn der Entwurf beim Aufrufer noch `expected` ist (`true`).
  readonly onDraftChange: (expected: OrderDraft, next: OrderDraft) => boolean;
  // Senden beginnen: `true` nur, wenn der Entwurf beim Aufrufer noch `expected` war.
  readonly onBeginSend: (id: string, expected: OrderDraft, sending: OrderDraft) => boolean;
  // Ergebnis einer Anfrage: auf den dann aktuellen Stand des Entwurfs mit dieser ID angewandt.
  readonly onDraftUpdate: (id: string, change: (draft: OrderDraft) => OrderDraft) => void;
  readonly onSessionExpired: () => void;
  // Nach dem Anlegen: Eingabe schließen und eine neue beginnen.
  readonly onNewOrder: () => void;
  // Zur Übersicht; eine angelegte Eingabe ist damit erledigt, eine gesperrte bleibt stehen.
  readonly onShowOverview: () => void;
  // Eingabe verwerfen (eine leere sofort, sonst nach Rückfrage).
  readonly onDiscard: () => void;
  // Ein Blatt ist offen: die Hülle macht Kopf und Leiste inert.
  readonly onCoverChange?: ((covered: boolean) => void) | undefined;
  // Über „… öffnen“ der Hülle geöffnet: Fokus auf den Hinweis im Zettel statt auf die Hauptüberschrift.
  readonly focusNotice?: boolean;
  readonly onNoticeFocused?: () => void;
  // Tipp-Pause vor der Vorschau; hereingereicht, damit Tests ohne echte Wartezeit prüfen.
  readonly previewDelayMs?: number;
  // Tipp-Pause vor der Artikelsuche; hereingereicht wie die der Vorschau.
  readonly searchDelayMs?: number;
  // Tipp-Pause vor der Suche nach einem gemerkten Kunden; hereingereicht wie die der Vorschau.
  readonly customerSearchDelayMs?: number;
  // Suchfeld für die Hülle: nach „+ Neue Bestellung“ setzt sie den Fokus hinein.
  readonly searchFieldRef?: RefObject<HTMLInputElement | null>;
  // Uhr für das Alter gemerkter Vorschauen und den Tag der Öffnung (Millisekunden); hereingereicht, damit
  // Tests sie stellen.
  readonly now?: () => number;
  // Zeitzone des Restaurants, für die Uhrzeit der Öffnung.
  readonly timezone: string;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  // Verbindungszustand der App; ohne Angabe online.
  readonly connection?: ConnectionStatus;
  // Die Eingabe war während einer Störung offen (die App merkt es sich je Eingabe).
  readonly openDuringOutage?: boolean;
  // Druckzustand für den Satz zum Bon in der Bestätigung; ohne Angabe behauptet sie nichts zum Druck.
  readonly printingApi?: PrintingStatusApi | undefined;
}

function DraftPage({
  api,
  draft,
  onDraftChange,
  onBeginSend,
  onDraftUpdate,
  onSessionExpired,
  onNewOrder,
  onShowOverview,
  onDiscard,
  onCoverChange,
  focusNotice = false,
  onNoticeFocused,
  previewDelayMs,
  searchDelayMs,
  customerSearchDelayMs,
  searchFieldRef,
  menu,
  places,
  previewMemo,
  now,
  timezone,
  connection = 'online',
  openDuringOutage = false,
  printingApi,
}: DraftPageProps) {
  const offline = isOffline(connection);
  const { withPaper, remembersCustomers, exceptionsAllowed, exceptionsLock } = useDraftAccess();
  const connectionReason = connectionReasonOf(connection, withPaper);
  const menuHeadingId = useId();
  const createWhyId = useId();
  const nextWhyId = useId();
  const outageId = useId();
  const { said, setSaid, say } = useAnnouncer();
  const { armPlaceCheck, onRequest: announcePlaceCheck } = usePlaceCheckAnnouncement(setSaid);
  const preview = useOrderPreview(
    api,
    draft,
    onSessionExpired,
    previewDelayMs,
    previewMemo,
    announcePlaceCheck,
    offline,
  );
  // Geschlossen laut Server. Nachgeführt während des Zeichnens (abgeleiteter Zustand), wie die Ansagen unten.
  const [opening, setOpening] = useState(() => nextOpeningKnown(null, preview.state));
  const nextOpening = nextOpeningKnown(opening, preview.state);
  if (nextOpening !== opening) setOpening(nextOpening);
  const closedNow = nextOpening !== null;
  const when = whenOf(draft.time, closedNow);
  // Bei geschlossenem Restaurant geht nur die Vorbestellung: Eine Dauer sperrt, eine Wunschzeit prüft der Server.
  const closedReason =
    nextOpening === null || when === 'preorder'
      ? null
      : closedBlockText(nextOpening.reopensAt, timezone, now());
  const today = todayIn(now(), timezone);
  useClosedAnnouncement(nextOpening, connection, timezone, now, setSaid);
  const { retry: retryPreview } = preview;
  const recheckClosed = useClosedRecheck(preview.state, retryPreview, now);
  // Angelegt, während diese Eingabe zu sehen war (oder über „… öffnen“ hierher): dann bekommt die
  // Bestätigung den Fokus. Beim bloßen Umschalten auf eine angelegte Eingabe bleibt er am Umschalter.
  const [createdHere] = useState(draft.submission.kind !== 'created');
  const draftFocus = useDraftFocusRefs(searchFieldRef);
  const { ticketHeadingRef, rootRef, tabRefs, phoneRef, placeRef, requestFocus } = draftFocus;
  const tabIds = { items: useId(), customer: useId() };
  const panelId = useId();
  const tabWhyId = useId();
  const narrow = useNarrow();
  // Nach dem ersten Versuch, ohne Ort anzulegen, steht die Meldung am Ort.
  const [addressTried, setAddressTried] = useState(false);
  const [sheet, setSheet] = useState<DraftSheet>(null);
  const itemsState = useItemsStepState(api, offline, onSessionExpired, searchDelayMs);
  useRefocusAfterLoss(draftFocus, offline);
  useRevealAfterRender(rootRef, itemsState);
  const sheetOpen = sheet !== null;
  // Grenze sichtbar am Zettel, bis zur nächsten gelungenen Änderung.
  const [notice, setNotice] = useState<string | null>(null);
  const sumText = useSumAnnouncement(draft.orderType === 'delivery', connection, preview.state);
  const forgetStatus = useDeliveryStatusAnnouncement(
    draft.orderType,
    nextOpening,
    preview,
    connection,
    setSaid,
  );

  const outcomeKey = outcomeKeyOf(draft);
  // Eine Sperre, die beim Einhängen schon bestand, ist bekannt: ihr Hinweis steht sichtbar, aber nicht in
  // der Alarm-Region (sonst läse ein Vorleser ihn beim Öffnen des Entwurfs sofort vor). Die Region
  // bleibt eingehängt, damit ein neuer Stand angesagt wird.
  const [lockKeyAtMount] = useState(() => (draft.submission.kind === 'locked' ? outcomeKey : null));
  // Vor dem Effekt, der den Fokus setzt, damit er das Ziel des Ausgangs im selben Durchgang anwendet.
  useFocusAfterOutcome(draftFocus, outcomeKey, draft, when);

  useFocusDispatcher(draftFocus);

  useLineFocusAfterPreview(draftFocus, preview.state, draft.lines);

  useNoticeFocus(draftFocus, focusNotice, onNoticeFocused);

  // Offenes Blatt: Kopf und Leiste der Hülle inert; beim Aushängen wieder frei.
  const onCoverRef = useRef(onCoverChange);
  useEffect(() => {
    onCoverRef.current = onCoverChange;
  }, [onCoverChange]);
  useEffect(() => {
    onCoverRef.current?.(sheetOpen);
  }, [sheetOpen]);
  useEffect(() => () => onCoverRef.current?.(false), []);

  // Geschlossen und noch nichts gewählt: Die Vorbestellung ist vorgewählt, das Datum steht auf heute. Über den
  // Entwurf, damit die Vorschau schon nach der Wunschzeit fragt.
  useEffect(() => {
    if (!closedNow || draft.time.when !== null) return;
    const edit = chooseWhen(draft, 'preorder', today);
    if (edit.ok) onDraftChange(draft, edit.draft);
  }, [closedNow, draft, today, onDraftChange]);

  // Neu geladene Zonen: Der Entwurf übernimmt Name und PLZ seiner Zone (gleiche ID), damit Anzeige und Sendung
  // übereinstimmen.
  const listedPlaces = places.state.kind === 'ready' ? places.state.places : null;
  useEffect(() => {
    if (listedPlaces === null) return;
    const next = withListedPlace(draft, listedPlaces);
    if (next !== draft) onDraftChange(draft, next);
  }, [listedPlaces, draft, onDraftChange]);

  const sendDraft = useCreateOrder(api, draft, {
    onBeginSend,
    onDraftUpdate,
    onSessionExpired,
    connection,
    exceptionsAllowed,
  });

  const { entries, menuItems } = useMenuEntries(menu.state, draft, onDraftChange);

  const searchAnswer = useSearchAnswer(itemsState, setSaid);
  // Einmal abgeleitet: Zeilen der Rechnung nur, wenn sie zum Zettel passen — für Namen und Beträge.
  const serverLines = matchingServerLines(preview.state, draft);
  const { labelOf, lines } = ticketLinesOf(draft, entries, serverLines, menu.state);
  const comboFacts = { draft, preview, serverLines, entries, when, today, sheetOpen };
  const combos = useTicketCombos(comboFacts, { onDraftChange, setSaid, focus: draftFocus });

  const apply = (edit: DraftEdit): OrderDraft | null => {
    if (!edit.ok) {
      setNotice(LIMIT_TEXT[edit.reason]);
      say(LIMIT_TEXT[edit.reason]);
      return null;
    }
    // Ohne Wirkung (der Entwurf hat sich inzwischen geändert): keine Ansage, die etwas behauptet.
    if (!onDraftChange(draft, edit.draft)) return null;
    setNotice(null);
    return edit.draft;
  };

  // --- Positionsblatt ---

  const openLine = (lineId: string) => {
    const line = draft.lines.find((candidate) => candidate.lineId === lineId);
    if (line === undefined) return;
    if (entries.get(line.variantId) === undefined) {
      say(SHEET_WITHOUT_MENU_TEXT);
      return;
    }
    const opening = openPieces(draft, lineId);
    if (!opening.ok) {
      say(LIMIT_TEXT[opening.reason]);
      return;
    }
    // Ein Hinweis von vorher am Zettel steht sonst auch im Blatt, als gehörte er zu den Stücken.
    setNotice(null);
    setSheet({ pieces: opening.group });
  };

  const sheetGroup = sheetGroupOf(sheet);
  // Das gezeigte Stück: das gewählte, bei „Alle“ das erste.
  const sheetLine = sheetGroup === null ? undefined : shownPieceOf(sheetGroup);
  const sheetEntry = sheetLine === undefined ? undefined : entries.get(sheetLine.variantId);
  // Position weg oder Karte neu geladen ohne sie: das Blatt schließt (abgeleiteter Zustand); danach Fokus
  // auf den Zettel und eine Ansage.
  const [sheetLost, setSheetLost] = useState(0);
  if (
    sheetGroup !== null &&
    (sheetEntry === undefined || !draft.lines.some((line) => line.itemId === sheetGroup.itemId))
  ) {
    setSheet(null);
    setSheetLost((count) => count + 1);
    say(SHEET_LOST_TEXT);
  }
  useEffect(() => {
    if (sheetLost > 0) ticketHeadingRef.current?.focus();
    // `ticketHeadingRef` stammt aus `useDraftFocusRefs` und bleibt für die Lebensdauer der Seite derselbe.
  }, [sheetLost, ticketHeadingRef]);

  const positionSheet = usePositionSheet({
    draft,
    group: sheetGroup,
    item: sheetEntry?.item,
    onDraftChange,
    onGroupChange: (next) => setSheet({ pieces: next }),
    onClosed: (focus) => {
      setSheet(null);
      requestFocus(focus);
    },
    say,
    setNotice,
    limitText: (reason) => LIMIT_TEXT[reason],
    labelOf,
  });

  const sheetTotal = sheetTotalOf(sheet);
  const manualTotal = useManualTotal({
    draft,
    preview: preview.state,
    offline,
    lockedWhy: exceptionsLock,
    applyEdit: apply,
    say,
    onOpen: (facts) => setSheet({ total: facts }),
    onClose: (focus) => {
      setSheet(null);
      requestFocus(focus);
    },
  });

  // Nach „Zurück zum Ausfüllen“ nennt jedes leere Feld den Grund, bis es ausgefüllt ist (Prototyp
  // `backToFill`, `warned`); der Fokus steht im ersten.
  const [warned, setWarned] = useState(false);
  const backToFill = ({ field }: MissingField) => {
    setWarned(true);
    requestFocus(fillTargetOf(field));
  };
  // Ohne Wirkung schließen (Escape, Schleier, Zurück-Geste): mit unterschrittenem Mindestwert zurück auf
  // „Bestellung anlegen“, sonst wie „Zurück zum Ausfüllen“.
  const dismissCreateSheet = (shown: CreateSheet) => {
    const first = shown.missing[0];
    if (shown.belowMinimum || first === undefined) requestFocus('create');
    else backToFill(first);
  };

  // Zurück-Geste des Geräts (Prototyp): schließt zuerst das offene Blatt, ohne Wirkung — die Rückfrage
  // vor dem Anlegen legt nie an (ADR 0043), die vor dem Verwerfen verwirft nie. Der Fokus geht wie bei
  // Escape bzw. „Weiter aufnehmen“: ins erste fehlende Feld, sonst auf den Knopf, der das Blatt öffnete.
  const closeSheetByBack = () => {
    if (sheetGroup !== null) {
      positionSheet.onDone();
      return;
    }
    if (sheetTotal !== null) {
      manualTotal.dismiss();
      return;
    }
    setSheet(null);
    if (sheet === 'discard') {
      requestFocus(draft.submission.kind === 'editing' ? 'discard' : 'retry');
      return;
    }
    const createSheet = createSheetOf(sheet);
    if (createSheet !== null) {
      dismissCreateSheet(createSheet);
      return;
    }
    requestFocus('create');
  };
  useSheetHistory(sheet !== null, closeSheetByBack);

  const change = (lineId: string, delta: 1 | -1) => {
    const index = draft.lines.findIndex((line) => line.lineId === lineId);
    const label = labelOf(index);
    const next = apply(changeQuantity(draft, lineId, delta));
    if (next === null) return;
    const after = next.lines.find((line) => line.lineId === lineId);
    if (after !== undefined) {
      say(`${label}: ${after.quantity}`);
      return;
    }
    // Entfernt: Fokus auf die Nachbarzeile (folgende, sonst vorige), bei leerem Zettel auf die Überschrift.
    // Hält ein Eingabefeld den Fokus, bleibt er dort: die Tastatur bleibt offen.
    say(`${label} entfernt`);
    const active = document.activeElement;
    if (active !== null && opensKeyboard(active)) return;
    const neighbour = next.lines[index] ?? next.lines[index - 1];
    requestFocus(neighbour === undefined ? 'ticket' : { line: neighbour.lineId });
  };

  const { submission } = draft;
  const locked = isLocked(draft);
  // Eine offene Pflicht-Auswahl sperrt „Weiter“ und das Anlegen (ADR 0055).
  const choiceBlock = choiceBlockText(draft.lines, (line) => entries.get(line.variantId)?.item);
  // Ein abgeschickter Entwurf steht immer im Schritt „Kunde“: dort stehen Hinweis und „Erneut versuchen“.
  const step: DraftStep = submission.kind === 'editing' ? draft.step : 'customer';
  // Bei Lieferung umfasst Schritt 2 auch Adresse und Ort.
  const delivery = draft.orderType === 'delivery';

  // Ein Reiter ist gesperrt, solange der Entwurf abgeschickt ist; „Kunde“ auch, solange eine Wahl offen ist (ADR 0055).
  const tabBlocked = (candidate: DraftStep): boolean =>
    candidate !== step && (locked || (candidate === 'customer' && choiceBlock !== null));

  const goToStep = (next: DraftStep, focus: FocusTarget) => {
    if (next === step) return;
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    if (next === 'customer' && choiceBlock !== null) {
      say(choiceBlock);
      return;
    }
    if (onDraftChange(draft, setStep(draft, next))) requestFocus(focus);
  };

  // Reiter-Muster (Prototyp annahme-bestellung): Pfeile, Pos1 und Ende wechseln den Schritt; der Fokus bleibt
  // auf dem gewählten Reiter. Ein gesperrter Reiter bekommt den Fokus (er nennt seinen Grund), der Schritt
  // bleibt.
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const keys: Readonly<Record<string, DraftStep | 'other'>> = {
      ArrowRight: 'other',
      ArrowLeft: 'other',
      Home: 'items',
      End: 'customer',
    };
    const wanted = keys[event.key];
    if (wanted === undefined) return;
    event.preventDefault();
    const next: DraftStep = wanted === 'other' ? (step === 'items' ? 'customer' : 'items') : wanted;
    if (next === step || tabBlocked(next)) {
      tabRefs.current[next]?.focus();
      return;
    }
    goToStep(next, { tab: next });
  };
  // Antwort des Servers zur Zeit. Bleibt stehen, solange neu gerechnet wird, aber nur für dieselbe Bestellart und
  // denselben Ort: Sonst stünde kurz das Raster oder der Zonenwert der anderen Wahl da.
  const timeKey = `${draft.orderType}|${draft.address.place?.zone_id ?? ''}`;
  const [timeKnown, setTimeKnown] = useState<{
    readonly key: string;
    readonly choice: OrderTimeChoice;
    readonly zoneName: string | null;
  } | null>(null);
  if (preview.state.kind === 'ready' && timeKnown?.choice !== preview.state.preview.time) {
    const { quote, time } = preview.state.preview;
    const zone =
      quote.order_type === 'delivery' &&
      quote.open &&
      !isAwaitingPlace(quote.delivery) &&
      quote.delivery.ok
        ? quote.delivery.terms.zone_name
        : null;
    setTimeKnown({ key: timeKey, choice: time, zoneName: zone });
  }
  const timeChoice = timeKnown?.key === timeKey ? timeKnown.choice : null;
  const zoneName = timeKnown?.key === timeKey ? timeKnown.zoneName : null;
  const preselectedMinutes = timeChoice?.preselected_minutes ?? null;
  const { preorderText, preorderBlock, timeHint } = timeTextsOf({
    time: draft.time,
    orderType: draft.orderType,
    when,
    preview: preview.state,
    preselectedMinutes,
    timezone,
    today,
  });
  const createFacts = createFactsOf({
    draft,
    preview: preview.state,
    connectionReason,
    choiceBlock,
    closedReason,
    preorderBlock,
    itemNameOf: (variantId) => entries.get(variantId)?.item.name,
    rejectedCombo: combos.rejectedCombo,
    exceptionsAllowed,
  });
  const { placeMissing, nameExpected, missing } = createFacts;

  // Nach dem Absenden ist nichts mehr zu füllen; die Felder sind dann nur lesbar.
  const emptyHintOf = (wanted: MissingField['field']): string | null =>
    warned && !locked ? (missing.find(({ field }) => field === wanted)?.text ?? null) : null;

  usePlacesFailedAnnouncement(places.state.kind, step, delivery, offline, setSaid);

  // Ein Ort ist gesetzt (gewählt, aus einem Straßenvorschlag oder einem gemerkten Kunden): das Ergebnis wird wieder
  // angesagt, auch wenn es dasselbe ist wie vorher. Eine Ansage zum alten Ort verschwindet sofort; „wird geprüft“
  // kommt mit der Anfrage. Ohne Position gibt es keine Vorschau, also nichts anzukündigen; den Wert
  // nennt der Vorleser selbst (Pfeiltasten in der Auswahl lösen so keinen Schwall von Ansagen aus).
  const placeChanged = () => {
    forgetStatus();
    setSaid(null);
    // Ist geschlossen, prüft der Server kein Liefergebiet; bei einer Vorbestellung gilt die Wunschzeit.
    armPlaceCheck(draft.lines.length > 0 && (nextOpening === null || when === 'preorder'));
  };

  const customerEdits = customerEditsOf({
    draft,
    locked,
    lockedText: LIMIT_TEXT.locked,
    today,
    say,
    apply,
    onDraftChange,
    requestFocus,
    places: listedPlaces,
    onPlaceChanged: placeChanged,
    onPlaceCleared: () => {
      forgetStatus();
      armPlaceCheck(false);
    },
  });

  const retryPlaces = () => {
    places.retry();
    // Der Knopf verschwindet beim Laden; die Ortsauswahl bleibt.
    placeRef.current?.focus();
  };

  const phoneSuggestion = usePhoneSuggestion({
    api,
    draft,
    locked,
    offline,
    places: listedPlaces,
    onSessionExpired,
    delayMs: customerSearchDelayMs,
    allowed: remembersCustomers,
    say,
    onPick: customerEdits.takeOver,
  });

  const { onCreate, retry, sheetActionsOf } = createActionsOf({
    draft,
    preview: preview.state,
    facts: createFacts,
    locked,
    connectionReason,
    closedReason,
    preorderBlock,
    preorderField: preorderText.field,
    preselectedMinutes,
    sendDraft,
    say,
    setNotice,
    requestFocus,
    setAddressTried,
    setSheet,
    goToStep,
    moreItems: customerEdits.moreItems,
    backToFill,
    dismissCreateSheet,
    withPaper,
    recheckClosed,
  });

  // „Eingabe verwerfen“ wie „Abbrechen“ im Prototyp: eine leere Eingabe ohne Rückfrage, sonst mit.
  const askDiscard = () => {
    if (hasContent(draft)) setSheet('discard');
    else onDiscard();
  };

  const menuText = useMenuAnnouncement(menu.state, menu.quietLoading, offline);

  if (submission.kind === 'created') {
    return (
      <div ref={rootRef} className="new-order__page">
        <OrderConfirmation
          key={submission.order.orderId}
          api={api}
          order={submission.order}
          focusHeading={createdHere || focusNotice}
          previewTotalCents={submission.submittedTotal}
          createdDuringOutage={openDuringOutage}
          timezone={timezone}
          nowMs={now()}
          onSessionExpired={onSessionExpired}
          onNewOrder={onNewOrder}
          onShowOverview={onShowOverview}
          printingApi={printingApi}
        />
      </div>
    );
  }

  const outageText = outageTextOf(draft, openDuringOutage, offline, withPaper);
  const rejection = submission.kind === 'editing' ? submission.rejection : null;

  const phoneField =
    draft.orderType === 'takeaway' ? null : (
      <PhoneField
        value={draft.customer.phone}
        locked={locked}
        error={fieldErrorsOf(rejection).phone}
        emptyHint={emptyHintOf('phone')}
        inputRef={phoneRef}
        onChange={(value) => customerEdits.changeCustomer('phone', value)}
        suggestion={phoneSuggestion}
      />
    );

  const lockKnownAtMount = lockKeyAtMount !== null && outcomeKey === lockKeyAtMount;
  const next = () => {
    if (choiceBlock !== null) {
      say(choiceBlock);
      return;
    }
    goToStep('customer', 'step');
  };
  const actions = (
    <DraftActions
      draft={draft}
      step={step}
      choiceBlock={choiceBlock}
      connectionReason={connectionReason}
      outageText={outageText}
      ids={{ createWhyId, nextWhyId, outageId }}
      focus={draftFocus}
      facts={createFacts}
      rejectionText={rejectionReason(rejection, when === 'preorder', withPaper, exceptionsAllowed)}
      lockKnownAtMount={lockKnownAtMount}
      onRetry={retry}
      onShowOverview={onShowOverview}
      onDiscardLocked={() => setSheet('discard')}
      onNext={next}
      onCreate={onCreate}
      onAskDiscard={askDiscard}
    />
  );

  // Bestellart wechseln. Der Schritt bleibt (Prototyp); bei Lieferung zeigt Schritt 2 auch die Adresse.
  const chooseOrderType = (type: OrderType) => {
    if (draft.orderType === type) return;
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    if (!onDraftChange(draft, setOrderType(draft, type))) return;
    armPlaceCheck(false);
    // Weg von Lieferung: die Meldung am Ort gilt nicht mehr.
    if (delivery) setAddressTried(false);
  };

  return (
    <div ref={rootRef} className="new-order__page">
      <DraftNotes
        nextOpening={nextOpening}
        timezone={timezone}
        now={now}
        offline={offline}
        connection={connection}
        outageText={outageText}
        outageId={outageId}
        inert={sheetOpen}
      />
      <div className="order" inert={sheetOpen}>
        <div className="entry">
          <EntryTop
            orderType={draft.orderType}
            onChooseType={chooseOrderType}
            step={step}
            tabBlocked={tabBlocked}
            tabRefs={tabRefs}
            tabIds={tabIds}
            panelId={panelId}
            tabWhyId={tabWhyId}
            tabWhyText={locked ? LIMIT_TEXT.locked : (choiceBlock ?? '')}
            onTab={(candidate) => goToStep(candidate, { tab: candidate })}
            onTabKey={onTabKey}
          />
          {narrow && phoneField !== null ? <div className="entry__phone">{phoneField}</div> : null}
          <div
            id={panelId}
            role="tabpanel"
            aria-labelledby={tabIds[step]}
            className={step === 'customer' ? 'panel panel--customer' : 'panel'}
          >
            {step === 'items' ? (
              <ItemsStep
                headingId={menuHeadingId}
                focus={draftFocus}
                state={itemsState}
                answer={searchAnswer}
                menu={menu}
                menuItems={menuItems}
                edit={{ draft, apply, say }}
                onChoiceSheet={(group) => setSheet({ pieces: group })}
              />
            ) : (
              <CustomerPanel
                api={api}
                onSessionExpired={onSessionExpired}
                draft={draft}
                places={places.state}
                preview={preview.state}
                locked={locked}
                offline={offline}
                when={when}
                closedNow={nextOpening !== null}
                addressErrors={addressErrorsOf(rejection, addressTried && placeMissing)}
                fieldErrors={fieldErrorsOf(rejection)}
                emptyHints={{
                  street: emptyHintOf('street'),
                  houseNumber: emptyHintOf('houseNumber'),
                  name: emptyHintOf('name'),
                  remember: emptyHintOf('remember'),
                }}
                focus={draftFocus}
                time={{
                  choice: timeChoice,
                  zoneName,
                  closedText:
                    nextOpening === null
                      ? null
                      : closedDetailText(nextOpening.reopensAt, timezone, now()),
                  preorderText,
                  today,
                }}
                nameOptional={!nameExpected}
                edits={{
                  onStreetPick: customerEdits.pickStreet,
                  onAddressField: customerEdits.changeAddress,
                  onPlaceChange: customerEdits.choosePlace,
                  onRetryPlaces: retryPlaces,
                  onMoreItems: customerEdits.moreItems,
                  onWhen: customerEdits.changeWhen,
                  onMinutes: customerEdits.changeMinutes,
                  onPreorderField: customerEdits.changePreorder,
                  onCustomerField: customerEdits.changeCustomer,
                  onRemember: customerEdits.changeRemember,
                }}
              />
            )}
          </div>
        </div>
        <OrderTicket
          draft={draft}
          lines={lines}
          preview={preview.state}
          pricedLines={serverLines}
          notice={notice}
          headingRef={ticketHeadingRef}
          onIncrease={(lineId) => change(lineId, 1)}
          onDecrease={(lineId) => change(lineId, -1)}
          onRetryPreview={() => {
            preview.retry();
            ticketHeadingRef.current?.focus();
          }}
          phone={narrow ? null : phoneField}
          onEditLine={locked ? undefined : openLine}
          editHint={step === 'items'}
          reasonNamedBeside={step === 'customer'}
          timeHint={timeHint}
          manualTotal={{
            onEdit: manualTotal.facts === null ? undefined : manualTotal.open,
            lockedWhy: manualTotal.lockedWhy,
            setWithoutSum: manualTotal.setWithoutSum,
            onRevert: manualTotal.canRevert ? manualTotal.revert : undefined,
          }}
          emptyText={
            step === 'customer' ? 'Noch leer. Unter „1 Artikel“ aufnehmen.' : EMPTY_ITEMS_TEXT
          }
          actions={actions}
          combos={combos.ticket}
        />
      </div>
      <DraftSheets
        sheet={sheet}
        draft={draft}
        preview={preview.state}
        serverLines={serverLines}
        notice={notice}
        menuItems={menuItems}
        pieces={{ group: sheetGroup, line: sheetLine, entry: sheetEntry, handlers: positionSheet }}
        pieceCombo={combos.sheetComboOf(sheetGroup)}
        manualTotal={manualTotal}
        createSheetActionsOf={sheetActionsOf}
        setSheet={setSheet}
        requestFocus={requestFocus}
        onDiscard={onDiscard}
      />
      <AnnouncementRegions said={said} menuText={menuText} sumText={sumText} />
    </div>
  );
}

// Kennung des Ausgangs beim Anlegen: offene sichere Ablehnung (je Versuch) oder Sperre (je Versuch,
// Sendung und Grund — ein erneuter unklarer Ausgang ist ein neuer Stand, auch ohne gezeichnetes
// `sending` dazwischen); `null` sonst.
function outcomeKeyOf(draft: OrderDraft): string | null {
  const { submission } = draft;
  if (submission.kind === 'locked') {
    return `locked:${submission.attempt}:${submission.sends}:${submission.reason}`;
  }
  return openRejectionKey(draft);
}
