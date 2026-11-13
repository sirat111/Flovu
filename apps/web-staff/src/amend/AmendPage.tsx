import {
  choiceAskAfterAdd,
  choiceBlockText,
  choiceNamesOf,
  openChoiceText,
  sheetForNewChoice,
  withSize,
} from '../new-order/line-choices';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react';
import {
  OPEN_STATES,
  type AmendOrderBody,
  type Cents,
  type DeliveryPlace,
  type MenuItemSuggestion,
  type OrderDetail,
  type OrderingMenuItem,
  type OrderingMenuVariant,
  type OrderPreviewResponse,
  type OrderType,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { AmendOrderOutcome, GetOrderDetailResult } from '../api/orders';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import {
  BackIcon,
  BrandButton,
  NoteIcon,
  OfflineIcon,
  PenIcon,
  TickIcon,
  TrashIcon,
} from '../icons';
import { BlockedSaidRegion } from '../orders/BlockedSaidRegion';
import { KEY_REUSED_TEXT, type BlockedSaid } from '../orders/end-actions';
import { INVISIBLE_CHAR_TEXT, ORDER_TYPE_LABEL, formatCents } from '../orders/format';
import { ConfirmSheet } from '../new-order/ConfirmSheet';
import {
  DeliveryAddressSection,
  placeLabel,
  type AddressFieldErrors,
} from '../new-order/DeliveryFields';
import { PLACE_REJECTION_TEXT, placeSentence } from '../new-order/delivery-format';
import {
  ItemSearchField,
  ItemSearchResults,
  NO_SELECTABLE_TEXT,
  SEARCH_INVALID_TEXT,
  SEARCH_LIMITED_TEXT,
  hitsAnnouncement,
  searchFailedText,
} from '../new-order/ItemSearch';
import {
  ItemRow,
  MENU_OFFLINE_TEXT,
  MenuPanel,
  UNAVAILABLE_TEXT,
  itemLabel,
  unavailableHint,
} from '../new-order/MenuPanel';
import {
  LIMIT_TEXT,
  SEARCH_OFFLINE_TEXT,
  entriesByVariant,
  extrasOf,
  hitStateText,
  itemsById,
  lineLabel,
  removalsOf,
  type ItemOnMenu,
  type MenuEntry,
  useMenu,
  usePlaces,
} from '../new-order/NewOrderPage';
import {
  addItem,
  addressFieldOfPath,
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
  type AddressErrorField,
  type AddressField,
  type DraftEdit,
  type DraftStep,
  type OrderDraft,
  type PieceGroup,
  type StreetPlaceOutcome,
} from '../new-order/order-draft';
import { OrderTicket, matchingServerLines, type TicketLine } from '../new-order/OrderTicket';
import { orderTimeHint } from '../new-order/time-text';
import { PositionSheet } from '../new-order/PositionSheet';
import { pieceAmountsOf } from '../new-order/piece-amounts';
import { changedLineId, revealInOwnArea } from '../new-order/reveal-line';
import { useMenuSearch } from '../new-order/use-menu-search';
import { previewRejectionOf } from '../new-order/use-order-preview';
import { usePositionSheet } from '../new-order/use-position-sheet';
import { GONE_INGREDIENT_TEXT } from '../new-order/WithoutSection';
import { useSheetHistory } from '../new-order/use-sheet-history';
import { firstSumSaid, nextAmendSumSaid } from './amend-sum-said';
import {
  ADDRESS_MISSING_TEXT,
  REVISION_CHANGED_TEXT,
  ZONE_TO_CHOOSE_TEXT,
  addressChanged,
  applyAmendOutcome,
  beginAmendSend,
  closeAmendTicket,
  createAmendTicket,
  hasAddressStep,
  hasUnsavedChange,
  isTicketLocked,
  linesToCheckOf,
  needsNewAddress,
  previewBlockText,
  removeGoneLine,
  saveBlockOf,
  withDraft,
  zoneToChoose,
  type AmendRejection,
  type AmendTicket,
  type GoneLine,
  type GoneReason,
} from './amend-ticket';
import { useAmendPreview } from './use-amend-preview';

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

const LOCKED_TEXT = 'Der Zettel ist gesperrt, bis das Ergebnis klar ist.';
const CONTACT_TEXT = 'Kontakt hier nur zum Lesen.';
const GAP_TEXT = 'Adresse nachtragen: im Detailblatt der Übersicht.';
const ZONE_FLAG_TEXT = 'Zone neu wählen: Die Zone der Bestellung wird nicht mehr angeboten.';

const GONE_REASON_TEXT: Readonly<Record<GoneReason, string>> = {
  item: 'Artikel nicht mehr auf der Karte',
  variant: 'Größe nicht mehr auf der Karte',
  extra: 'Extra nicht mehr auf der Karte',
  ingredient: GONE_INGREDIENT_TEXT,
};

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

function rejectionText(rejection: AmendRejection): string {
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
    case 'unknown':
      return 'Der Server hat die Anfrage abgelehnt. Erneut versuchen; hilft das nicht, den Zettel in der Küche von Hand ergänzen.';
    // Führt schon im Zettel zu „nicht mehr offen“; hier nur, damit jeder Code einen Text hat.
    case 'not_amendable':
      return 'Die Bestellung ist nicht mehr offen.';
    default: {
      const unknown: never = rejection.error;
      return unknown;
    }
  }
}

function addressErrorsOf(rejection: AmendRejection | null): AddressFieldErrors {
  if (rejection === null) return {};
  const errors: Partial<Record<AddressErrorField, string>> = {};
  if (rejection.error === 'outside_delivery_area' || rejection.error === 'delivery_unavailable') {
    errors.place = placeSentence(rejection.error);
  }
  for (const path of rejection.paths) {
    const field = addressFieldOfPath(path);
    if (field !== undefined) errors[field] = INVISIBLE_CHAR_TEXT;
  }
  return errors;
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
  readonly onDone: () => void;
  // Tipp aufs Logo: zur Bereichswahl (ADR 0050), nach derselben Regel wie jedes andere Verlassen.
  readonly onShowAreaChoice: () => void;
  readonly previewDelayMs?: number;
  readonly searchDelayMs?: number;
}

export function AmendPage(props: AmendPageProps) {
  const { api, order, connection, onSessionExpired, onLeave, onShowAreaChoice, blockedSaid } =
    props;
  const titleId = useId();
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
    document.title = `Bestellung ${order.order_number} ändern · fluvo`;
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
  useSheetHistory(armed, () => {
    setArmed(false);
    backRef.current();
  });

  return (
    <section className="amend" aria-labelledby={titleId}>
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
        <BrandButton area="Annahme" onClick={() => logoRef.current()} />
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className="top__title">
          <PenIcon />
          Bestellung {order.order_number} ändern
        </h2>
      </header>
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
  );
}

function ConnectionNote({ connection }: { readonly connection: ConnectionStatus }) {
  return (
    <div className="notes">
      <div className="note note--error">
        <OfflineIcon />
        <div>
          <b>{connection === 'degraded' ? 'Server gestört.' : 'Keine Verbindung.'}</b>
          <span>
            Änderung erst mit Verbindung speichern; bis dahin den Zettel in der Küche von Hand
            ergänzen.
          </span>
        </div>
      </div>
    </div>
  );
}

type Sheet = 'discard' | { readonly pieces: PieceGroup };

// Was der Server nach einer fremden Änderung liest; steht nur daneben, solange der eigene Zettel gilt.
type LatestRead =
  { readonly kind: 'ok'; readonly order: OrderDetail } | { readonly kind: 'failed' };

const STALE_DETAIL_TEXT =
  'Nicht gespeichert: Auf einem anderen Gerät wurde gespeichert. Dein Zettel bleibt stehen, „Aktuellen Stand laden“ ersetzt ihn; deine Änderung geht dann verloren.';
const CURRENT_UNREADABLE_TEXT = 'Stand gerade nicht abrufbar. Erneut versuchen.';

type FocusTarget =
  | { readonly line: string }
  | { readonly edit: string }
  | { readonly tab: DraftStep }
  | 'ticket'
  | 'address'
  | 'save'
  | 'retry'
  | 'search';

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
  const connectionReason = connection === 'online' ? null : CONNECTION_REASON[connection];
  const [said, setSaid] = useState<{ readonly text: string; readonly key: number } | null>(null);
  const say = (text: string) => setSaid((last) => ({ text, key: (last?.key ?? 0) + 1 }));
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const sheetOpen = sheet !== null;
  useEffect(() => {
    onCoverChange(sheetOpen);
    return () => onCoverChange(false);
  }, [sheetOpen, onCoverChange]);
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
  // Nach jedem Laden der Karte: eine Wahl, deren Option oder Gruppe es nicht mehr gibt, fällt weg (ADR 0055).
  useEffect(() => {
    const current = ticketRef.current;
    if (isTicketLocked(current)) return;
    const next = withKnownChoices(current.draft, (line) =>
      entries
        .get(line.variantId)
        ?.item.choice_groups.flatMap((group) => group.choices.map((choice) => choice.id)),
    );
    if (next !== current.draft) setTicket(withDraft(current, next));
    // Nur bei einer neuen Karte; den Zettel liest der Effekt über die Ref.
  }, [entries]);
  const menuItems = useMemo(
    () =>
      menuState.state.kind === 'ready'
        ? itemsById(menuState.state.menu)
        : new Map<string, ItemOnMenu>(),
    [menuState.state],
  );
  // Stand der Summe ansagen, nachgeführt beim Zeichnen wie auf „Neue Bestellung“. Während die Verbindung geprüft
  // wird, schweigt sie: Ein Fehlschlag kann noch zur Störung gehören, die die Hülle ansagt (ADR 0045).
  const [sumSaid, setSumSaid] = useState(() => firstSumSaid(preview.versionKey));
  const nextSumSaid =
    connection === 'checking'
      ? sumSaid
      : nextAmendSumSaid(sumSaid, preview.state, preview.versionKey);
  if (nextSumSaid !== sumSaid) setSumSaid(nextSumSaid);
  const serverLines = matchingServerLines(preview.state, draft);
  const labelOf = (index: number): string => {
    const line = draft.lines[index];
    return lineLabel(
      line === undefined ? undefined : entries.get(line.variantId),
      serverLines?.[index],
      menuState.state,
    );
  };
  const lines: readonly TicketLine[] = draft.lines.map((line, index) => ({
    lineId: line.lineId,
    // Die Wahl nur mit ihrem Namen hinter Gericht und Größe (ADR 0055).
    label: [
      labelOf(index),
      ...choiceNamesOf(entries.get(line.variantId)?.item, line.choiceIds, serverLines?.[index]),
    ].join(', '),
    quantity: line.quantity,
    extras: [
      ...removalsOf(
        entries.get(line.variantId)?.item,
        line.removedIngredientIds,
        serverLines?.[index],
        menuState.state,
      ),
      ...extrasOf(
        entries.get(line.variantId)?.item,
        line.optionIds,
        serverLines?.[index],
        menuState.state,
      ),
    ],
    note: line.note.trim(),
    open: openChoiceText(entries.get(line.variantId)?.item, line),
  }));

  // Der Stand der Suche einmal, nie mit dem Begriff.
  const searchState = search.state;
  const searchTerm = query.trim();
  const searchSaidRef = useRef<string | null>(null);
  useEffect(() => {
    if (searchTerm === '' || offline) {
      searchSaidRef.current = null;
      return;
    }
    if (searchState.kind === 'idle' || searchState.kind === 'pending') return;
    if (searchState.kind === 'expired') return;
    const mark = `${searchTerm}|${searchState.kind}`;
    if (searchSaidRef.current === mark) return;
    searchSaidRef.current = mark;
    const text =
      searchState.kind === 'ready'
        ? hitsAnnouncement(searchState.suggestions.length)
        : searchState.kind === 'rate_limited'
          ? SEARCH_LIMITED_TEXT
          : searchState.kind === 'invalid'
            ? SEARCH_INVALID_TEXT
            : searchFailedText(searchState);
    setSaid((last) => ({ text, key: (last?.key ?? 0) + 1 }));
  }, [searchState, searchTerm, offline]);
  const [lastReady, setLastReady] = useState<Extract<
    typeof searchState,
    { readonly kind: 'ready' }
  > | null>(null);
  if (searchState.kind === 'ready' && searchState !== lastReady) setLastReady(searchState);
  if (searchState.kind === 'idle' && lastReady !== null) setLastReady(null);

  // Nach dem Zeichnen: Fokus auf das gemerkte Ziel und die zuletzt geänderte Position ins Bild.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    const root = rootRef.current;
    if (target === 'ticket') ticketHeadingRef.current?.focus();
    else if (target === 'save') saveRef.current?.focus();
    else if (target === 'retry') retryRef.current?.focus();
    else if (target === 'search') searchRef.current?.focus();
    else if (target === 'address') (streetRef.current ?? placeRef.current)?.focus();
    else if ('tab' in target) tabRefs.current[target.tab]?.focus();
    else {
      const selector =
        'line' in target
          ? `[data-line-id="${CSS.escape(target.line)}"]`
          : `[data-edit-line-id="${CSS.escape(target.edit)}"]`;
      const element = root?.querySelector<HTMLElement>(selector);
      if (element === null || element === undefined) ticketHeadingRef.current?.focus();
      else element.focus();
    }
  });
  useLayoutEffect(() => {
    const lineId = revealLineRef.current;
    revealLineRef.current = null;
    if (lineId === null) return;
    const area = rootRef.current?.querySelector('.ticket');
    const row = area
      ?.querySelector(`[data-line-id="${CSS.escape(lineId)}"]`)
      ?.closest('.cart__line');
    if (area !== null && area !== undefined && row !== null && row !== undefined) {
      revealInOwnArea(row, area);
    }
  });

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
  const previewReason = answer === null ? null : previewBlockText(answer, nameOfLine);
  const choiceReason = choiceBlockText(
    linesToCheckOf(ticket),
    (line) => entries.get(line.variantId)?.item,
  );
  const block = saveBlockOf(ticket, { connectionReason, previewReason, choiceReason });
  const minimum = answer === null ? null : minimumOf(answer);
  const sending = submission.kind === 'sending';
  const step: DraftStep = hasAddressStep(ticket) ? draft.step : 'items';
  const rejection = submission.kind === 'editing' ? submission.rejection : null;

  // Was jetzt gilt, vom Server. Ist die Bestellung nicht mehr offen, gibt es nichts mehr zu speichern.
  const readCurrent = async (): Promise<OrderDetail | null> => {
    let result: GetOrderDetailResult;
    try {
      result = await api.getOrderDetail(order.id);
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, gilt der Stand als nicht abrufbar.
      result = { status: 'error' };
    }
    if (result.status === 'session_expired') {
      onSessionExpired();
      return null;
    }
    if (
      result.status === 'not_found' ||
      (result.status === 'ok' && !OPEN_STATES.includes(result.order.status))
    ) {
      setTicket(closeAmendTicket(ticketRef.current));
      return null;
    }
    if (result.status !== 'ok') {
      setLatest({ kind: 'failed' });
      say(CURRENT_UNREADABLE_TEXT);
      return null;
    }
    setLatest({ kind: 'ok', order: result.order });
    return result.order;
  };

  // Nur auf ausdrücklichen Tipp: Der Zettel entsteht neu aus dem aktuellen Stand, die eigene Eingabe geht.
  const loadCurrent = async () => {
    const fresh = await readCurrent();
    if (fresh === null || menuState.state.kind !== 'ready') return;
    setOrder(fresh);
    setLatest(null);
    setNotice(null);
    setTicket(
      createAmendTicket(
        fresh,
        menuState.state.menu,
        places.state.kind === 'ready' ? places.state.places : null,
      ),
    );
    say('Aktueller Stand geladen.');
    pendingFocusRef.current = 'ticket';
  };

  const send = async (key: string) => {
    const begun = beginAmendSend(ticketRef.current, key);
    if (begun === null) return;
    setTicket(begun.ticket);
    say('Änderung wird gespeichert …');
    const outcome = await onSend(begun.body);
    // Nichts ging hinaus: Wie bei einer abgelaufenen Sitzung gilt der Stand vor dem Senden weiter.
    const next = applyAmendOutcome(
      ticketRef.current,
      begun.body,
      outcome ?? { status: 'session_expired' },
    );
    setTicket(next);
    if (next.submission.kind === 'locked') pendingFocusRef.current = 'retry';
    if (next.submission.kind === 'stale') {
      pendingFocusRef.current = 'retry';
      void readCurrent();
    }
    if (next.submission.kind === 'editing' && next.submission.rejection !== null) {
      // Die Karte kann sich geändert haben: Die Vorschau sagt danach, welche Position es ist.
      preview.retry();
      pendingFocusRef.current =
        addressErrorsOf(next.submission.rejection).place !== undefined ? 'address' : 'save';
    }
  };

  const onSave = () => {
    if (ticketRef.current.submission.kind !== 'editing') return;
    if (block !== null) {
      say(block);
      // Die fehlende Adresse steht im anderen Schritt: dorthin, sonst hülfe der Tipp nicht weiter.
      if ((block === ADDRESS_MISSING_TEXT || block === ZONE_TO_CHOOSE_TEXT) && step === 'items') {
        goToStep('customer', 'address');
      }
      return;
    }
    void send(crypto.randomUUID());
  };

  const retry = () => {
    if (connectionReason !== null) {
      say(connectionReason);
      return;
    }
    // `key` wird im gesperrten Zettel nicht gebraucht: Es geht derselbe Body hinaus.
    void send('');
  };

  // Wohin „Verwerfen“ führt; jede Rückfrage setzt es beim Öffnen neu.
  const discardToChoiceRef = useRef(false);
  const askDiscard = (toChoice: boolean) => {
    discardToChoiceRef.current = toChoice;
    setSheet('discard');
  };

  // „Abbrechen“, „Übersicht“ und Logo: ohne etwas Ungespeichertes sofort, sonst mit Rückfrage. Läuft die Anfrage,
  // bleibt die Ansicht stehen, bis die Antwort da ist. Das Logo führt danach zur Bereichswahl (ADR 0050).
  const askLeave = (toChoice: boolean) => {
    const current = ticketRef.current;
    if (current.submission.kind === 'sending') {
      say('Bitte warten, die Änderung wird gespeichert.');
      return;
    }
    if (current.submission.kind === 'saved') {
      onDone();
      if (toChoice) onShowAreaChoice();
      return;
    }
    if (hasUnsavedChange(current)) {
      askDiscard(toChoice);
      return;
    }
    onLeave();
    if (toChoice) onShowAreaChoice();
  };

  const closeSheetByBack = () => {
    if (sheetGroup !== null) positionSheet.onDone();
    else setSheet(null);
  };
  useLayoutEffect(() => {
    backRef.current = () => {
      if (sheet !== null) closeSheetByBack();
      else askLeave(false);
    };
    logoRef.current = () => askLeave(true);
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
      />
    );
  }

  // --- Suche und Treffer ---

  const hitRow = (hit: MenuItemSuggestion) => {
    const known = menuItems.get(hit.item_id);
    if (known === undefined) {
      return (
        <li key={hit.item_id} className="item item--off">
          <span className="item__no">{hit.item_number ?? ''}</span>
          <span className="item__name">
            {hit.name}
            <span className="item__state">{hitStateText(menuState.state)}</span>
          </span>
        </li>
      );
    }
    const item = { ...known.item, available: hit.available };
    return (
      <ItemRow
        key={item.id}
        item={item}
        onAdd={(chosen, variant) => add(chosen, variant, true)}
        blocked={
          item.id === blockedItemId ? (
            <p className="blocked item__blocked">{unavailableHint(item)}</p>
          ) : null
        }
      />
    );
  };

  const keepTyping = (event: MouseEvent<HTMLDivElement>) => {
    const field = searchRef.current;
    if (field === null || document.activeElement !== field) return;
    if (event.target instanceof Element && event.target.closest('button') !== null) {
      event.preventDefault();
    }
  };

  // --- Zeichnen ---

  const customer = order.customer;
  const addressLine = whoAddress(ticket);
  const gap = ticket.origin.addressGap && draft.orderType === 'delivery';
  const zoneFlag = zoneToChoose(ticket);
  const who = (
    <div className="who ticket__who">
      {customer?.contact_name === null || customer?.contact_name === undefined ? null : (
        <p>{customer.contact_name}</p>
      )}
      {customer?.contact_phone === null || customer?.contact_phone === undefined ? null : (
        <p>{customer.contact_phone}</p>
      )}
      {addressLine === null && !gap ? null : (
        <p className="who__addr">
          <span>
            {addressLine ?? 'ohne Adresse'}
            {addressChanged(ticket) ? (
              <>
                {' '}
                <b className="who__new">neu</b>
              </>
            ) : null}
            {gap ? <span className="warn-note ticket__flag">{GAP_TEXT}</span> : null}
            {zoneFlag ? <span className="warn-note ticket__flag">{ZONE_FLAG_TEXT}</span> : null}
          </span>
          {step === 'items' && !gap && !locked ? (
            <button type="button" className="btn" onClick={() => goToStep('customer', 'address')}>
              {/* Der ganze Name in einem Stück: Ein versteckter Zusatz allein bekäme in Chrome ein Leerzeichen
                  davor, weil der Baustein ihn absolut setzt. */}
              <span aria-hidden="true">Ändern</span>
              <span className="visually-hidden">Ändern: Adresse</span>
            </button>
          ) : null}
        </p>
      )}
      <p className="form__hint">{CONTACT_TEXT}</p>
      {ticket.gone.length === 0 ? null : (
        <ul className="cart amend__gone" aria-label="Nicht mehr auf der Karte">
          {ticket.gone.map((line) => (
            <li key={line.id} className="cart__line">
              <span className="qty__n">{line.quantity}</span>
              <div className="cart__what">
                <span className="cart__name">{line.label}</span>
                <small className="cart__off">{GONE_REASON_TEXT[line.reason]}</small>
                {line.extras.length === 0 ? null : <small>{line.extras.join(', ')}</small>}
                {line.note === '' ? null : <small className="itemnote">Notiz: {line.note}</small>}
              </div>
              <button type="button" className="btn" onClick={() => removeGone(line)}>
                <TrashIcon />
                <span className="visually-hidden">Entfernen: {line.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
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
              <b>Nicht gespeichert: {rejectionText(rejection)}</b>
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
        <button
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
              <section aria-labelledby={menuHeadingId} className="panel">
                <h3 id={menuHeadingId} className="visually-hidden">
                  Karte
                </h3>
                <ItemSearchField
                  query={query}
                  inputRef={searchRef}
                  resultsRef={resultsRef}
                  onChange={(next) => {
                    setQuery(next);
                    setBlockedItemId(null);
                  }}
                  onClear={() => {
                    setQuery('');
                    setBlockedItemId(null);
                    searchRef.current?.focus();
                    say('Suche geleert');
                  }}
                  onNoSelectable={() => say(NO_SELECTABLE_TEXT)}
                />
                {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- nur das Halten des Fokus beim Antippen, keine eigene Bedienung */}
                <div ref={resultsRef} className="results" onMouseDown={keepTyping}>
                  {query.trim() !== '' && offline ? (
                    <p className="results__head">{SEARCH_OFFLINE_TEXT}</p>
                  ) : query.trim() === '' ? (
                    <MenuPanel
                      state={menuState.state}
                      offline={offline}
                      chosenCategoryId={chosenCategoryId}
                      blockedItemId={blockedItemId}
                      onChooseCategory={(id) => {
                        setChosenCategoryId(id);
                        setBlockedItemId(null);
                      }}
                      onAdd={(item, variant) => add(item, variant)}
                      onRetry={menuState.retry}
                    />
                  ) : (
                    <ItemSearchResults
                      state={search.state}
                      lastReady={lastReady}
                      rows={(suggestions) => suggestions.map(hitRow)}
                      menuNote={
                        menuState.state.kind === 'failed' && offline ? (
                          <p className="results__head">{MENU_OFFLINE_TEXT}</p>
                        ) : null
                      }
                      onRetry={() => {
                        searchSaidRef.current = null;
                        search.retry();
                        searchRef.current?.focus();
                      }}
                    />
                  )}
                </div>
              </section>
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
          onBack={() => {
            setSheet(null);
            pendingFocusRef.current = locked ? 'retry' : 'save';
          }}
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

function whoAddress(ticket: AmendTicket): string | null {
  const { draft } = ticket;
  if (draft.orderType !== 'delivery') return null;
  const { street, houseNumber, floor, place } = draft.address;
  // Ist die Zone neu zu wählen (ADR 0053), steht die Adresse ohne Zone da; den Grund sagt ein eigener Hinweis.
  if (place === null && !zoneToChoose(ticket)) return null;
  const line = [
    `${street.trim()} ${houseNumber.trim()}`.trim(),
    place === null ? '' : placeLabel(place),
  ]
    .filter((part) => part !== '')
    .join(', ');
  return floor.trim() === '' ? line : `${line} · ${floor.trim()}`;
}

// Nach dem Speichern: alte und neue Summe vom Server. Liest das Detail einmal neu; steht es nicht, sagt die
// Seite das, statt einen Betrag zu raten. Der geänderte Bon gehört zum Druck-Modul und steht hier nicht.
function AmendDone({
  api,
  order,
  ticket,
  warned,
  onSessionExpired,
  onDone,
}: {
  readonly api: NewOrderApi;
  readonly order: OrderDetail;
  readonly ticket: AmendTicket;
  readonly warned: boolean;
  readonly onSessionExpired: () => void;
  readonly onDone: () => void;
}) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [read, setRead] = useState<GetOrderDetailResult | null>(null);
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
        if (result.status === 'session_expired') onExpiredRef.current();
        setRead(result);
      });
    return () => {
      current = false;
    };
  }, [api, order.id]);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const { orderType } = ticket.draft;
  const switched = orderType !== ticket.origin.orderType;
  return (
    <div className="new-order__page">
      <section className="done" aria-labelledby={titleId}>
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>
          Bestellung {order.order_number} geändert
        </h2>
        <p>
          Neue Fassung gespeichert · {ORDER_TYPE_LABEL[orderType]}
          {switched ? ` statt ${ORDER_TYPE_LABEL[ticket.origin.orderType]}` : ''}
          {read?.status === 'ok'
            ? ` · Summe ${formatCents(order.total_cents)} → ${formatCents(read.order.total_cents)}`
            : ''}
          . Die Bestellung bleibt offen, Person und Uhrzeit stehen im Protokoll.
        </p>
        {read === null ? <p>Summe wird geladen …</p> : null}
        {read !== null && read.status !== 'ok' ? (
          <p className="warn-note">Summe gerade nicht abrufbar; sie steht im Detailblatt.</p>
        ) : null}
        {warned ? (
          <p className="warn-note">Unter dem Mindestbestellwert; bei einer Änderung erlaubt.</p>
        ) : null}
        <p>Der Bon-Druck ist noch nicht eingerichtet: den Zettel in der Küche von Hand ergänzen.</p>
        <div className="done__acts">
          <button type="button" className="btn btn--primary btn--big" onClick={onDone}>
            Fertig
          </button>
        </div>
      </section>
    </div>
  );
}
