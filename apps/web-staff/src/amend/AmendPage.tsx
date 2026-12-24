import {
  choiceAskAfterAdd,
  choiceBlockText,
  sheetForNewChoice,
  withSize,
} from '../new-order/line-choices';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  type AmendOrderBody,
  type Cents,
  type CopyPrintState,
  type DeliveryPlace,
  type OrderDetail,
  type OrderingMenuItem,
  type OrderingMenuVariant,
  type OrderPreviewResponse,
  type OrderType,
  type PrintCopyLabel,
  type PrinterState,
  type ReprintCopies,
  type ReprintDecision,
  type ReprintNotice,
  type StreetSuggestion,
  isTerminalStatus,
} from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { OrderChangedBonApi } from '../api/order-changed-bon';
import type { AmendOrderOutcome, GetOrderDetailResult } from '../api/orders';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { OutageCauseProvider } from '../connectivity/outage-cause';
import { BackIcon, BrandButton, NoteIcon, OfflineIcon, PenIcon, TickIcon } from '../icons';
import { BlockedSaidRegion } from '../orders/BlockedSaidRegion';
import { KEY_REUSED_TEXT, type BlockedSaid } from '../orders/end-actions';
import { ORDER_TYPE_LABEL, formatAddressLine, formatCents } from '../orders/format';
import { needsAcknowledgement } from '../orders/needs-ack';
import { ConfirmSheet } from '../new-order/ConfirmSheet';
import { DeliveryAddressSection } from '../new-order/DeliveryFields';
import { PLACE_REJECTION_TEXT, placeSentence } from '../new-order/delivery-format';
import { COPY_NAME } from '../printing/print-status-texts';
import { MenuPanel, UNAVAILABLE_TEXT, itemLabel } from '../new-order/MenuPanel';
import {
  LIMIT_TEXT,
  entriesByVariant,
  itemsById,
  type ItemOnMenu,
  type MenuEntry,
  useMenu,
  usePlaces,
} from '../new-order/NewOrderPage';
import {
  addItem,
  changeQuantity,
  openPieces,
  pickStreetSuggestion,
  setAddressField,
  setOrderType,
  setPlace,
  setStep,
  shownPieceOf,
  withListedPlace,
  withKnownChoices,
  type AddressField,
  type DraftEdit,
  type DraftStep,
  type OrderDraft,
  type PieceGroup,
  type StreetPlaceOutcome,
} from '../new-order/order-draft';
import { OrderTicket, matchingServerLines } from '../new-order/OrderTicket';
import { ticketLinesOf } from '../new-order/ticket-lines';
import { orderTimeHint } from '../new-order/time-text';
import { PositionSheet } from '../new-order/PositionSheet';
import { pieceAmountsOf } from '../new-order/piece-amounts';
import { changedLineId } from '../new-order/reveal-line';
import { useMenuSearch } from '../new-order/use-menu-search';
import { previewRejectionOf } from '../new-order/use-order-preview';
import { usePositionSheet } from '../new-order/use-position-sheet';
import { signalHeldBack, useSheetHistory } from '../new-order/use-sheet-history';
import { SheetLiveNote } from '../live/SheetLiveNote';
import { firstSumSaid, nextAmendSumSaid } from './amend-sum-said';
import {
  REVISION_CHANGED_TEXT,
  createAmendTicket,
  hasAddressStep,
  isTicketLocked,
  linesToCheckOf,
  needsNewAddress,
  previewBlockText,
  removeGoneLine,
  saveBlockOf,
  settleCarriedCombos,
  withDraft,
  type AmendRejection,
  type AmendSubmission,
  type AmendTicket,
  type GoneLine,
} from './amend-ticket';
import { AmendItemsPanel } from './AmendItemsPanel';
import { AmendTicketHead } from './AmendTicketHead';
import {
  ChangedBonOffer,
  kitchenStep,
  noPrinterText,
  NOT_ACKNOWLEDGED_TEXT,
  WAITING_TEXT,
} from './ChangedBonOffer';
import { useInOperatorAccess, useWriteLock } from '../operator/write-lock';
import {
  NOTICE_AFTER_ACKNOWLEDGING_TEXT,
  NOTICE_UNRECORDABLE_TEXT,
  NOTICE_WRITE_LOCKED_TEXT,
  ORDER_GONE_TEXT,
  ReprintNoticeDialog,
  reprintDoneText,
  settledElsewhereClosing,
  type ReprintClosedInfo,
  type ReprintClosing,
  type SettledClosing,
} from './ReprintNoticeDialog';
import { useAmendCombos } from './use-amend-combos';
import { useAmendFocus, type FocusTarget } from './use-amend-focus';
import { useAmendPreview } from './use-amend-preview';
import { useAmendSearchSaid } from './use-amend-search-said';
import { useRevealLine } from './use-reveal-line';
import {
  CURRENT_UNREADABLE_TEXT,
  addressErrorsOf,
  useAmendSubmit,
  type LatestRead,
} from './use-amend-submit';

// Ansicht „Bestellung ändern“ (Prototyp annahme-bestellung, `?amend=`; FA-11, ADR 0022): Karte und Zettel
// über der Übersicht, Kopf mit „Übersicht“ und Bestellnummer, darunter wie im Prototyp Bestellart und, bei
// einer Lieferung, die Schritte „Artikel“ und „Adresse“. Der Zettel gehört allein dieser Ansicht und lebt nur
// im Arbeitsspeicher (ADR 0042), weil eine Bestellung, anders als eine Eingabe, jederzeit wieder vom Server
// kommt. Kontakt steht nur zum Lesen da (ADR 0006). Beträge kommen nur aus der Vorschau und dem Detail des
// Servers (Regel 5). Ansagen nennen nie einen Betrag und nie eine Personenangabe (Regel 8).
//
// Einen Gesamtpreis setzt diese Ansicht nicht (ADR 0048 §6), ein gesetzter entfällt und sie sagt das vorher.
// Die Öffnungszeit sperrt nichts (ADR 0040), der Mindestwert warnt nur (FA-11). Wie genau eine Fassung
// entsteht, regelt `amend-ticket`. Sperre und Neuladen hängen an den Befehlen der Übersicht (`onSend`).

const STEPS: readonly DraftStep[] = ['items', 'customer'];
const ORDER_TYPES: readonly OrderType[] = ['delivery', 'pickup', 'takeaway'];

const STEP_LABEL: Readonly<Record<DraftStep, string>> = { items: 'Artikel', customer: 'Adresse' };

const CONNECTION_REASON: Readonly<Record<Exclude<ConnectionStatus, 'online'>, string>> = {
  offline:
    'Offline: Änderung erst mit Verbindung speichern; bis dahin den Zettel in der Küche von Hand ergänzen.',
  degraded:
    'Server gestört: Änderung erst später speichern; bis dahin den Zettel in der Küche von Hand ergänzen.',
  checking: 'Verbindung wird geprüft — einen Moment.',
};

// Im Betreiber-Zugriff (ADR 0075) ohne den Handgriff am Zettel in der Küche.
const CONNECTION_REASON_IN_ACCESS: typeof CONNECTION_REASON = {
  offline: 'Offline: Änderung erst mit Verbindung speichern.',
  degraded: 'Server gestört: Änderung erst später speichern.',
  checking: CONNECTION_REASON.checking,
};

const LOCKED_TEXT = 'Der Zettel ist gesperrt, bis das Ergebnis klar ist.';

const LOCK_NOTE = {
  unclear: {
    title: 'Unklar, ob die Änderung gespeichert ist',
    detail:
      'Keine sichere Antwort vom Server. „Erneut versuchen“ schickt genau diese Änderung noch einmal — sie wirkt nur einmal. Bis dahin ist der Zettel gesperrt.',
  },
  replay_rejected: {
    title: 'Unklar, ob die Änderung gespeichert ist',
    detail:
      'Der Server lehnt die Wiederholung ab. Die Eingabe verwerfen und im Detailblatt nachsehen, ob die Änderung schon gilt.',
  },
} as const;

function rejectionText(rejection: AmendRejection, inAccess: boolean): string {
  switch (rejection.error) {
    case 'item_unavailable':
      return 'Eine Position ist inzwischen aus. Entfernen oder ersetzen, dann erneut speichern.';
    // Führt schon im Zettel zu einem eigenen Stand; hier nur, damit jeder Code einen Text hat.
    case 'revision_changed':
      return REVISION_CHANGED_TEXT;
    case 'not_found':
      return 'Eine Position steht nicht mehr auf der Karte. Entfernen oder ersetzen, dann erneut speichern.';
    case 'price_missing':
      return 'Eine Position oder ein Extra hat keinen Preis auf der Karte. Entfernen oder den Inhaber fragen.';
    case 'outside_delivery_area':
      return `${PLACE_REJECTION_TEXT.outside_delivery_area.title}. Eine andere Zone wählen oder auf Abholung umstellen.`;
    case 'delivery_unavailable':
      return `${placeSentence('delivery_unavailable')} Eine andere Zone wählen oder auf Abholung umstellen.`;
    case 'invalid_input':
      return 'Eine Angabe ist so nicht möglich. Zettel und Adresse prüfen, dann erneut speichern.';
    case 'forbidden_origin':
      return 'Die Anfrage kam nicht von dieser Seite. Seite neu laden, dann erneut versuchen.';
    case 'idempotency_key_reused':
      return KEY_REUSED_TEXT;
    case 'choice_missing':
      return 'Bei einer Position fehlt die Wahl. Position antippen und wählen.';
    case 'choice_conflict':
      return 'Bei einer Position sind zwei Wahlen aus einer Gruppe. Position antippen und eine wählen.';
    case 'forbidden':
      return 'Das darfst du nicht.';
    case 'unknown':
      return `Der Server hat die Anfrage abgelehnt. Erneut versuchen; hilft das nicht, ${kitchenStep(inAccess)}`;
    // Führt schon im Zettel zu „nicht mehr offen“; hier nur, damit jeder Code einen Text hat.
    case 'not_amendable':
      return 'Die Bestellung ist nicht mehr offen.';
    // Eine Kombi-Gruppe geht nur als Ganzes mit (ADR 0065). Sollte nicht vorkommen: Der Zettel schickt eine Gruppe nur
    // ganz oder gar nicht als Verweis.
    case 'combo_partially_carried':
      return 'Eine übernommene Kombi ging nicht als Ganzes mit. Kombi lösen oder ihre Teile unverändert lassen, dann erneut speichern.';
    // Eine neu gewählte Kombi; den Grund nennt die Gruppe am Zettel, sobald die Vorschau ihn kennt.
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
      return 'Die neu gewählte Kombi passt so nicht. An der Kombi anpassen oder „Kombi lösen“, dann erneut speichern.';
    default: {
      const unknown: never = rejection.error;
      return unknown;
    }
  }
}

// Fehlbetrag und Mindestwert aus der Vorschau des Servers; `null` ohne Unterschreitung.
function minimumOf(preview: OrderPreviewResponse): Cents | null {
  const { quote } = preview;
  if (previewRejectionOf(preview) !== 'below_minimum_order') return null;
  return quote.order_type === 'delivery' &&
    quote.delivery !== undefined &&
    'terms' in quote.delivery
    ? quote.delivery.terms.min_order_cents
    : null;
}

export interface AmendPageProps {
  readonly api: NewOrderApi;
  readonly order: OrderDetail;
  // Zeitzone des Restaurants: Sie benennt die zugesagte Zeit.
  readonly timezone: string;
  readonly connection: ConnectionStatus;
  readonly blockedSaid: BlockedSaid | null;
  readonly onSessionExpired: () => void;
  // `null`: Es ging nichts hinaus (ein Befehl läuft, die Verbindung fehlt).
  readonly onSend: (body: AmendOrderBody) => Promise<AmendOrderOutcome | null>;
  readonly onLeave: () => void;
  // `closing`: Blieb der Pflicht-Hinweis der Änderung ohne sicheres Protokoll (`null`, `unconfirmed`), weiß das die
  // Übersicht und lässt die Aufforderung stehen, bis sie das Detail neu gelesen hat.
  readonly onDone: (closing?: ReprintClosing) => void;
  // Tipp aufs Logo: zur Bereichswahl (ADR 0050), nach derselben Regel wie jedes andere Verlassen.
  readonly onShowAreaChoice: () => void;
  readonly previewDelayMs?: number;
  readonly searchDelayMs?: number;
  // Druckerzustand der Seite für den Satz zum Zettel nach dem Speichern; ohne Angabe unbekannt.
  readonly printer?: PrinterState | null | undefined;
  // Geänderten Bon anfordern (FA-06 4e); ohne Angabe bietet die Ansicht ihn nicht an.
  readonly changedBon?: OrderChangedBonApi | undefined;
  // Hinweisbalken des Betreiber-Zugriffs, oben über dem Kopf wie auf jeder anderen Ansicht.
  readonly banner?: ReactNode;
}

export function AmendPage(props: AmendPageProps) {
  const { api, order, connection, onSessionExpired, onLeave, onShowAreaChoice, blockedSaid } =
    props;
  const titleId = useId();
  const inAccess = useInOperatorAccess();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const menu = useMenu(api, onSessionExpired);
  const places = usePlaces(api, onSessionExpired);
  const offline = isOffline(connection);
  const noPlaceNeeded = order.order_type !== 'delivery';
  const placesKnown = noPlaceNeeded || places.state.kind !== 'loading';
  // Erst wenn Karte und Orte stehen: Der Zettel wird aus ihnen aufgelöst und danach nicht mehr neu gebaut, sonst
  // verwürfe ein spätes Laden die Eingabe.
  const initial = useMemo(
    () =>
      menu.state.kind === 'ready' && placesKnown
        ? createAmendTicket(
            order,
            menu.state.menu,
            places.state.kind === 'ready' ? places.state.places : null,
          )
        : null,
    // Einmal je Karte; die Bestellung wechselt nur mit einer neuen Ansicht (`key`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [menu.state, placesKnown],
  );

  // Fokus beim Öffnen auf die Überschrift der Ansicht, damit sie angesagt wird.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Eigener Titel, solange die Ansicht offen ist (WCAG 2.4.2); die Bestellnummer ist kein Personendatum.
  useEffect(() => {
    const before = document.title;
    document.title = `Bestellung ${order.order_number} ändern · flovu`;
    return () => {
      document.title = before;
    };
  }, [order.order_number]);

  // Zurück-Geste des Geräts: ein eigener Eintrag für die ganze Ansicht samt ihrer Blätter. Er wird nach jedem
  // Zurück neu angelegt, solange die Ansicht bleibt; was das Zurück bewirkt, entscheidet der Zettel.
  const backRef = useRef<() => void>(onLeave);
  // Solange der Zettel noch nicht steht, gibt es nichts zu verlieren; danach entscheidet der Zettel.
  const logoRef = useRef<() => void>(() => {
    onLeave();
    onShowAreaChoice();
  });
  const [armed, setArmed] = useState(true);
  // Liegt ein Blatt über der Ansicht, ist auch ihr Kopf nicht erreichbar.
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    // Erst nach diesem Zeichnen: Der Eintrag entsteht, wenn der Hook `armed` einmal als `false` gesehen hat.
    if (!armed) queueMicrotask(() => setArmed(true));
  }, [armed]);
  // Steht der Pflicht-Hinweis, bleibt die Ansicht: Der Eintrag kommt im selben Zug wieder, auch bei schnellem Doppel-Zurück.
  useSheetHistory(
    armed,
    () => {
      setArmed(false);
      backRef.current();
    },
    () => backRef.current === holdBack,
  );

  return (
    <OutageCauseProvider connection={connection}>
      {/* Dieselbe Klasse wie die Hülle auf „Neue Bestellung“: Im Querformat gelten so genau dieselben Regeln für feste
        Höhe (styles.css), die Positionen scrollen in sich, Summe und „Änderung speichern“ bleiben im Bild. */}
      <section className="amend app-shell--fixed-height" aria-labelledby={titleId}>
        {props.banner === undefined ? null : <div inert={covered}>{props.banner}</div>}
        <header className="top" inert={covered}>
          <button
            type="button"
            className="btn top__back"
            onClick={() => backRef.current()}
            data-amend-back=""
          >
            <BackIcon />
            <span className="top__label">Übersicht</span>
          </button>
          <BrandButton
            area="Annahme"
            onClick={() => logoRef.current()}
            {...(inAccess ? { target: 'Zum Inhaber-Bereich' } : {})}
          />
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className="top__title">
            <PenIcon />
            Bestellung {order.order_number} ändern
          </h2>
        </header>
        <SheetLiveNote headingRef={headingRef} />
        <div className="new-order">
          {initial === null ? (
            <div className="new-order__page">
              {offline ? <ConnectionNote connection={connection} /> : null}
              <div className="order">
                <div className="entry">
                  <MenuPanel
                    state={menu.state}
                    offline={offline}
                    chosenCategoryId={null}
                    blockedItemId={null}
                    onChooseCategory={() => undefined}
                    onAdd={() => undefined}
                    onRetry={menu.retry}
                  />
                </div>
                <aside className="ticket" aria-label="Bestellzettel">
                  <p className="ticket__empty">Zettel wird vorbereitet …</p>
                  <button type="button" className="btn btn--big" onClick={onLeave}>
                    Abbrechen
                  </button>
                </aside>
              </div>
            </div>
          ) : (
            <AmendEditor
              {...props}
              initial={initial}
              menuState={menu}
              places={places}
              backRef={backRef}
              logoRef={logoRef}
              onCoverChange={setCovered}
            />
          )}
        </div>
        <BlockedSaidRegion said={blockedSaid} />
      </section>
    </OutageCauseProvider>
  );
}

function ConnectionNote({ connection }: { readonly connection: ConnectionStatus }) {
  const inAccess = useInOperatorAccess();
  return (
    <div className="notes">
      <div className="note note--error">
        <OfflineIcon />
        <div>
          <b>{connection === 'degraded' ? 'Server gestört.' : 'Keine Verbindung.'}</b>
          <span>
            {connection === 'degraded'
              ? 'Änderung erst speichern, wenn der Server wieder antwortet'
              : 'Änderung erst mit Verbindung speichern'}
            {inAccess ? '.' : `; bis dahin ${kitchenStep(false)}`}
          </span>
        </div>
      </div>
    </div>
  );
}

type Sheet = 'discard' | { readonly pieces: PieceGroup };

// Kopf, Zurück und Logo der Ansicht: Ein Blatt oder ein offener Pflicht-Hinweis verdeckt den Kopf. Solange der Hinweis
// steht, schließen Zurück und Logo nichts; die Zurück-Geste legt ihren Eintrag neu an (`useSheetHistory`).
function useEditorNavigation({
  sheetOpen,
  noticeOpen,
  backRef,
  logoRef,
  onCoverChange,
  onBack,
  onLogo,
}: {
  readonly sheetOpen: boolean;
  readonly noticeOpen: boolean;
  readonly backRef: RefObject<() => void>;
  readonly logoRef: RefObject<() => void>;
  readonly onCoverChange: (covered: boolean) => void;
  readonly onBack: () => void;
  readonly onLogo: () => void;
}): void {
  const covering = sheetOpen || noticeOpen;
  useEffect(() => {
    onCoverChange(covering);
    return () => onCoverChange(false);
  }, [covering, onCoverChange]);
  useLayoutEffect(() => {
    backRef.current = noticeOpen ? holdBack : onBack;
    logoRef.current = noticeOpen ? holdBack : onLogo;
  });
}

// Zurück und Logo, solange der Pflicht-Hinweis steht: schließen nichts, der Hinweis sagt, dass erst gewählt wird.
function holdBack(): void {
  signalHeldBack();
}

const STALE_DETAIL_TEXT =
  'Nicht gespeichert: Auf einem anderen Gerät wurde gespeichert. Dein Zettel bleibt stehen, „Aktuellen Stand laden“ ersetzt ihn; deine Änderung geht dann verloren.';

function useConnectionReason(connection: ConnectionStatus): string | null {
  const reasons = useInOperatorAccess() ? CONNECTION_REASON_IN_ACCESS : CONNECTION_REASON;
  return connection === 'online' ? null : reasons[connection];
}

function RejectionText({ rejection }: { readonly rejection: AmendRejection }) {
  return <b>Nicht gespeichert: {rejectionText(rejection, useInOperatorAccess())}</b>;
}

function AmendEditor({
  timezone,
  api,
  order: loadedOrder,
  connection,
  onSessionExpired,
  onSend,
  onLeave,
  onDone,
  onShowAreaChoice,
  previewDelayMs,
  searchDelayMs,
  printer,
  changedBon,
  initial,
  menuState,
  places,
  backRef,
  logoRef,
  onCoverChange,
}: AmendPageProps & {
  readonly initial: AmendTicket;
  readonly menuState: ReturnType<typeof useMenu>;
  readonly places: ReturnType<typeof usePlaces>;
  readonly backRef: RefObject<() => void>;
  readonly logoRef: RefObject<() => void>;
  readonly onCoverChange: (covered: boolean) => void;
}) {
  // Der Stand, auf dem der Zettel beruht: wechselt, wenn nach einer fremden Änderung neu geladen wird.
  const [order, setOrder] = useState(loadedOrder);
  // Benennt nur „Heute“ oder „Morgen“ bei einer Vorbestellung; die Ansicht lebt kurz, die Zeit steht fest.
  const [openedAtMs] = useState(() => Date.now());
  const [latest, setLatest] = useState<LatestRead | null>(null);
  const [ticket, setTicketState] = useState(initial);
  // Die Handler lesen hier: Ein zweiter Tipp im selben Bild sieht schon den Sendestand.
  const ticketRef = useRef(ticket);
  const setTicket = (next: AmendTicket) => {
    ticketRef.current = next;
    setTicketState(next);
  };
  const { draft, submission } = ticket;
  const locked = isTicketLocked(ticket);
  // Neu geladene Zonen: Der Zettel übernimmt Name und PLZ seiner Zone (gleiche ID), damit Anzeige und Sendung
  // übereinstimmen; ein neuer Name ändert die Adresse nicht.
  const listedPlaces = places.state.kind === 'ready' ? places.state.places : null;
  useEffect(() => {
    if (listedPlaces === null) return;
    const current = ticketRef.current;
    if (isTicketLocked(current)) return;
    const next = withListedPlace(current.draft, listedPlaces);
    if (next !== current.draft) setTicket(withDraft(current, next));
    // Nur bei einer neuen Liste; den Zettel liest der Effekt über die Ref.
  }, [listedPlaces]);
  const offline = isOffline(connection);
  const connectionReason = useConnectionReason(connection);
  const [said, setSaid] = useState<{ readonly text: string; readonly key: number } | null>(null);
  const say = (text: string) => setSaid((last) => ({ text, key: (last?.key ?? 0) + 1 }));
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const sheetOpen = sheet !== null;
  const [query, setQuery] = useState('');
  const [chosenCategoryId, setChosenCategoryId] = useState<string | null>(null);
  const [blockedItemId, setBlockedItemId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const ticketHeadingRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const streetRef = useRef<HTMLInputElement>(null);
  const houseNumberRef = useRef<HTMLInputElement>(null);
  const floorRef = useRef<HTMLInputElement>(null);
  const placeRef = useRef<HTMLSelectElement>(null);
  const placeReadOnlyRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Partial<Record<DraftStep, HTMLButtonElement | null>>>({});
  const tabIds = { items: useId(), customer: useId() };
  const panelId = useId();
  const whyId = useId();
  const menuHeadingId = useId();
  const revealLineRef = useRef<string | null>(null);
  const pendingFocusRef = useRef<FocusTarget | null>(null);

  const preview = useAmendPreview(api, ticket, onSessionExpired, previewDelayMs, offline);
  const search = useMenuSearch(api, offline ? '' : query, onSessionExpired, searchDelayMs);
  const entries = useMemo(
    () =>
      menuState.state.kind === 'ready'
        ? entriesByVariant(menuState.state.menu)
        : new Map<string, MenuEntry>(),
    [menuState.state],
  );
  const menuItems = useMemo(
    () =>
      menuState.state.kind === 'ready'
        ? itemsById(menuState.state.menu)
        : new Map<string, ItemOnMenu>(),
    [menuState.state],
  );
  // Stand der Summe ansagen, nachgeführt beim Zeichnen wie auf „Neue Bestellung“. Während die Verbindung geprüft
  // wird, schweigt sie: Ein Fehlschlag kann noch zur Störung gehören, die die Hülle ansagt (ADR 0045).
  const [sumSaid, setSumSaid] = useState(() => firstSumSaid(preview.sumKey));
  const nextSumSaid =
    connection === 'checking' ? sumSaid : nextAmendSumSaid(sumSaid, preview.state, preview.sumKey);
  if (nextSumSaid !== sumSaid) setSumSaid(nextSumSaid);
  const serverLines = matchingServerLines(preview.state, draft);
  const { labelOf, lines } = ticketLinesOf(draft, entries, serverLines, menuState.state);

  // Der Stand der Suche einmal, nie mit dem Begriff.
  const { lastReady, searchSaidRef } = useAmendSearchSaid(search.state, query, offline, setSaid);

  // Nach dem Zeichnen: Fokus auf das gemerkte Ziel und die zuletzt geänderte Position ins Bild.
  useAmendFocus({
    pendingFocusRef,
    rootRef,
    ticketHeadingRef,
    saveRef,
    retryRef,
    searchRef,
    streetRef,
    placeRef,
    tabRefs,
  });
  // Nach jedem Laden der Karte: eine Wahl, deren Option oder Gruppe es nicht mehr gibt, fällt weg (ADR 0055). Steht nach
  // `useAmendFocus`: Ein hier angemeldeter Fokus gilt erst nach dem nächsten Zeichnen, wenn der Zettel neu dasteht.
  useEffect(() => {
    const current = ticketRef.current;
    if (isTicketLocked(current)) return;
    const next = withKnownChoices(current.draft, (line) =>
      entries
        .get(line.variantId)
        ?.item.choice_groups.flatMap((group) => group.choices.map((choice) => choice.id)),
    );
    if (next === current.draft) return;
    // Fällt dabei eine Wahl an einem Teil einer übernommenen Kombi weg, ist es berührt: Die Kombi löst sich auf. Ein
    // offenes Blatt ihrer Teile schließt dann, und der Fokus geht auf das Teil.
    const settled = settleCarriedCombos(withDraft(current, next));
    setTicket(settled.ticket);
    const [first] = settled.dissolved;
    if (first === undefined) return;
    const ids = settled.dissolved.map((combo) => combo.comboId);
    setSheet((open) =>
      typeof open === 'object' && ids.includes(open?.pieces.comboId ?? '') ? null : open,
    );
    pendingFocusRef.current = { edit: first.lineId };
    // Nur bei einer neuen Karte; den Zettel liest der Effekt über die Ref.
  }, [entries]);
  useRevealLine(revealLineRef, rootRef);

  const refuseLocked = (): boolean => {
    if (!isTicketLocked(ticketRef.current)) return false;
    say(LOCKED_TEXT);
    return true;
  };

  const onDraftChange = (expected: OrderDraft, next: OrderDraft): boolean => {
    const current = ticketRef.current;
    if (isTicketLocked(current) || current.draft !== expected) return false;
    setTicket(withDraft(current, next));
    return true;
  };

  const combos = useAmendCombos(
    { ticket, preview, serverLines, entries, businessDate: order.business_date, sheetOpen },
    {
      onDraftChange,
      setSaid,
      ticketRef,
      setTicket,
      requestFocus: (target) => {
        pendingFocusRef.current = target;
      },
      ticketHeadingRef,
      rootRef,
    },
  );

  const apply = (edit: DraftEdit): OrderDraft | null => {
    if (!edit.ok) {
      setNotice(LIMIT_TEXT[edit.reason]);
      say(LIMIT_TEXT[edit.reason]);
      return null;
    }
    if (!onDraftChange(draft, edit.draft)) return null;
    setNotice(null);
    return edit.draft;
  };

  const add = (item: OrderingMenuItem, variant: OrderingMenuVariant, fromSearch = false) => {
    if (refuseLocked()) return;
    if (!item.available) {
      setBlockedItemId(item.id);
      say(`${itemLabel(item)} ist ${UNAVAILABLE_TEXT}. Eine Alternative anbieten.`);
      return;
    }
    // Mit Pflicht-Auswahl (ADR 0055) wie auf „Neue Bestellung“: neue Position, das Blatt öffnet mit der Wahl oben.
    const next = apply(addItem(draft, item.id, variant.id, item.choice_groups.length > 0));
    if (next === null) return;
    revealLineRef.current = changedLineId(draft.lines, next.lines);
    setBlockedItemId(null);
    const opened = sheetForNewChoice(next, revealLineRef.current, item);
    if (opened !== null) {
      setSheet({ pieces: opened });
      say(`${itemLabel(item)} aufgenommen.${choiceAskAfterAdd(item)}`);
      return;
    }
    say(`${withSize(itemLabel(item), variant.name)} aufgenommen.`);
    if (fromSearch) {
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  };

  const change = (lineId: string, delta: 1 | -1) => {
    if (refuseLocked()) return;
    const index = draft.lines.findIndex((line) => line.lineId === lineId);
    const label = labelOf(index);
    const next = apply(changeQuantity(draft, lineId, delta));
    if (next === null) return;
    const after = next.lines.find((line) => line.lineId === lineId);
    if (after !== undefined) {
      say(`${label}: ${after.quantity}`);
      return;
    }
    say(`${label} entfernt`);
    const neighbour = next.lines[index] ?? next.lines[index - 1];
    pendingFocusRef.current = neighbour === undefined ? 'ticket' : { line: neighbour.lineId };
  };

  const removeGone = (line: GoneLine) => {
    if (refuseLocked()) return;
    setTicket(removeGoneLine(ticketRef.current, line.id));
    say(`${line.label} entfernt`);
    pendingFocusRef.current = 'ticket';
  };

  const chooseType = (type: OrderType) => {
    if (type === draft.orderType) return;
    if (refuseLocked()) return;
    const switched = setOrderType(draft, type);
    // Weg von Lieferung gibt es den Schritt „Adresse“ nicht mehr.
    onDraftChange(draft, type === 'delivery' ? switched : setStep(switched, 'items'));
  };

  const goToStep = (step: DraftStep, focus: FocusTarget) => {
    if (onDraftChange(draft, setStep(draft, step))) pendingFocusRef.current = focus;
  };

  const changeAddress = (field: AddressField, value: string) => {
    if (refuseLocked()) return;
    apply(setAddressField(draft, field, value));
  };

  const choosePlace = (place: DeliveryPlace | null) => {
    if (refuseLocked()) return;
    apply(setPlace(draft, place));
  };

  const pickStreet = (suggestion: StreetSuggestion): StreetPlaceOutcome | null => {
    if (refuseLocked()) return null;
    const listed = places.state.kind === 'ready' ? places.state.places : null;
    const pick = pickStreetSuggestion(draft, suggestion, listed);
    if (!pick.ok) {
      apply(pick);
      return null;
    }
    return apply({ ok: true, draft: pick.draft }) === null ? null : pick.place;
  };

  // --- Positionsblatt ---

  const openLine = (lineId: string) => {
    const line = draft.lines.find((candidate) => candidate.lineId === lineId);
    if (line === undefined) return;
    const opening = openPieces(draft, lineId);
    if (!opening.ok) {
      say(LIMIT_TEXT[opening.reason]);
      return;
    }
    setNotice(null);
    setSheet({ pieces: opening.group });
  };

  const sheetGroup = typeof sheet === 'object' && sheet !== null ? sheet.pieces : null;
  const sheetLine = sheetGroup === null ? undefined : shownPieceOf(sheetGroup);
  const sheetEntry = sheetLine === undefined ? undefined : entries.get(sheetLine.variantId);
  const positionSheet = usePositionSheet({
    draft,
    group: sheetGroup,
    item: sheetEntry?.item,
    onDraftChange,
    onGroupChange: (next) => setSheet({ pieces: next }),
    onClosed: (focus) => {
      setSheet(null);
      pendingFocusRef.current = focus;
      combos.settleAfterSheet();
    },
    say,
    setNotice,
    limitText: (reason) => LIMIT_TEXT[reason],
    labelOf,
  });

  // --- Speichern ---

  const answer = preview.state.kind === 'ready' ? preview.state.preview : null;
  const nameOfLine = (index: number): string => {
    const line = draft.lines[index];
    return line === undefined
      ? 'Ein Artikel'
      : (entries.get(line.variantId)?.item.name ?? 'Ein Artikel');
  };
  const previewReason = combos.blockOr(() =>
    answer === null ? null : previewBlockText(answer, nameOfLine),
  );
  const choiceReason = choiceBlockText(
    linesToCheckOf(ticket),
    (line) => entries.get(line.variantId)?.item,
  );
  const block = saveBlockOf(ticket, { connectionReason, previewReason, choiceReason });
  const minimum = answer === null ? null : minimumOf(answer);
  const sending = submission.kind === 'sending';
  const step: DraftStep = hasAddressStep(ticket) ? draft.step : 'items';
  const rejection = submission.kind === 'editing' ? submission.rejection : null;
  const savedNotice = useSavedNotice(submission, changedBon, order, onDone);

  const { loadCurrent, onSave, retry, askDiscard, askLeave, discardToChoiceRef } = useAmendSubmit({
    api,
    order,
    menuState,
    places,
    preview,
    ticketRef,
    setTicket,
    setOrder,
    setLatest,
    setNotice,
    openDiscard: setSheet,
    say,
    pendingFocusRef,
    block,
    step,
    goToStep,
    connectionReason,
    onSessionExpired,
    onSend,
    onLeave,
    onDone: savedNotice.done,
    onShowAreaChoice,
  });
  const { noticeOpen } = savedNotice;

  // „Weiter ändern“, Escape und die Zurück-Geste schließen die Rückfrage gleich: Der Fokus geht dorthin, wo es weitergeht.
  const keepEditing = () => {
    setSheet(null);
    pendingFocusRef.current = locked ? 'retry' : 'save';
  };
  const closeSheetByBack = () => (sheetGroup !== null ? positionSheet.onDone() : keepEditing());
  useEditorNavigation({
    sheetOpen,
    noticeOpen,
    backRef,
    logoRef,
    onCoverChange,
    onBack: () => {
      if (sheet !== null) closeSheetByBack();
      else askLeave(false);
    },
    onLogo: () => askLeave(true),
  });

  if (submission.kind === 'saved') {
    return (
      <AmendDone
        api={api}
        order={order}
        ticket={ticket}
        warned={submission.warnings.includes('below_minimum_order')}
        onSessionExpired={onSessionExpired}
        onDone={onDone}
        printer={printer}
        revision={submission.revision}
        printCopies={submission.printCopies}
        reprintNotice={submission.reprintNotice}
        changedBon={changedBon}
        onNoticeEnded={savedNotice.onEnded}
      />
    );
  }

  // --- Zeichnen ---

  const who = (
    <AmendTicketHead
      customer={order.customer}
      ticket={ticket}
      step={step}
      locked={locked}
      onChangeAddress={() => goToStep('customer', 'address')}
      onRemoveGone={removeGone}
    />
  );

  const staleNote =
    submission.kind === 'stale' ? (
      <div className="note note--error">
        <NoteIcon />
        <div>
          <b tabIndex={-1}>{REVISION_CHANGED_TEXT.replace(/\.$/, '')}</b>
          <span>{STALE_DETAIL_TEXT}</span>
        </div>
      </div>
    ) : null;

  const lockNote =
    submission.kind === 'locked' ? (
      <div className="note note--error">
        <NoteIcon />
        <div>
          <b tabIndex={-1}>{LOCK_NOTE[submission.reason].title}</b>
          <span>{LOCK_NOTE[submission.reason].detail}</span>
        </div>
        <div className="note__acts">
          {submission.reason === 'unclear' ? (
            <button
              ref={retryRef}
              type="button"
              className="btn btn--primary"
              aria-disabled={connectionReason !== null || undefined}
              aria-describedby={connectionReason === null ? undefined : whyId}
              onClick={retry}
            >
              Erneut versuchen
            </button>
          ) : null}
          <button
            ref={submission.reason === 'unclear' ? undefined : retryRef}
            type="button"
            className="btn"
            onClick={() => askDiscard(false)}
          >
            Eingabe verwerfen
          </button>
        </div>
      </div>
    ) : null;

  const actions = (
    <>
      {/* Stehen von Anfang an im Baum, damit ein Vorleser den ersten Hinweis ansagt. */}
      <div role="alert" className="ticket__alert">
        {lockNote}
        {staleNote}
      </div>
      <div role="status" className="ticket__notice">
        {rejection === null ? null : (
          <div className="note note--error">
            <NoteIcon />
            <div>
              <RejectionText rejection={rejection} />
            </div>
          </div>
        )}
      </div>
      <div className="sum">
        <span className="sum__hint">
          Bisher {formatCents(order.total_cents)} · der Server rechnet beim Speichern neu.
        </span>
        {minimum === null ? null : (
          <span className="sum__hint warn-note">
            Unter dem Mindestbestellwert von {formatCents(minimum)}. Speichern geht trotzdem
            (Änderung).
          </span>
        )}
        {order.manual_total === null ? null : (
          <span className="sum__hint warn-note">
            Der Gesamtpreis von Hand ({formatCents(order.total_cents)}) entfällt beim Speichern; es
            gilt die berechnete Summe.
          </span>
        )}
      </div>
      {submission.kind === 'stale' ? (
        // Außerhalb der Alarm-Region: Der Betrag steht da, angesagt wird er nicht.
        <div className="amend__current">
          {latest?.kind === 'ok' ? (
            <p className="sum__hint">Jetzt gilt: Summe {formatCents(latest.order.total_cents)}.</p>
          ) : null}
          {latest?.kind === 'failed' ? <p className="blocked">{CURRENT_UNREADABLE_TEXT}</p> : null}
          <button
            ref={retryRef}
            type="button"
            className="btn btn--primary btn--big"
            onClick={() => void loadCurrent()}
          >
            Aktuellen Stand laden
          </button>
        </div>
      ) : submission.kind === 'closed' || submission.kind === 'locked' ? (
        connectionReason === null || submission.kind === 'closed' ? null : (
          <p className="blocked" id={whyId}>
            {connectionReason}
          </p>
        )
      ) : needsNewAddress(ticket) && step === 'items' ? (
        // Steht hier statt „Änderung speichern“ und nimmt darum auch dessen Fokusziel.
        <button
          ref={saveRef}
          type="button"
          className="btn btn--primary btn--big ticket__next"
          onClick={() => goToStep('customer', 'address')}
        >
          <span>
            Weiter<span className="next__more">: Adresse</span>
          </span>
        </button>
      ) : (
        <>
          {block === null ? null : (
            <p className="blocked" id={whyId}>
              {block}
            </p>
          )}
          <button
            ref={saveRef}
            type="button"
            className="btn btn--primary btn--big ticket__create"
            aria-disabled={block !== null || sending || undefined}
            aria-busy={sending || undefined}
            aria-describedby={block === null ? undefined : whyId}
            onClick={onSave}
          >
            <TickIcon />
            <span>Änderung speichern</span>
          </button>
          {sending ? <p className="sum__hint">Wird gespeichert …</p> : null}
        </>
      )}
      {submission.kind === 'locked' ? null : (
        <button
          type="button"
          className="btn btn--big ticket__cancel"
          onClick={() => askLeave(false)}
        >
          Abbrechen
        </button>
      )}
    </>
  );

  return (
    <div ref={rootRef} className="new-order__page">
      {offline ? <ConnectionNote connection={connection} /> : null}
      {submission.kind === 'closed' ? (
        <div className="notes">
          <div className="note note--error" role="alert">
            <NoteIcon />
            <div>
              <b>Nicht gespeichert: Bestellung {order.order_number} ist nicht mehr offen</b>
              <span>Inzwischen geliefert, abgeholt oder storniert. Es wurde nichts geändert.</span>
            </div>
            <div className="note__acts">
              <button type="button" className="btn" onClick={onLeave}>
                Zur Übersicht
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <div className="order" inert={sheetOpen}>
        <div className="entry">
          <div className="entry__top">
            <div className="seg seg--type" role="group" aria-label="Bestellart">
              {ORDER_TYPES.map((type) => {
                const chosen = draft.orderType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    className="btn"
                    aria-pressed={chosen}
                    onClick={() => chooseType(type)}
                  >
                    {chosen ? <TickIcon /> : null}
                    {ORDER_TYPE_LABEL[type]}
                  </button>
                );
              })}
            </div>
            {hasAddressStep(ticket) ? (
              <div className="seg seg--steps" role="tablist" aria-label="Schritte">
                {STEPS.map((candidate, index) => {
                  const selected = step === candidate;
                  return (
                    <button
                      key={candidate}
                      ref={(el) => {
                        tabRefs.current[candidate] = el;
                      }}
                      type="button"
                      className="btn"
                      role="tab"
                      id={tabIds[candidate]}
                      aria-controls={selected ? panelId : undefined}
                      aria-selected={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => {
                        if (!selected) goToStep(candidate, { tab: candidate });
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
                        event.preventDefault();
                        const other = step === 'items' ? 'customer' : 'items';
                        goToStep(other, { tab: other });
                      }}
                    >
                      {selected ? <TickIcon /> : null}
                      <span className="step__no">{index + 1}</span> {STEP_LABEL[candidate]}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
          <div
            id={panelId}
            {...(hasAddressStep(ticket)
              ? { role: 'tabpanel', 'aria-labelledby': tabIds[step] }
              : {})}
            className={step === 'customer' ? 'panel panel--customer' : 'panel'}
          >
            {step === 'items' ? (
              <AmendItemsPanel
                headingId={menuHeadingId}
                query={query}
                offline={offline}
                menuState={menuState}
                menuItems={menuItems}
                search={search}
                lastReady={lastReady}
                searchSaidRef={searchSaidRef}
                chosenCategoryId={chosenCategoryId}
                blockedItemId={blockedItemId}
                searchRef={searchRef}
                resultsRef={resultsRef}
                setQuery={setQuery}
                setChosenCategoryId={setChosenCategoryId}
                setBlockedItemId={setBlockedItemId}
                say={say}
                add={add}
              />
            ) : (
              <div className="form">
                <DeliveryAddressSection
                  title={needsNewAddress(ticket) ? 'Adresse für die Lieferung' : 'Adresse ändern'}
                  intro={
                    needsNewAddress(ticket)
                      ? `Bisher ${ORDER_TYPE_LABEL[ticket.origin.orderType]}. Der Server prüft Liefergebiet und rechnet die Liefergebühr dazu.`
                      : 'Der Server prüft das Liefergebiet neu und rechnet Liefergebühr und Mindestbestellwert neu.'
                  }
                  api={api}
                  onSessionExpired={onSessionExpired}
                  onStreetPick={pickStreet}
                  address={draft.address}
                  places={places.state}
                  preview={preview.state}
                  locked={locked}
                  errors={addressErrorsOf(rejection)}
                  streetRef={streetRef}
                  houseNumberRef={houseNumberRef}
                  floorRef={floorRef}
                  placeRef={placeRef}
                  placeReadOnlyRef={placeReadOnlyRef}
                  onFieldChange={changeAddress}
                  onPlaceChange={choosePlace}
                  onRetryPlaces={() => {
                    places.retry();
                    placeRef.current?.focus();
                  }}
                  onMoreItems={() => goToStep('items', 'search')}
                  offline={offline}
                  closed={answer !== null && !answer.quote.open}
                  zoneNote={zoneToChooseText(ticket)}
                />
              </div>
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
          phone={who}
          onEditLine={locked ? undefined : openLine}
          editHint={step === 'items'}
          // Geschlossen und Mindestwert stehen hier nicht als Grund: Beides sperrt das Ändern nicht.
          reasonNamedBeside
          totalLabel="Neue Summe"
          timeHint={orderTimeHint(order, draft.orderType, timezone, openedAtMs)}
          emptyText="Keine Position mehr. Ganz absagen über „Stornieren“ in der Übersicht."
          actions={actions}
          combos={combos.ticket}
        />
      </div>
      {sheetGroup !== null && sheetLine !== undefined && sheetEntry !== undefined ? (
        <PositionSheet
          key={sheetGroup.itemId}
          item={sheetEntry.item}
          variant={sheetEntry.variant}
          categoryName={menuItems.get(sheetEntry.item.id)?.categoryName ?? ''}
          group={sheetGroup}
          line={sheetLine}
          preview={preview.state}
          amounts={pieceAmountsOf(
            draft,
            sheetGroup,
            serverLines,
            preview.state.kind === 'ready' && preview.state.preview.quote.goods.ok
              ? preview.state.preview.quote.goods.item_totals
              : [],
          )}
          notice={notice}
          combo={combos.sheetComboOf(sheetGroup)}
          {...positionSheet}
        />
      ) : sheet === 'discard' ? (
        <ConfirmSheet
          title="Änderung verwerfen?"
          confirmLabel="Verwerfen"
          backLabel="Weiter ändern"
          primary="back"
          onConfirm={() => {
            setSheet(null);
            onLeave();
            if (discardToChoiceRef.current) onShowAreaChoice();
          }}
          onBack={keepEditing}
        >
          <p className="sheet__hint">
            {submission.kind === 'locked'
              ? 'Erst im Detailblatt nachsehen, ob die Änderung schon gilt. Dort steht der Stand des Servers.'
              : submission.kind === 'stale'
                ? `Deine Änderung wird nicht gespeichert. Bestellung ${order.order_number} bleibt, wie sie jetzt ist.`
                : `Bestellung ${order.order_number} bleibt, wie sie war. Es wird nichts gespeichert und nichts gedruckt.`}
          </p>
        </ConfirmSheet>
      ) : null}
      <span role="status" className="visually-hidden">
        {said === null ? null : <span key={said.key}>{said.text}</span>}
      </span>
      <span role="status" className="visually-hidden">
        {combos.dissolvedSaid === null ? null : (
          <span key={combos.dissolvedSaid.key}>{combos.dissolvedSaid.text}</span>
        )}
      </span>
      {/* Steht von Anfang an im Baum, damit auch die erste Nachricht gehört wird. Nie mit Betrag. */}
      <span role="status" className="visually-hidden">
        {sumSaid.text === '' ? null : <span key={sumSaid.id}>{sumSaid.text}</span>}
      </span>
    </div>
  );
}

// Die Zone der Bestellung wird nicht mehr angeboten (ADR 0053): Die Annahme wählt neu.
function zoneToChooseText(ticket: AmendTicket): string | null {
  const zone = ticket.origin.zoneToChoose;
  return zone === null
    ? null
    : `Die Zone ${zone} wird nicht mehr angeboten. Bitte die Zone neu wählen.`;
}

// Ein geänderter Bon druckt nicht von selbst: Was zum Zettel dasteht, richtet sich danach, ob ein Drucker
// eingerichtet ist; ist der Zustand unbekannt, steht nur der Handgriff da.
function kitchenNoteSentence(printer: PrinterState | null | undefined, inAccess: boolean): string {
  const step = kitchenStep(inAccess);
  if (printer === null || printer === undefined)
    return `${step.charAt(0).toUpperCase()}${step.slice(1)}`;
  if (printer.state === 'none') return noPrinterText(inAccess);
  return `Der geänderte Bon wird nicht von selbst gedruckt: ${step}`;
}

// Was nach dem Speichern zum Bon dasteht (FA-11): Liegt ein Exemplar schon in der Küche, wird der geänderte Bon
// angeboten; wartet der Bon noch, druckt er ohnehin die neue Fassung; ist er gescheitert, bevor er je abgeholt wurde,
// steht das da. Sonst, oder ohne Stand vom Server, bleibt der Satz zum Zettel nach dem Druckerzustand.
type BonView = 'offer' | 'waiting' | 'failed' | 'sentence';

function bonViewOf(
  printCopies: readonly CopyPrintState[] | undefined,
  changedBon: OrderChangedBonApi | undefined,
): BonView {
  if (printCopies === undefined) return 'sentence';
  if (printCopies.some((copy) => copy.print === 'out')) {
    return changedBon === undefined ? 'sentence' : 'offer';
  }
  // Ein gescheitertes Exemplar braucht einen Menschen; es geht einem wartenden vor.
  if (printCopies.some((copy) => copy.print === 'failed')) return 'failed';
  return printCopies.some((copy) => copy.print === 'pending') ? 'waiting' : 'sentence';
}

function failedText(copy: PrintCopyLabel | null, order: OrderDetail): string {
  const bon = copy === null ? 'Bon' : `Bon „${COPY_NAME[copy]}“`;
  const first = needsAcknowledgement(order) ? 'erst in der Übersicht quittieren, dann ' : '';
  return `${bon} nicht gedruckt — ${first}erneut drucken unter „Heute“, Detailblatt der Bestellung, Abschnitt „Ausdrucken“.`;
}

// Liegt ein Exemplar draußen und ist ein anderes gescheitert, steht das Angebot da; das gescheiterte wird dazu genannt.
function failedBesideOffer(
  bonView: BonView,
  printCopies: readonly CopyPrintState[] | undefined,
): PrintCopyLabel | null {
  if (bonView !== 'offer') return null;
  return printCopies?.find((copy) => copy.print === 'failed')?.copy_label ?? null;
}

// Stand des Pflicht-Hinweises (ADR 0022 Punkt 9): offen, wie er endete, nicht protokollierbar oder gar nicht fällig.
// `after_acknowledging`: Der Bon kam ohne Quittieren (FA-06 2a), erst danach lässt sich neu drucken.
// `write_locked`: Im Betreiber-Zugriff ohne die Befugnis für Bons lehnte der Server jede Wahl ab.
// `unconfirmed_print`: unklar, ob „Drucken“ ankam — der geänderte Bon druckt dann vielleicht schon.
type NoticeState =
  | 'open'
  | Exclude<ReprintClosing, null>
  | 'after_acknowledging'
  | 'write_locked'
  | 'unconfirmed_print'
  | 'not_recorded'
  | 'unrecordable'
  // Beim Neulesen war die Bestellung nicht mehr zu finden.
  | 'gone'
  | 'none';

function initialNotice(
  reprintNotice: ReprintNotice | undefined,
  changedBon: OrderChangedBonApi | undefined,
  order: OrderDetail,
  bonLocked: boolean,
): NoticeState {
  if (reprintNotice === undefined) return 'none';
  if (needsAcknowledgement(order)) return 'after_acknowledging';
  if (bonLocked) return 'write_locked';
  return changedBon === undefined ? 'unrecordable' : 'open';
}

// Was die Übersicht nach dem Verlassen wissen muss — aus derselben Quelle wie der Satz der Seite (`endedTextOf`):
// Storniert oder beendet, ob es der Hinweis sagte oder das gelesene Detail, sagt die Übersicht das statt „geändert“.
// Sonst: Blieb die Wahl ohne sicheres Protokoll, lässt sie die Aufforderung stehen, bis sie das Detail neu gelesen hat.
function overviewClosingOf(
  notice: NoticeState | null,
  read: GetOrderDetailResult | null,
): ReprintClosing | undefined {
  if (notice === 'order_cancelled' || notice === 'order_ended') return notice;
  if (read?.status === 'ok' && isTerminalStatus(read.order.status)) {
    return settledElsewhereClosing(read.order.status);
  }
  if (notice === 'unconfirmed' || notice === 'unconfirmed_print') return 'unconfirmed';
  return notice === 'not_recorded' ? null : undefined;
}

// Steht die Bestellung nicht mehr offen — so endete der Hinweis, oder das gelesene Detail sagt es —, der Satz dazu;
// sonst `null`.
function endedTextOf(notice: NoticeState, read: GetOrderDetailResult | null): string | null {
  if (notice === 'order_cancelled' || notice === 'order_ended') return reprintDoneText(notice);
  if (read?.status !== 'ok' || !isTerminalStatus(read.order.status)) return null;
  return reprintDoneText(settledElsewhereClosing(read.order.status));
}

// Wie der Pflicht-Hinweis nach dem Speichern endete; solange er steht, verdeckt er den Kopf wie ein Blatt. Offen ist
// er ab dem Zeichnen, in dem die Antwort des Servers ihn bringt — nicht erst, wenn die Ansicht danach meldet. Wer die
// Ansicht danach verlässt, sagt der Übersicht, ob die Wahl ohne sicheres Protokoll blieb.
function useSavedNotice(
  submission: AmendSubmission,
  changedBon: OrderChangedBonApi | undefined,
  order: OrderDetail,
  onDone: (closing?: ReprintClosing) => void,
) {
  const bonLocked = useWriteLock('receipt') !== null;
  const [ended, setEnded] = useState<{ readonly closing: ReprintClosing | undefined } | null>(null);
  const noticeOpen =
    submission.kind === 'saved' &&
    initialNotice(submission.reprintNotice, changedBon, order, bonLocked) === 'open' &&
    ended === null;
  const onEnded = useCallback((closing: ReprintClosing | undefined) => setEnded({ closing }), []);
  return { noticeOpen, onEnded, done: () => onDone(ended?.closing) };
}

// Straße, Hausnummer und Ortsteil, wie gespeichert; die alte Adresse hält der Server nicht.
function storedAddressOf(read: GetOrderDetailResult | null): string | null {
  return read?.status === 'ok' ? formatAddressLine(read.order.customer?.address ?? null) : null;
}

// Was über dem Bon-Bereich zum Hinweis steht, sichtbar mit denselben Worten wie angesagt.
function NoticeOutcome({ notice, id }: { readonly notice: NoticeState; readonly id: string }) {
  if (notice === 'driver_informed' || notice === 'nothing_to_decide') {
    return <p>{reprintDoneText(notice)}</p>;
  }
  if (notice === 'not_recorded') return <p className="warn-note">{reprintDoneText(null)}</p>;
  if (notice === 'unconfirmed' || notice === 'unconfirmed_print') {
    return (
      <p className="warn-note" id={id}>
        {reprintDoneText('unconfirmed')}
      </p>
    );
  }
  if (notice === 'unrecordable') return <p className="warn-note">{NOTICE_UNRECORDABLE_TEXT}</p>;
  if (notice === 'after_acknowledging') {
    return (
      <p className="warn-note" id={id}>
        {NOTICE_AFTER_ACKNOWLEDGING_TEXT}
      </p>
    );
  }
  if (notice === 'write_locked') {
    return (
      <p className="warn-note" id={id}>
        {NOTICE_WRITE_LOCKED_TEXT}
      </p>
    );
  }
  if (notice === 'gone') return <p id={id}>{ORDER_GONE_TEXT}</p>;
  return null;
}

// Was nach dem Speichern zum Bon dasteht, ohne Pflicht-Hinweis oder nach dessen Wahl.
function BonArea({
  bonView,
  failedCopy,
  changedBon,
  order,
  revision,
  orderType,
  printer,
  onDone,
  onSessionExpired,
}: {
  readonly bonView: BonView;
  readonly failedCopy: PrintCopyLabel | null;
  readonly changedBon: OrderChangedBonApi | undefined;
  readonly order: OrderDetail;
  readonly revision: number;
  readonly orderType: OrderType;
  readonly printer: PrinterState | null | undefined;
  readonly onDone: () => void;
  readonly onSessionExpired: () => void;
}) {
  const kitchenId = useId();
  const inAccess = useInOperatorAccess();
  // Der Bon kam ohne Quittieren (FA-06 2a): Das Angebot lehnte der Server ab, bis quittiert ist.
  if (bonView === 'offer' && needsAcknowledgement(order)) {
    return (
      <>
        {failedCopy === null ? null : <p className="warn-note">{failedText(failedCopy, order)}</p>}
        <p className="warn-note" id={kitchenId}>
          {NOT_ACKNOWLEDGED_TEXT}
        </p>
        <FinishButton describedBy={kitchenId} onDone={onDone} />
      </>
    );
  }
  if (bonView === 'offer' && changedBon !== undefined) {
    return (
      <>
        {failedCopy === null ? null : <p className="warn-note">{failedText(failedCopy, order)}</p>}
        <ChangedBonOffer
          api={changedBon}
          orderId={order.id}
          revision={revision}
          orderType={orderType}
          onDone={onDone}
          onSessionExpired={onSessionExpired}
        />
      </>
    );
  }
  return (
    <>
      <p id={kitchenId}>
        {bonView === 'waiting'
          ? WAITING_TEXT
          : bonView === 'failed'
            ? failedText(null, order)
            : kitchenNoteSentence(printer, inAccess)}
      </p>
      <FinishButton describedBy={kitchenId} onDone={onDone} />
    </>
  );
}

function FinishButton({
  describedBy,
  onDone,
}: {
  readonly describedBy: string;
  readonly onDone: () => void;
}) {
  return (
    <div className="done__acts">
      {/* Der Handgriff hängt am Knopf: wer „Fertig“ tippt, hört vorher, was mit dem Zettel zu tun ist. */}
      <button
        type="button"
        className="btn btn--primary btn--big"
        aria-describedby={describedBy}
        onClick={onDone}
      >
        Fertig
      </button>
    </div>
  );
}

// Nach dem Speichern: alte und neue Summe vom Server. Liest das Detail einmal neu; steht es nicht, sagt die
// Seite das, statt einen Betrag zu raten. Darunter, was mit dem Bon ist; meldet der Server den Pflicht-Hinweis, steht
// er als Dialog darüber und ersetzt die Ansicht zum Bon, bis eine Wahl protokolliert ist. Solange er steht, meldet die
// Ansicht das nach oben (`onNoticeOpen`): Kopf, Zurück und Logo schließen dann nichts. Die Ansage nach der Wahl steht
// außerhalb des inerten Bereichs.
function AmendDone({
  api,
  order,
  ticket,
  warned,
  onSessionExpired,
  onDone,
  printer,
  revision,
  printCopies,
  reprintNotice,
  changedBon,
  onNoticeEnded,
}: {
  readonly api: NewOrderApi;
  readonly order: OrderDetail;
  readonly ticket: AmendTicket;
  readonly warned: boolean;
  readonly onSessionExpired: () => void;
  readonly onDone: (closing?: ReprintClosing) => void;
  // Ohne Angabe oder `null`: Zustand unbekannt.
  readonly printer: PrinterState | null | undefined;
  readonly revision: number;
  readonly printCopies: readonly CopyPrintState[] | undefined;
  readonly reprintNotice: ReprintNotice | undefined;
  readonly changedBon: OrderChangedBonApi | undefined;
  // Der Hinweis ist zu Ende (oder kam nie); mit dem, was die Übersicht danach sagt (`overviewClosingOf`).
  readonly onNoticeEnded: (closing: ReprintClosing | undefined) => void;
}) {
  const titleId = useId();
  const printingId = useId();
  const outcomeId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [read, setRead] = useState<GetOrderDetailResult | null>(null);
  const bonLocked = useWriteLock('receipt') !== null;
  const [notice, setNotice] = useState<NoticeState>(() =>
    initialNotice(reprintNotice, changedBon, order, bonLocked),
  );
  const closingForOverview = overviewClosingOf(notice, read);
  useEffect(() => {
    if (notice !== 'open') onNoticeEnded(closingForOverview);
  }, [notice, closingForOverview, onNoticeEnded]);
  const [said, setSaid] = useState('');
  // Kein Dialog hat die Aufforderung gesagt: einmal ansagen, nach dem Einhängen der Region.
  const silentFromStart = useRef(
    notice === 'unrecordable'
      ? NOTICE_UNRECORDABLE_TEXT
      : notice === 'after_acknowledging'
        ? NOTICE_AFTER_ACKNOWLEDGING_TEXT
        : notice === 'write_locked'
          ? NOTICE_WRITE_LOCKED_TEXT
          : null,
  );
  useEffect(() => {
    const text = silentFromStart.current;
    if (text === null) return;
    silentFromStart.current = null;
    queueMicrotask(() => setSaid(text));
  }, []);
  // Welche Exemplare „Drucken“ angefordert hat; der Satz danach nennt genau diese.
  const [copies, setCopies] = useState<ReprintCopies>('both');
  // Das neu gelesene Detail trägt keinen Hinweis mehr: Entschieden ist schon, anderswo, oder die Bestellung ist dort
  // storniert (Status des Details). Der alte gilt nicht weiter.
  const [settled, setSettled] = useState<SettledClosing | 'gone' | null>(null);
  if (settled !== null && notice === 'open') {
    setNotice(settled);
    setSaid(settled === 'gone' ? ORDER_GONE_TEXT : reprintDoneText(settled));
  }
  // Meldet der Dialog einen neueren Stand, liest die Seite das Detail neu: Adresse und Hinweis zum neuen Stand.
  const [reads, setReads] = useState(0);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  useEffect(() => {
    let current = true;
    void api
      .getOrderDetail(order.id)
      .catch((): GetOrderDetailResult => ({ status: 'error' }))
      .then((result) => {
        if (!current) return;
        // Scheitert ein erneutes Lesen, bleibt der zuletzt gelesene Stand stehen.
        setRead((last) => (result.status !== 'ok' && last?.status === 'ok' ? last : result));
        // Beendet schon beim ersten Lesen: Zu wählen gibt es nichts mehr, der Hinweis fragt nicht weiter. Sonst schließt
        // er erst, wenn ein erneutes Lesen keinen mehr trägt.
        if (result.status === 'ok' && isTerminalStatus(result.order.status)) {
          setSettled(settledElsewhereClosing(result.order.status));
        } else if (
          reads > 0 &&
          result.status === 'ok' &&
          result.order.reprint_notice === undefined
        ) {
          setSettled(settledElsewhereClosing(result.order.status));
        }
        if (reads > 0 && result.status === 'not_found') setSettled('gone');
        if (result.status === 'session_expired') onExpiredRef.current();
      })
      // Scheitert das Verarbeiten, lädt die Seite nicht ewig: Die Summe steht dann im Detailblatt.
      .catch(() => {
        if (current) setRead((last) => (last?.status === 'ok' ? last : { status: 'error' }));
      });
    return () => {
      current = false;
    };
  }, [api, order.id, reads]);
  useEffect(() => {
    // Mit offenem Hinweis liegt der Fokus im Dialog.
    if (notice === 'open') return;
    headingRef.current?.focus();
  }, [notice]);

  // Hat der Dialog das Ergebnis schon angesagt, sagt die Seite es nicht noch einmal.
  const decided = (closing: ReprintClosing, info?: ReprintClosedInfo) => {
    const unclearPrint = closing === 'unconfirmed' && info?.unclear === 'printed';
    if (info?.copies !== undefined) setCopies(info.copies);
    setNotice(unclearPrint ? 'unconfirmed_print' : (closing ?? 'not_recorded'));
    if (info?.said !== true) setSaid(reprintDoneText(closing, info?.copies));
  };
  const finish = () => onDone(closingForOverview);
  const readNotice = read?.status === 'ok' ? read.order.reprint_notice : undefined;
  const shownNotice = readNotice ?? reprintNotice;

  const { orderType } = ticket.draft;
  const switched = orderType !== ticket.origin.orderType;
  const bonView = bonViewOf(printCopies, changedBon);
  const ended = endedTextOf(notice, read);
  // Zeigt erst das gelesene Detail, dass die Bestellung nicht mehr offen ist, sagt die Seite es einmal an. Endete der
  // Hinweis selbst so (storniert, abgeschlossen), hat es schon der Dialog oder das Schließen des Hinweises gesagt.
  const [endSaid, setEndSaid] = useState(false);
  if (ended !== null && !endSaid && notice !== 'open') {
    setEndSaid(true);
    if (notice !== 'order_cancelled' && notice !== 'order_ended') setSaid(ended);
  }
  return (
    <div className="new-order__page">
      {/* Mit offenem Pflicht-Hinweis ist alles darunter unerreichbar, auch per Tab. */}
      <section className="done" aria-labelledby={titleId} inert={notice === 'open'}>
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>
          Bestellung {order.order_number} geändert
        </h2>
        {ended === null ? null : <p id={outcomeId}>{ended}</p>}
        <p>
          Neue Fassung gespeichert · {ORDER_TYPE_LABEL[orderType]}
          {switched ? ` statt ${ORDER_TYPE_LABEL[ticket.origin.orderType]}` : ''}
          {read?.status === 'ok'
            ? ` · ${totalLine(order.total_cents, read.order.total_cents)}`
            : ''}
          {ended === null
            ? '. Die Bestellung bleibt offen, Person und Uhrzeit stehen im Protokoll.'
            : '.'}
        </p>
        {read === null ? <p>Summe wird geladen …</p> : null}
        {read !== null && read.status !== 'ok' ? (
          <p className="warn-note">Summe gerade nicht abrufbar; sie steht im Detailblatt.</p>
        ) : null}
        {warned ? (
          <p className="warn-note">Unter dem Mindestbestellwert; bei einer Änderung erlaubt.</p>
        ) : null}
        {/* Steht die Bestellung nicht mehr offen, gilt nur dieser Satz: kein zweiter daneben, der anderes sagt. */}
        {ended === null ? <NoticeOutcome notice={notice} id={outcomeId} /> : null}
        {notice === 'printed' ? (
          <>
            <p id={printingId}>{reprintDoneText('printed', copies)}</p>
            <FinishButton describedBy={printingId} onDone={finish} />
          </>
        ) : null}
        {/* Kein zweites Angebot: Es hieße, einen vielleicht schon gedruckten Bon noch einmal zu drucken. */}
        {/* Ohne Bestellung gibt es keinen Bon mehr anzubieten, ein Storno bekommt keinen (ADR 0009). */}
        {notice === 'unconfirmed_print' ||
        notice === 'after_acknowledging' ||
        notice === 'write_locked' ||
        notice === 'gone' ||
        (ended !== null && notice !== 'open' && notice !== 'printed') ? (
          <FinishButton describedBy={outcomeId} onDone={finish} />
        ) : null}
        {notice !== 'open' &&
        notice !== 'printed' &&
        notice !== 'unconfirmed_print' &&
        notice !== 'after_acknowledging' &&
        notice !== 'write_locked' &&
        notice !== 'gone' &&
        ended === null ? (
          <BonArea
            bonView={bonView}
            failedCopy={failedBesideOffer(bonView, printCopies)}
            changedBon={changedBon}
            // Das neu gelesene Detail: Inzwischen kann ein anderes Gerät quittiert haben.
            order={read?.status === 'ok' ? read.order : order}
            revision={revision}
            orderType={orderType}
            printer={printer}
            onDone={finish}
            onSessionExpired={onSessionExpired}
          />
        ) : null}
      </section>
      {/* Nie inert: Die Ansage nach der Wahl kommt im selben Zug, in dem der Bereich darüber wieder erreichbar wird. */}
      <p role="status" className="visually-hidden">
        {said === '' ? null : <span key={said}>{said}</span>}
      </p>
      {notice === 'open' && shownNotice !== undefined && changedBon !== undefined ? (
        <ReprintNoticeDialog
          api={changedBon}
          orderId={order.id}
          orderNumber={order.order_number}
          notice={shownNotice}
          newAddress={storedAddressOf(read)}
          addressSeq={shownNotice.notice_seq}
          onDecided={decided}
          onSessionExpired={onSessionExpired}
          onNoticeChanged={() => setReads((count) => count + 1)}
        />
      ) : null}
    </div>
  );
}

// Gleicher Betrag ohne Pfeil: Ein „X → X“ läse sich wie eine Änderung, die es nicht gab.
function totalLine(before: Cents, after: Cents): string {
  return before === after
    ? `Summe ${formatCents(after)}`
    : `Summe ${formatCents(before)} → ${formatCents(after)}`;
}
