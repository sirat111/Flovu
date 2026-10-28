import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import {
  MAX_ORDER_POSITIONS,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_QUANTITY,
  type MenuItemSuggestion,
  type OrderingMenu,
  type OrderingMenuItem,
  type OrderingMenuOption,
  type OrderingMenuVariant,
  type OrderType,
  type QuoteLine,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, CreateRejectionCode, NewOrderApi } from '../api/new-order';
import { NoteIcon, TickIcon } from '../icons';
import { ORDER_TYPE_LABEL, formatBusinessDay } from '../orders/format';
import { toLoadFailure } from '../today/load-failure';
import {
  ItemRow,
  MenuPanel,
  UNAVAILABLE_TEXT,
  itemLabel,
  menuAnnouncement,
  unavailableHint,
  type MenuState,
} from './MenuPanel';
import {
  ItemSearchField,
  ItemSearchResults,
  NO_SELECTABLE_TEXT,
  SEARCH_INVALID_TEXT,
  SEARCH_LIMITED_TEXT,
  hitsAnnouncement,
  searchFailedText,
} from './ItemSearch';
import { EXTRAS_LIMIT_TEXT, PositionSheet } from './PositionSheet';
import { useMenuSearch } from './use-menu-search';
import { ConfirmSheet } from './ConfirmSheet';
import {
  CUSTOMER_FIELD_LABEL,
  CustomerStep,
  PhoneField,
  fieldErrorText,
  type CustomerFieldErrors,
} from './CustomerFields';
import { OrderConfirmation } from './OrderConfirmation';
import { articleCount, draftLabel } from './draft-label';
import {
  addItem,
  addOption,
  changeQuantity,
  hasContent,
  isLocked,
  isUnclearLock,
  mergeTwins,
  removeLine,
  removeOption,
  setCustomerField,
  setLineNote,
  setOrderType,
  setStep,
  type CustomerField,
  type DraftStep,
  type DraftEdit,
  type DraftEditFailure,
  type DraftRejection,
  type LockReason,
  type OrderDraft,
} from './order-draft';
import { useCreateOrder } from './use-create-order';
import {
  NOTHING_SAID,
  OrderTicket,
  matchingServerLines,
  nextSumAnnouncement,
  type SumSaid,
  type TicketLine,
} from './OrderTicket';
import {
  createPreviewMemo,
  useOrderPreview,
  type OrderPreviewState,
  type PreviewMemo,
} from './use-order-preview';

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
// zusammengefasst, der Fokus geht zurück auf die Position. Kein Inhalt, auch kein Suchbegriff, geht in
// Adresse, Konsole oder Browser-Speicher (Regel 8).

const ORDER_TYPES: readonly OrderType[] = ['delivery', 'pickup', 'takeaway'];

const LIMIT_TEXT: Readonly<Record<DraftEditFailure, string>> = {
  position_limit: `Höchstens ${MAX_ORDER_POSITIONS} Positionen je Bestellung.`,
  quantity_limit: `Menge höchstens ${MAX_POSITION_QUANTITY} je Position.`,
  option_limit: EXTRAS_LIMIT_TEXT,
  unknown_line: 'Diese Position steht nicht mehr auf dem Zettel.',
  field_limit: 'Zu lang für dieses Feld.',
  locked: 'Die Bestellung ist abgeschickt; der Zettel ist bis zum Ergebnis gesperrt.',
};

// Anlegen (Abholung und Mitnehmen). Lieferung legt erst die Scheibe mit der Ortswahl an; bis dahin ist
// der Knopf da, aber als nicht verfügbar markiert und nennt den Grund — wie der Prototyp jedes noch nicht
// mögliche Anlegen zeigt.
const NO_ITEMS_TEXT = 'Noch kein Artikel auf dem Zettel.';
const DELIVERY_TEXT =
  'Lieferung lässt sich hier noch nicht anlegen (Ort und Adresse folgen). Bis dahin auf Papier aufnehmen.';

// Feldpfade des Servers, die ein Kundenfeld meinen. `Map` statt Objekt: ein Pfad wie `constructor` darf
// nie auf etwas Geerbtes treffen.
const FIELD_OF_PATH: ReadonlyMap<string, CustomerField> = new Map<string, CustomerField>([
  ['contact_name', 'name'],
  ['contact_phone', 'phone'],
  ['note', 'note'],
]);

// Position (1-basiert) aus einem Pfad wie `items.2.quantity`.
function positionOfPath(path: string): number | null {
  const index = /^items\.(\d+)(\.|$)/.exec(path)?.[1];
  return index === undefined ? null : Number(index);
}

// Grund einer sicheren Ablehnung, mit nächstem Schritt; vollständig je Code. Nie ein Wert aus der
// Eingabe (Regel 8) — nur Feldname oder Nummer der Position.
function rejectionReason(rejection: DraftRejection): string {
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
      const position = path === undefined ? null : positionOfPath(path);
      if (position !== null) {
        return `Position ${position + 1} ist so nicht möglich. Menge prüfen, dann erneut anlegen.`;
      }
      return 'eine Angabe ist so nicht möglich. Angaben prüfen, dann erneut anlegen.';
    }
    case 'closed':
      return 'das Restaurant hat gerade geschlossen. Auf Papier aufnehmen oder später erneut anlegen.';
    case 'below_minimum_order':
      return 'unter dem Mindestbestellwert. Artikel ergänzen, dann erneut anlegen.';
    case 'outside_delivery_area':
      return 'außerhalb des Liefergebiets. Als Abholung aufnehmen.';
    case 'delivery_unavailable':
      return 'Lieferung dorthin ist nicht eingerichtet. Als Abholung aufnehmen.';
    case 'forbidden_origin':
      return 'die Anfrage kam nicht von dieser Seite. Seite neu laden, dann erneut anlegen.';
    case 'unknown':
      return 'der Server hat die Anfrage abgelehnt. Erneut anlegen; hilft das nicht, auf Papier aufnehmen.';
    default: {
      const unknown: never = rejection.error;
      return unknown;
    }
  }
}

function isLineError(error: CreateRejectionCode): boolean {
  return error === 'item_unavailable' || error === 'not_found' || error === 'price_missing';
}

// Meldung am Feld für jeden beanstandeten Kundenpfad.
function fieldErrorsOf(rejection: DraftRejection | null): CustomerFieldErrors {
  if (rejection === null) return {};
  const errors: Partial<Record<CustomerField, string>> = {};
  for (const path of rejection.paths) {
    const field = FIELD_OF_PATH.get(path);
    if (field !== undefined) {
      errors[field] = fieldErrorText(field);
    }
  }
  return errors;
}

// Hinweis zu einem gesperrten Entwurf: Titel und Satz je Sperrgrund.
const LOCK_TEXT: Readonly<Record<LockReason, { readonly title: string; readonly detail: string }>> =
  {
    unclear: {
      title: 'Unklar, ob die Bestellung angelegt ist',
      detail:
        'Keine sichere Antwort vom Server. „Erneut versuchen“ schickt genau diese Bestellung noch einmal — sie entsteht nur einmal. Bis dahin ist der Zettel gesperrt.',
    },
    replay_rejected: {
      title: 'Unklar, ob die Bestellung angelegt ist',
      detail:
        'Der Server lehnt die Wiederholung ab. In der Übersicht prüfen, ob die Bestellung schon da ist. Sonst die Eingabe verwerfen und auf Papier aufnehmen.',
    },
    session_expired: {
      title: 'Nicht angelegt, bitte erneut senden',
      detail:
        'Die Anmeldung war abgelaufen; die Bestellung ist nicht beim Server angekommen. „Erneut versuchen“ schickt sie mit denselben Angaben.',
    },
    rejected: {
      title: 'Nicht angelegt',
      detail:
        'Der Server hat die Bestellung abgelehnt; sie ist nicht angelegt. Eine Bestellung vom Vortag wird nicht mehr gesendet — bei Bedarf neu aufnehmen.',
    },
  };

// Rückfrage vor dem Verwerfen einer änderbaren Eingabe (Prototyp `confirmSheet`): nichts ist abgeschickt,
// nur der Zettel geht verloren.
function editingDiscardText(count: number): string {
  const lost =
    count === 0
      ? 'Die Angaben gehen verloren.'
      : `${count} Artikel auf dem Zettel ${count === 1 ? 'geht' : 'gehen'} verloren.`;
  return `${lost} Es wird nichts angelegt und nichts gedruckt.`;
}

// Rückfrage vor dem Verwerfen einer gesperrten Eingabe. Nach 401 beim ersten Senden ist sicher nichts
// angelegt; sonst ist offen, ob die Bestellung entstand.
const DISCARD_TEXT: Readonly<Record<LockReason, string>> = {
  unclear:
    'Erst in der Übersicht nachsehen, ob die Bestellung schon da ist. Sonst auf Papier aufnehmen.',
  replay_rejected:
    'Erst in der Übersicht nachsehen, ob die Bestellung schon da ist. Sonst auf Papier aufnehmen.',
  session_expired:
    'Sicher nicht angelegt. Die Angaben gehen verloren; bei Bedarf auf Papier aufnehmen.',
  rejected: 'Sicher nicht angelegt. Die Angaben gehen verloren; bei Bedarf auf Papier aufnehmen.',
};

// Gesperrt und vom Vortag: nicht mehr senden — eine Bestellung von gestern gehört nicht in den neuen Tag.
// Die Übersicht zeigt offene Bestellungen jedes Tages, ältere mit „Vortag“; erledigte vom Vortag zeigt
// keine Ansicht der Annahme — der Text sagt deshalb, was dann zu tun ist.
const CARRIED_DETAIL =
  'Nicht mehr senden. Offene Bestellungen vom Vortag stehen in der Übersicht mit „Vortag“ — steht sie dort, ist sie angelegt. Steht sie nicht da, kann sie schon erledigt oder nie angelegt sein: erst beim Inhaber nachfragen, nur wenn sie fehlt, neu aufnehmen.';

// Vom Vortag und sicher nicht angelegt (abgelehnt oder nach abgelaufener Anmeldung): nicht mehr senden.
const CARRIED_NOT_CREATED_DETAIL =
  'Sie ist nicht angelegt. Eine Bestellung vom Vortag wird nicht mehr gesendet — bei Bedarf neu aufnehmen.';

// Das Senden durfte nicht beginnen, weil sich der Entwurf inzwischen geändert hat.
const STALE_TEXT = 'Die Eingabe hat sich gerade geändert. Bitte noch einmal „Bestellung anlegen“.';

interface MenuEntry {
  readonly item: OrderingMenuItem;
  readonly variant: OrderingMenuVariant;
}

function entriesByVariant(menu: OrderingMenu): ReadonlyMap<string, MenuEntry> {
  const entries = new Map<string, MenuEntry>();
  for (const category of menu.categories) {
    for (const item of category.items) {
      for (const variant of item.variants) entries.set(variant.id, { item, variant });
    }
  }
  return entries;
}

const NO_ENTRIES: ReadonlyMap<string, MenuEntry> = new Map<string, MenuEntry>();

interface ItemOnMenu {
  readonly item: OrderingMenuItem;
  readonly categoryId: string;
  readonly categoryName: string;
}

// Artikel der geladenen Karte nach ID: die Treffer der Suche tragen keine Größen.
function itemsById(menu: OrderingMenu): ReadonlyMap<string, ItemOnMenu> {
  const items = new Map<string, ItemOnMenu>();
  for (const category of menu.categories) {
    for (const item of category.items) {
      items.set(item.id, { item, categoryId: category.id, categoryName: category.name });
    }
  }
  return items;
}

const NO_ITEMS: ReadonlyMap<string, ItemOnMenu> = new Map<string, ItemOnMenu>();

// Gewählte Extras einer Position als „+ Name“: aus der Karte (in deren Reihenfolge; ein Extra, das nicht
// mehr darauf steht, als solches benannt), sonst aus der Rechnung des Servers, sonst ein Hinweis — nie
// still nichts, wenn Extras gewählt sind.
function extrasOf(
  item: OrderingMenuItem | undefined,
  optionIds: readonly string[],
  serverLine: QuoteLine | undefined,
  menu: MenuState,
): string[] {
  if (optionIds.length === 0) return [];
  if (item !== undefined) {
    const known = item.options
      .filter((option) => optionIds.includes(option.id))
      .map((option) => `+ ${option.name}`);
    const gone = optionIds.filter((id) => !item.options.some((option) => option.id === id));
    return [...known, ...gone.map(() => '+ Extra (nicht mehr auf der Karte)')];
  }
  if (serverLine !== undefined && serverLine.options_snapshot.length > 0) {
    return serverLine.options_snapshot.map((option) => `+ ${option.name}`);
  }
  return [menu.kind === 'ready' ? 'Extras gewählt' : 'Extras gewählt, Karte nicht geladen'];
}

// Verlaufseintrag eines offenen Positionsblatts (gleiche Adresse, nur ein Merker im Zustand).
const SHEET_ENTRY = 'fluvoSheet';

function isSheetEntry(state: unknown): boolean {
  return typeof state === 'object' && state !== null && SHEET_ENTRY in state;
}

// Nur den eigenen Eintrag, und nur solange er der aktuelle ist: eine inzwischen gewechselte Adresse
// bleibt unberührt.
function neutralizeSheetEntry(): void {
  if (isSheetEntry(window.history.state)) window.history.replaceState(null, '');
}

// Stand eines Treffers ohne Größen aus der Karte.
function hitStateText(menu: MenuState): string {
  if (menu.kind === 'ready') return 'nicht auf der geladenen Karte';
  if (menu.kind === 'loading') return 'Karte wird geladen';
  return 'Karte nicht geladen';
}

const NOTE_LIMIT_TEXT = `Notiz: höchstens ${MAX_POSITION_NOTE_LENGTH} Zeichen erreicht.`;
const SHEET_LOST_TEXT = 'Die Position steht nicht mehr auf dem Zettel.';
const SHEET_WITHOUT_MENU_TEXT = 'Extras und Notiz erst, wenn die Karte geladen ist.';

// Name einer Position: aus der Karte, sonst aus der Rechnung des Servers, sonst ein Platzhalter, der den
// Stand nennt.
function lineLabel(
  entry: MenuEntry | undefined,
  serverLine: QuoteLine | undefined,
  menu: MenuState,
): string {
  if (entry !== undefined) return `${itemLabel(entry.item)}, ${entry.variant.name}`;
  if (serverLine !== undefined) {
    const name = itemLabel({ item_number: serverLine.item_number, name: serverLine.item_name });
    return serverLine.variant_name === null ? name : `${name}, ${serverLine.variant_name}`;
  }
  if (menu.kind === 'ready') return 'Artikel nicht mehr auf der Karte';
  if (menu.kind === 'loading') return 'Artikel (Karte wird geladen)';
  return 'Artikel (Karte nicht geladen)';
}

function useMenu(api: NewOrderApi, onSessionExpired: () => void) {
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

// Wohin der Fokus nach dem nächsten Zeichnen geht: Mengenwahl einer Zeile, die Überschrift des Zettels,
// ein Kundenfeld, „Bestellung anlegen“, „Erneut versuchen“, „Eingabe verwerfen“, die Überschrift des
// Schritts „Kunde“ oder ein Schritt-Reiter.
type FocusTarget =
  | { readonly line: string }
  | { readonly edit: string }
  | { readonly category: string }
  | { readonly field: CustomerField }
  | { readonly tab: DraftStep }
  | 'ticket'
  | 'create'
  | 'retry'
  | 'discard'
  | 'step';

const STEPS: readonly DraftStep[] = ['items', 'customer'];

// Leerer Zettel im Schritt „Artikel“ (Prototyp).
const EMPTY_ITEMS_TEXT = 'Noch leer. Artikel per Nummer oder Name suchen und die Größe antippen.';

// Beschriftung der Schritte wie im Prototyp; bei Lieferung umfasst Schritt 2 auch die Adresse.
function stepLabel(step: DraftStep, orderType: OrderType): string {
  if (step === 'items') return 'Artikel';
  return orderType === 'delivery' ? 'Kunde und Adresse' : 'Kunde';
}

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

// Ansage, wenn der Wechsel auf Lieferung den Schritt „Kunde“ verlässt.
const BACK_TO_ITEMS_TEXT =
  'Lieferung: zurück zu Schritt 1 „Artikel“. Kunde und Adresse folgen mit der Ortswahl.';

// Seite „Neue Bestellung“: Hauptüberschrift, Karte (einmal geladen) und die gemerkten Vorschauen; darunter
// die angezeigte Eingabe, je Eingabe neu eingehängt (`key`). So trägt nichts — Ansagen, Blatt, Fokusziel,
// Summe der Bestätigung — von einer Eingabe in die nächste. Die Hauptüberschrift bekommt den Fokus nur
// beim Wechsel der Ansicht (setzt die Hülle), nicht beim Wechsel der Eingabe.
export function NewOrderPage({ headingRef, now = Date.now, ...props }: NewOrderPageProps) {
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const loaded = useMenu(props.api, props.onSessionExpired);
  // Ein Zwischenspeicher, kein Zustand zum Zeichnen: er wird nur gelesen, wenn eine Eingabe einhängt. Die
  // Uhr gilt ab dem ersten Zeichnen (sie wechselt nicht).
  const [previewMemo] = useState<PreviewMemo>(() => createPreviewMemo(now));
  // Lädt die Karte neu, können Preise anders sein: gemerkte Vorschauen gelten dann nicht mehr.
  const { retry: reloadMenu } = loaded;
  const menu = useMemo(
    () => ({
      state: loaded.state,
      retry: () => {
        previewMemo.entries.clear();
        reloadMenu();
      },
    }),
    [loaded.state, reloadMenu, previewMemo],
  );
  return (
    <>
      <h1 ref={headingRef ?? ownHeadingRef} tabIndex={-1} className="visually-hidden">
        Neue Bestellung
      </h1>
      <DraftPage key={props.draft.id} {...props} menu={menu} previewMemo={previewMemo} />
    </>
  );
}

interface DraftPageProps extends Omit<NewOrderPageProps, 'headingRef' | 'now'> {
  readonly menu: { readonly state: MenuState; readonly retry: () => void };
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
  // Suchfeld für die Hülle: nach „+ Neue Bestellung“ setzt sie den Fokus hinein.
  readonly searchFieldRef?: RefObject<HTMLInputElement | null>;
  // Uhr für das Alter gemerkter Vorschauen (Millisekunden); hereingereicht, damit Tests sie stellen.
  readonly now?: () => number;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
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
  searchFieldRef,
  menu,
  previewMemo,
}: DraftPageProps) {
  const menuHeadingId = useId();
  const createWhyId = useId();
  const preview = useOrderPreview(api, draft, onSessionExpired, previewDelayMs, previewMemo);
  // Angelegt, während diese Eingabe zu sehen war (oder über „… öffnen“ hierher): dann bekommt die
  // Bestätigung den Fokus. Beim bloßen Umschalten auf eine angelegte Eingabe bleibt er am Umschalter.
  const [createdHere] = useState(draft.submission.kind !== 'created');
  const menuHeadingRef = useRef<HTMLHeadingElement>(null);
  const ticketHeadingRef = useRef<HTMLHeadingElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<Partial<Record<DraftStep, HTMLButtonElement | null>>>({});
  const tabIds = { items: useId(), customer: useId() };
  const panelId = useId();
  const nextWhyId = useId();
  const tabWhyId = useId();
  const narrow = useNarrow();
  const phoneRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const pendingFocusRef = useRef<FocusTarget | null>(null);
  // Nach der Ablehnung einer Position: die neue Vorschau nennt sie, dann geht der Fokus dorthin.
  const awaitLineFocusRef = useRef(false);
  // Offenes Blatt: Rückfrage bei fehlendem Namen, vor dem Verwerfen, oder eine Position (Extras, Notiz).
  const [sheet, setSheet] = useState<'missing' | 'discard' | { readonly line: string } | null>(
    null,
  );
  // Suche: der Begriff lebt nur hier (nicht gemerkt, nie im Browser-Speicher).
  const [query, setQuery] = useState('');
  const search = useMenuSearch(api, query, onSessionExpired, searchDelayMs);
  const ownSearchInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = searchFieldRef ?? ownSearchInputRef;
  const resultsRef = useRef<HTMLDivElement>(null);
  const [chosenCategoryId, setChosenCategoryId] = useState<string | null>(null);
  // Zuletzt angetippter Artikel „momentan aus“: unter seiner Zeile steht der Grund.
  const [blockedItemId, setBlockedItemId] = useState<string | null>(null);
  const sheetOpen = sheet !== null;
  // Jede Ansage ist ein neuer Textknoten, damit auch eine Wiederholung angesagt wird.
  const [said, setSaid] = useState<{ readonly text: string; readonly key: number } | null>(null);
  const say = (text: string) => setSaid((last) => ({ text, key: (last?.key ?? 0) + 1 }));
  // Grenze sichtbar am Zettel, bis zur nächsten gelungenen Änderung.
  const [notice, setNotice] = useState<string | null>(null);
  // Zuletzt angesagter Stand der Summe; nachgeführt während des Zeichnens (abgeleiteter Zustand), damit
  // eine Ansage nur bei einem neuen Stand erscheint.
  const [sumSaid, setSumSaid] = useState<SumSaid>(NOTHING_SAID);
  const nextSumSaid = nextSumAnnouncement(sumSaid, preview.state);
  if (nextSumSaid !== sumSaid) setSumSaid(nextSumSaid);

  // Fokus nach dem Entfernen erst, wenn die neue Zeilenliste gezeichnet ist.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    if (target === 'ticket') {
      ticketHeadingRef.current?.focus();
      return;
    }
    if (target === 'create') {
      createRef.current?.focus();
      return;
    }
    if (target === 'retry') {
      retryRef.current?.focus();
      return;
    }
    if (target === 'discard') {
      discardRef.current?.focus();
      return;
    }
    if (target === 'step') {
      stepHeadingRef.current?.focus();
      return;
    }
    if ('edit' in target) {
      const button = rootRef.current?.querySelector<HTMLElement>(
        `[data-edit-line-id="${CSS.escape(target.edit)}"]`,
      );
      if (button === null || button === undefined) ticketHeadingRef.current?.focus();
      else button.focus();
      return;
    }
    if ('category' in target) {
      rootRef.current
        ?.querySelector<HTMLElement>(`[data-category-id="${CSS.escape(target.category)}"]`)
        ?.focus();
      return;
    }
    if ('tab' in target) {
      tabRefs.current[target.tab]?.focus();
      return;
    }
    if ('field' in target) {
      const field =
        target.field === 'name' ? nameRef : target.field === 'phone' ? phoneRef : noteRef;
      field.current?.focus();
      return;
    }
    const group = rootRef.current?.querySelector<HTMLElement>(
      `[data-line-id="${CSS.escape(target.line)}"]`,
    );
    if (group === null || group === undefined) ticketHeadingRef.current?.focus();
    else group.focus();
  });

  // Nach einer abgelehnten Position: sobald die neue Vorschau sie nennt, Fokus auf ihre Mengenwahl.
  useEffect(() => {
    if (!awaitLineFocusRef.current) return;
    const state = preview.state;
    if (state.kind === 'pending') return;
    awaitLineFocusRef.current = false;
    if (state.kind !== 'ready') return;
    const { goods } = state.preview.quote;
    if (goods.ok) return;
    const line = draft.lines[goods.item_index];
    const group =
      line === undefined
        ? null
        : rootRef.current?.querySelector<HTMLElement>(
            `[data-line-id="${CSS.escape(line.lineId)}"]`,
          );
    group?.focus();
  }, [preview.state, draft.lines]);

  const onNoticeFocusedRef = useRef(onNoticeFocused);
  useEffect(() => {
    onNoticeFocusedRef.current = onNoticeFocused;
  }, [onNoticeFocused]);
  useEffect(() => {
    if (!focusNotice) return;
    const root = rootRef.current;
    const target =
      root?.querySelector<HTMLElement>('.ticket__alert button') ??
      root?.querySelector<HTMLElement>('.ticket__notice [tabindex="-1"]') ??
      createRef.current;
    target?.focus();
    onNoticeFocusedRef.current?.();
  }, [focusNotice]);

  // Offenes Blatt: Kopf und Leiste der Hülle inert; beim Aushängen wieder frei.
  const onCoverRef = useRef(onCoverChange);
  useEffect(() => {
    onCoverRef.current = onCoverChange;
  }, [onCoverChange]);
  useEffect(() => {
    onCoverRef.current?.(sheetOpen);
  }, [sheetOpen]);
  useEffect(() => () => onCoverRef.current?.(false), []);

  // Fokus nach dem Ausgang einer Anfrage (nur, solange die Seite eingehängt ist).
  const onOutcome = (outcome: CreateOrderOutcome, after: OrderDraft) => {
    if (outcome.status === 'created') return;
    if (outcome.status !== 'rejected' || after.submission.kind !== 'editing') {
      // Gesperrt (unklar, Wiederholung abgelehnt, abgelaufen): „Erneut versuchen“ steht da.
      pendingFocusRef.current = 'retry';
      return;
    }
    const path = outcome.paths[0];
    const field = path === undefined ? undefined : FIELD_OF_PATH.get(path);
    const position = path === undefined ? null : positionOfPath(path);
    const line = position === null ? undefined : after.lines[position];
    if (field !== undefined) pendingFocusRef.current = { field };
    else if (line !== undefined) pendingFocusRef.current = { line: line.lineId };
    else if (isLineError(outcome.error)) {
      // Die Antwort nennt die Position nicht; die Vorschau tut es.
      pendingFocusRef.current = 'ticket';
      awaitLineFocusRef.current = true;
      preview.retry();
    } else pendingFocusRef.current = 'create';
  };
  const sendDraft = useCreateOrder(api, draft, {
    onBeginSend,
    onDraftUpdate,
    onSessionExpired,
    onOutcome,
  });

  const entries = useMemo(
    () => (menu.state.kind === 'ready' ? entriesByVariant(menu.state.menu) : NO_ENTRIES),
    [menu.state],
  );
  const menuItems = useMemo(
    () => (menu.state.kind === 'ready' ? itemsById(menu.state.menu) : NO_ITEMS),
    [menu.state],
  );

  // Stand der Suche einmal ansagen, nie mit dem Begriff: die Zahl der Treffer je Begriff (wieder bei
  // jedem Wechsel des Begriffs, auch zurück zu einem schon beantworteten), gebremst, gescheitert,
  // unzulässig. Ein leeres Feld vergisst die letzte Ansage.
  const searchState = search.state;
  const searchTerm = query.trim();
  const searchSaidRef = useRef<{ readonly term: string; readonly kind: string } | null>(null);
  useEffect(() => {
    if (searchState.kind === 'idle') {
      searchSaidRef.current = null;
      return;
    }
    if (searchState.kind === 'pending' || searchState.kind === 'expired') return;
    const last = searchSaidRef.current;
    if (last !== null && last.term === searchTerm && last.kind === searchState.kind) return;
    searchSaidRef.current = { term: searchTerm, kind: searchState.kind };
    const text =
      searchState.kind === 'ready'
        ? hitsAnnouncement(searchState.suggestions.length)
        : searchState.kind === 'rate_limited'
          ? SEARCH_LIMITED_TEXT
          : searchState.kind === 'invalid'
            ? SEARCH_INVALID_TEXT
            : searchFailedText(searchState);
    setSaid((previous) => ({ text, key: (previous?.key ?? 0) + 1 }));
  }, [searchState, searchTerm]);

  // Letzte Antwort zu ihrem eigenen Begriff: bleibt stehen, solange eine neue Suche läuft (abgeleiteter
  // Zustand, nachgeführt beim Zeichnen).
  const [lastReady, setLastReady] = useState<Extract<
    typeof searchState,
    { readonly kind: 'ready' }
  > | null>(null);
  if (searchState.kind === 'ready' && searchState !== lastReady) setLastReady(searchState);
  if (searchState.kind === 'idle' && lastReady !== null) setLastReady(null);
  // Einmal abgeleitet: Zeilen der Rechnung nur, wenn sie zum Zettel passen — für Namen und Beträge.
  const serverLines = matchingServerLines(preview.state, draft);
  const labelOf = (index: number): string => {
    const line = draft.lines[index];
    return lineLabel(
      line === undefined ? undefined : entries.get(line.variantId),
      serverLines?.[index],
      menu.state,
    );
  };
  const lines: readonly TicketLine[] = draft.lines.map((line, index) => ({
    lineId: line.lineId,
    label: labelOf(index),
    quantity: line.quantity,
    extras: extrasOf(
      entries.get(line.variantId)?.item,
      line.optionIds,
      serverLines?.[index],
      menu.state,
    ),
    note: line.note.trim(),
  }));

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

  const add = (item: OrderingMenuItem, variant: OrderingMenuVariant, fromSearch = false) => {
    if (!item.available) {
      setBlockedItemId(item.id);
      say(`${itemLabel(item)} ist ${UNAVAILABLE_TEXT}. Eine Alternative anbieten.`);
      return;
    }
    const next = apply(addItem(draft, item.id, variant.id));
    if (next === null) return;
    setBlockedItemId(null);
    // Mit der Zahl der Artikel, nie mit einem Betrag (den nennt nur der Server).
    say(`${itemLabel(item)}, ${variant.name} aufgenommen. ${articleCount(next)} Artikel`);
    // Treffer bleiben stehen (zweiter Tipp, andere Größe); wer weitertippt, ersetzt den Begriff.
    if (fromSearch) {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
  };

  const chooseCategory = (categoryId: string) => {
    setChosenCategoryId(categoryId);
    setBlockedItemId(null);
  };

  const changeQuery = (next: string) => {
    setQuery(next);
    setBlockedItemId(null);
  };

  const clearSearch = () => {
    setQuery('');
    setBlockedItemId(null);
    searchInputRef.current?.focus();
    say('Suche geleert');
  };

  // Vom Treffer „momentan aus“ zu den Alternativen seiner Kategorie.
  const showCategory = (categoryId: string) => {
    setChosenCategoryId(categoryId);
    setQuery('');
    setBlockedItemId(null);
    pendingFocusRef.current = { category: categoryId };
  };

  const retrySearch = () => {
    // Ein erneuter Fehler ist eine neue Nachricht: wieder ansagen.
    searchSaidRef.current = null;
    search.retry();
    // Der Knopf verschwindet; weiter geht es im Feld.
    searchInputRef.current?.focus();
  };

  const hitRow = (hit: MenuItemSuggestion) => {
    const known = menuItems.get(hit.item_id);
    if (known === undefined) {
      return (
        <li key={hit.item_id} className="item item--off">
          <span className="item__no">{hit.item_number ?? ''}</span>
          <span className="item__name">
            {hit.name}
            <span className="item__state">{hitStateText(menu.state)}</span>
          </span>
        </li>
      );
    }
    // Die Suche ist frischer als die einmal geladene Karte: ihr „aus“ gilt.
    const item = { ...known.item, available: hit.available };
    return (
      <ItemRow
        key={item.id}
        item={item}
        onAdd={(chosen, variant) => add(chosen, variant, true)}
        blocked={
          item.id === blockedItemId ? (
            <>
              <p className="blocked item__blocked">{unavailableHint(item)}</p>
              <button
                type="button"
                className="btn item__alt"
                onClick={() => showCategory(known.categoryId)}
              >
                {known.categoryName} zeigen
              </button>
            </>
          ) : null
        }
      />
    );
  };

  const keepTyping = (event: MouseEvent<HTMLDivElement>) => {
    const field = searchInputRef.current;
    if (field === null || document.activeElement !== field) return;
    if (event.target instanceof Element && event.target.closest('button') !== null) {
      event.preventDefault();
    }
  };

  // --- Positionsblatt ---

  const openLine = (lineId: string) => {
    const line = draft.lines.find((candidate) => candidate.lineId === lineId);
    if (line === undefined) return;
    if (entries.get(line.variantId) === undefined) {
      say(SHEET_WITHOUT_MENU_TEXT);
      return;
    }
    setSheet({ line: lineId });
  };

  const sheetLineId = typeof sheet === 'object' && sheet !== null ? sheet.line : null;
  const sheetLine =
    sheetLineId === null ? undefined : draft.lines.find((line) => line.lineId === sheetLineId);
  const sheetEntry = sheetLine === undefined ? undefined : entries.get(sheetLine.variantId);
  // Position weg oder Karte neu geladen ohne sie: das Blatt schließt (abgeleiteter Zustand); danach Fokus
  // auf den Zettel und eine Ansage.
  const [sheetLost, setSheetLost] = useState(0);
  if (sheetLineId !== null && sheetEntry === undefined) {
    setSheet(null);
    setSheetLost((count) => count + 1);
    say(SHEET_LOST_TEXT);
  }
  useEffect(() => {
    if (sheetLost > 0) ticketHeadingRef.current?.focus();
  }, [sheetLost]);

  // Schließen: gleiche Positionen zusammenfassen, Fokus auf die (verbliebene) Position.
  const closeLine = () => {
    setSheet(null);
    if (sheetLineId === null) return;
    const merged = mergeTwins(draft, sheetLineId);
    let target = sheetLineId;
    if (merged !== draft && onDraftChange(draft, merged)) {
      // Die einzige geänderte Zeile ist die, die beide Mengen trägt.
      const kept = merged.lines.find((line) => !draft.lines.includes(line));
      if (kept !== undefined) target = kept.lineId;
    }
    pendingFocusRef.current = { edit: target };
  };

  const removeSheetLine = () => {
    if (sheetLineId === null) return;
    const index = draft.lines.findIndex((line) => line.lineId === sheetLineId);
    const label = labelOf(index);
    if (apply(removeLine(draft, sheetLineId)) === null) return;
    setSheet(null);
    say(`${label} entfernt`);
    pendingFocusRef.current = 'ticket';
  };

  // `rest`: ist danach nichts mehr wählbar, sagt die Ansage es gleich mit.
  const addSheetOption = (option: OrderingMenuOption, rest: string | null) => {
    if (sheetLineId === null || sheetEntry === undefined) return;
    const order = sheetEntry.item.options.map((candidate) => candidate.id);
    if (apply(addOption(draft, sheetLineId, option.id, order)) !== null) {
      say(rest === null ? `${option.name} dazu` : `${option.name} dazu. ${rest}`);
    }
  };

  const removeSheetOption = (optionId: string, name: string) => {
    if (sheetLineId === null) return;
    if (apply(removeOption(draft, sheetLineId, optionId)) !== null) {
      say(`${name} entfernt`);
    }
  };

  // Die Grenze der Notiz einmal ansagen, wenn sie erreicht wird.
  const changeSheetNote = (note: string) => {
    if (sheetLineId === null || sheetLine === undefined) return;
    if (apply(setLineNote(draft, sheetLineId, note)) === null) return;
    if (note.length === MAX_POSITION_NOTE_LENGTH && sheetLine.note.length < note.length) {
      say(NOTE_LIMIT_TEXT);
    }
  };

  // Zurück-Geste des Geräts (Prototyp): schließt zuerst das offene Positionsblatt. Beim Öffnen ein
  // Eintrag im Verlauf ohne neue Adresse. Schließt das Blatt anders (oder hängt die Seite aus), wird der
  // Eintrag nur neutralisiert, nicht zurückgesprungen: ein asynchroner Rücksprung könnte sonst eine
  // inzwischen gewechselte Ansicht zurückholen. Eine Zurück-Geste auf einem verwaisten Eintrag tut nichts.
  const lineSheetOpen = sheetLineId !== null;
  const sheetHistoryRef = useRef(false);
  const closeLineRef = useRef(closeLine);
  useEffect(() => {
    closeLineRef.current = closeLine;
  });
  useEffect(() => {
    if (lineSheetOpen && !sheetHistoryRef.current) {
      window.history.pushState({ [SHEET_ENTRY]: true }, '');
      sheetHistoryRef.current = true;
    } else if (!lineSheetOpen && sheetHistoryRef.current) {
      sheetHistoryRef.current = false;
      neutralizeSheetEntry();
    }
  }, [lineSheetOpen]);
  useEffect(() => {
    const onPopState = () => {
      if (!sheetHistoryRef.current) return;
      sheetHistoryRef.current = false;
      closeLineRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (sheetHistoryRef.current) {
        sheetHistoryRef.current = false;
        neutralizeSheetEntry();
      }
    };
  }, []);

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
    say(`${label} entfernt`);
    const neighbour = next.lines[index] ?? next.lines[index - 1];
    pendingFocusRef.current = neighbour === undefined ? 'ticket' : { line: neighbour.lineId };
  };

  const { submission } = draft;
  const locked = isLocked(draft);
  const sending = submission.kind === 'sending';
  // Ein abgeschickter Entwurf steht immer im Schritt „Kunde“: dort stehen Hinweis und „Erneut versuchen“.
  const step: DraftStep = submission.kind === 'editing' ? draft.step : 'customer';
  // Lieferung hat ihren Schritt 2 (Adresse) erst mit der Ortswahl.
  const delivery = draft.orderType === 'delivery';

  // Ein Reiter ist gesperrt, solange der Entwurf abgeschickt ist, und „Kunde“ bei Lieferung.
  const tabBlocked = (candidate: DraftStep): boolean =>
    candidate !== step && (locked || (candidate === 'customer' && delivery));

  const goToStep = (next: DraftStep, focus: FocusTarget) => {
    if (next === step) return;
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    if (next === 'customer' && delivery) {
      say(DELIVERY_TEXT);
      return;
    }
    if (onDraftChange(draft, setStep(draft, next))) pendingFocusRef.current = focus;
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
  const blockReason =
    draft.lines.length === 0
      ? NO_ITEMS_TEXT
      : draft.orderType === 'delivery'
        ? DELIVERY_TEXT
        : null;
  // Ob der Server einen Namen erwartet, sagt die Vorschau; ohne sie gilt er als erwartet (nur ein Hinweis).
  const nameExpected =
    preview.state.kind === 'ready' ? preview.state.preview.contact_name_expected : true;
  // Wie im Prototyp (`empties`): bei Abholung fehlen Name und Rufnummer, bei Mitnehmen nur ein erwarteter
  // Name (keine Rufnummer am Tresen). Nur ein Hinweis — „Trotzdem anlegen“ bleibt möglich.
  const missing = [
    ...(draft.orderType === 'pickup' && draft.customer.phone.trim() === ''
      ? ['Rufnummer leer.']
      : []),
    ...(nameExpected && draft.customer.name.trim() === '' ? ['Name leer.'] : []),
  ];

  const changeCustomer = (field: CustomerField, value: string) => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    apply(setCustomerField(draft, field, value));
  };

  // Summe der Vorschau beim Absenden, für den Abgleich in der Bestätigung (nur eine angenommene).
  const send = (text: string) => {
    const charge =
      preview.state.kind === 'ready' && preview.state.preview.verdict.ok
        ? preview.state.preview.quote.charge
        : null;
    const refused = sendDraft(charge === null ? null : charge.total_cents);
    if (refused === null) say(text);
    else if (refused === 'stale') {
      setNotice(STALE_TEXT);
      say(STALE_TEXT);
    }
  };

  const onCreate = () => {
    if (locked) return;
    if (blockReason !== null) {
      say(blockReason);
      return;
    }
    if (missing.length > 0) {
      setSheet('missing');
      return;
    }
    send('Bestellung wird angelegt …');
  };

  // Der Anlegen-Knopf bleibt während des Sendens stehen (beschäftigt): ein bleibendes Fokusziel.
  const retry = () => {
    pendingFocusRef.current = 'create';
    send('Bestellung wird erneut angelegt …');
  };

  // „Eingabe verwerfen“ wie „Abbrechen“ im Prototyp: eine leere Eingabe ohne Rückfrage, sonst mit.
  const askDiscard = () => {
    if (hasContent(draft)) setSheet('discard');
    else onDiscard();
  };

  const retryMenu = () => {
    menu.retry();
    // Der Knopf verschwindet beim Laden; die Überschrift der Karte bleibt.
    menuHeadingRef.current?.focus();
  };

  // Stand der Karte über den Treffern, solange sie nicht bereit ist: die Treffer brauchen ihre Größen.
  const hitsMenuNote = () =>
    menu.state.kind === 'loading' ? (
      <p className="results__head">Karte wird geladen…</p>
    ) : menu.state.kind === 'failed' ? (
      <div className="menu__state">
        <p>
          <b>Karte nicht geladen.</b> Ohne Karte lassen sich Treffer nicht aufnehmen.
        </p>
        <button type="button" className="btn btn--primary" onClick={retryMenu}>
          Karte neu laden
        </button>
      </div>
    ) : null;

  if (submission.kind === 'created') {
    return (
      <div ref={rootRef} className="new-order__page">
        <OrderConfirmation
          key={submission.order.orderId}
          api={api}
          order={submission.order}
          focusHeading={createdHere || focusNotice}
          previewTotalCents={submission.submittedTotal}
          onSessionExpired={onSessionExpired}
          onNewOrder={onNewOrder}
          onShowOverview={onShowOverview}
        />
      </div>
    );
  }

  const rejection = submission.kind === 'editing' ? submission.rejection : null;
  const alert =
    submission.kind === 'locked' ? (
      <div className="note note--error">
        <NoteIcon />
        <div>
          <b>
            {draft.carriedFrom === null
              ? LOCK_TEXT[submission.reason].title
              : `Bestellung vom ${formatBusinessDay(draft.carriedFrom)} ${
                  isUnclearLock(submission.reason) ? 'ungeklärt' : 'nicht angelegt'
                }`}
          </b>
          <span>
            {draft.carriedFrom === null
              ? LOCK_TEXT[submission.reason].detail
              : isUnclearLock(submission.reason)
                ? CARRIED_DETAIL
                : CARRIED_NOT_CREATED_DETAIL}
          </span>
        </div>
        <div className="note__acts">
          {draft.carriedFrom === null ? (
            <button ref={retryRef} type="button" className="btn btn--primary" onClick={retry}>
              Erneut versuchen
            </button>
          ) : null}
          <button
            ref={draft.carriedFrom === null ? undefined : retryRef}
            type="button"
            className="btn"
            onClick={onShowOverview}
          >
            Übersicht öffnen
          </button>
          <button type="button" className="btn" onClick={() => setSheet('discard')}>
            Eingabe verwerfen
          </button>
        </div>
      </div>
    ) : null;
  // Sichere Ablehnung: höflich (Status), damit sie beim Korrigieren nicht erneut dringend vorgelesen wird.
  const rejectionNote =
    rejection === null ? null : (
      <div className="note note--error">
        <NoteIcon />
        <div>
          <b tabIndex={-1}>Nicht angelegt: {rejectionReason(rejection)}</b>
        </div>
      </div>
    );

  const phoneField =
    draft.orderType === 'takeaway' ? null : (
      <PhoneField
        value={draft.customer.phone}
        locked={locked}
        error={fieldErrorsOf(rejection).phone}
        inputRef={phoneRef}
        onChange={(value) => changeCustomer('phone', value)}
      />
    );

  const unavailable = blockReason !== null || sending;
  const actions = (
    <>
      <div role="alert" className="ticket__alert">
        {alert}
      </div>
      <div role="status" className="ticket__notice">
        {rejectionNote}
      </div>
      {step === 'items' ? (
        <>
          {delivery ? (
            <p className="blocked" id={nextWhyId}>
              {DELIVERY_TEXT}
            </p>
          ) : null}
          <button
            type="button"
            className="btn btn--primary btn--big ticket__next"
            aria-disabled={delivery || undefined}
            aria-describedby={delivery ? nextWhyId : undefined}
            onClick={() => goToStep('customer', 'step')}
          >
            <span>
              Weiter<span className="next__more">: {stepLabel('customer', draft.orderType)}</span>
            </span>
          </button>
        </>
      ) : submission.kind === 'locked' ? null : (
        <>
          {blockReason === null ? null : (
            <p className="blocked" id={createWhyId}>
              {blockReason}
            </p>
          )}
          <button
            ref={createRef}
            type="button"
            className="btn btn--primary btn--big ticket__create"
            aria-disabled={unavailable || undefined}
            aria-busy={sending || undefined}
            aria-describedby={blockReason === null ? undefined : createWhyId}
            onClick={onCreate}
          >
            Bestellung anlegen
          </button>
          {sending ? <p className="sum__hint">Wird angelegt …</p> : null}
        </>
      )}
      {submission.kind === 'editing' ? (
        <button ref={discardRef} type="button" className="btn btn--big" onClick={askDiscard}>
          Eingabe verwerfen
        </button>
      ) : null}
    </>
  );

  return (
    <div ref={rootRef} className="new-order__page">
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
                    onClick={() => {
                      if (chosen) return;
                      if (locked) {
                        say(LIMIT_TEXT.locked);
                        return;
                      }
                      // Lieferung hat noch keinen Schritt 2: aus „Kunde“ zurück zu „Artikel“, mit Ansage.
                      const backToItems = type === 'delivery' && step === 'customer';
                      const next = setOrderType(draft, type);
                      if (!onDraftChange(draft, backToItems ? setStep(next, 'items') : next))
                        return;
                      if (backToItems) say(BACK_TO_ITEMS_TEXT);
                    }}
                  >
                    {chosen ? <TickIcon /> : null}
                    {ORDER_TYPE_LABEL[type]}
                  </button>
                );
              })}
            </div>
            <div className="seg seg--steps" role="tablist" aria-label="Schritte">
              {STEPS.map((candidate, index) => {
                const selected = step === candidate;
                const unavailableTab = tabBlocked(candidate);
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
                    aria-disabled={unavailableTab || undefined}
                    aria-describedby={unavailableTab ? tabWhyId : undefined}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => goToStep(candidate, { tab: candidate })}
                    onKeyDown={onTabKey}
                  >
                    <span className="step__no">{index + 1}</span>{' '}
                    {stepLabel(candidate, draft.orderType)}
                  </button>
                );
              })}
            </div>
            <span id={tabWhyId} className="visually-hidden">
              {locked ? LIMIT_TEXT.locked : DELIVERY_TEXT}
            </span>
          </div>
          {narrow && phoneField !== null ? <div className="entry__phone">{phoneField}</div> : null}
          <div id={panelId} role="tabpanel" aria-labelledby={tabIds[step]} className="panel">
            {step === 'items' || draft.orderType === 'delivery' ? (
              <section aria-labelledby={menuHeadingId} className="panel">
                <h2
                  id={menuHeadingId}
                  ref={menuHeadingRef}
                  tabIndex={-1}
                  className="visually-hidden"
                >
                  Karte
                </h2>
                <ItemSearchField
                  query={query}
                  inputRef={searchInputRef}
                  resultsRef={resultsRef}
                  onChange={changeQuery}
                  onClear={clearSearch}
                  onNoSelectable={() => say(NO_SELECTABLE_TEXT)}
                />
                {/* Tippen bleibt Tippen (Prototyp): ein Tipp auf einen Knopf nimmt dem Suchfeld den Fokus
                    nicht, die Bildschirmtastatur bleibt offen. Tastatur und Vorleser bleiben unberührt. */}
                {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- nur das Halten des Fokus beim Antippen, keine eigene Bedienung */}
                <div ref={resultsRef} className="results" onMouseDown={keepTyping}>
                  {query.trim() === '' ? (
                    <MenuPanel
                      state={menu.state}
                      chosenCategoryId={chosenCategoryId}
                      blockedItemId={blockedItemId}
                      onChooseCategory={chooseCategory}
                      onAdd={(item, variant) => add(item, variant)}
                      onRetry={retryMenu}
                    />
                  ) : (
                    <ItemSearchResults
                      state={search.state}
                      lastReady={lastReady}
                      rows={(suggestions) => suggestions.map(hitRow)}
                      menuNote={hitsMenuNote()}
                      onRetry={retrySearch}
                    />
                  )}
                </div>
              </section>
            ) : (
              <CustomerStep
                orderType={draft.orderType}
                customer={draft.customer}
                nameOptional={!nameExpected}
                locked={locked}
                errors={fieldErrorsOf(rejection)}
                headingRef={stepHeadingRef}
                nameRef={nameRef}
                noteRef={noteRef}
                onChange={changeCustomer}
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
          emptyText={
            step === 'customer' ? 'Noch leer. Unter „1 Artikel“ aufnehmen.' : EMPTY_ITEMS_TEXT
          }
          actions={actions}
        />
      </div>
      {sheet === 'missing' ? (
        <ConfirmSheet
          title="Nicht alles ausgefüllt"
          confirmLabel="Trotzdem anlegen"
          backLabel="Zurück zum Ausfüllen"
          onConfirm={() => {
            setSheet(null);
            pendingFocusRef.current = 'create';
            send('Bestellung wird angelegt …');
          }}
          onBack={() => {
            setSheet(null);
            pendingFocusRef.current = { field: 'name' };
          }}
        >
          <ul className="empty-list">
            {missing.map((text) => (
              <li key={text}>
                <NoteIcon />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </ConfirmSheet>
      ) : sheetLine !== undefined && sheetEntry !== undefined ? (
        <PositionSheet
          item={sheetEntry.item}
          variant={sheetEntry.variant}
          categoryName={menuItems.get(sheetEntry.item.id)?.categoryName ?? ''}
          line={sheetLine}
          onAddOption={addSheetOption}
          onRemoveOption={removeSheetOption}
          onNoteChange={changeSheetNote}
          onDone={closeLine}
          onRemove={removeSheetLine}
        />
      ) : sheet === 'discard' ? (
        <ConfirmSheet
          title={`${draftLabel(draft)} verwerfen?`}
          // Änderbar wie im Prototyp: weiter aufnehmen ist die Haupthandlung, verwerfen die kleine.
          confirmLabel={submission.kind === 'editing' ? 'Verwerfen' : 'Eingabe verwerfen'}
          backLabel={submission.kind === 'editing' ? 'Weiter aufnehmen' : 'Zurück'}
          primary={submission.kind === 'editing' ? 'back' : 'confirm'}
          onConfirm={() => {
            setSheet(null);
            onDiscard();
          }}
          onBack={() => {
            setSheet(null);
            pendingFocusRef.current = submission.kind === 'editing' ? 'discard' : 'retry';
          }}
        >
          <p className="sheet__hint">
            {submission.kind === 'locked'
              ? DISCARD_TEXT[submission.reason]
              : submission.kind === 'editing'
                ? editingDiscardText(articleCount(draft))
                : DISCARD_TEXT.unclear}
          </p>
        </ConfirmSheet>
      ) : null}
      <span role="status" className="visually-hidden">
        {said === null ? null : <span key={said.key}>{said.text}</span>}
      </span>
      <span role="status" className="visually-hidden">
        {menuAnnouncement(menu.state)}
      </span>
      <span role="status" className="visually-hidden">
        {nextSumSaid.text}
      </span>
    </div>
  );
}
