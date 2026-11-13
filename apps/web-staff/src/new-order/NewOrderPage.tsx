import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import {
  type Cents,
  isAwaitingPlace,
  MAX_ORDER_POSITIONS,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_QUANTITY,
  type MenuItemSuggestion,
  type OrderingMenu,
  type OrderingMenuItem,
  type OrderingMenuOption,
  type OrderingMenuVariant,
  type OrderPreviewResponse,
  type OrderTimeChoice,
  type OrderType,
  type QuoteLine,
  type DeliveryPlace,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, CreateRejectionCode, NewOrderApi } from '../api/new-order';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { ClockIcon, NoteIcon, OfflineIcon, TickIcon } from '../icons';
import {
  INVISIBLE_CHAR_TEXT,
  ORDER_TYPE_LABEL,
  formatBusinessDay,
  formatCents,
} from '../orders/format';
import { toLoadFailure } from '../today/load-failure';
import {
  ItemRow,
  MENU_OFFLINE_TEXT,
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
import { removalLabels, REMOVALS_LIMIT_TEXT } from './WithoutSection';
import { usePositionSheet } from './use-position-sheet';
import { useMenuSearch } from './use-menu-search';
import { ConfirmSheet } from './ConfirmSheet';
import {
  CUSTOMER_FIELD_LABEL,
  CustomerStep,
  PhoneField,
  fieldErrorText,
  type CustomerFieldErrors,
} from './CustomerFields';
import {
  ADDRESS_FIELD_LABEL,
  DeliveryAddressSection,
  PLACES_FAILED_TEXT,
  PLACES_OFFLINE_TEXT,
  previewRejectsPlace,
  deliveryStatusText,
  type AddressFieldErrors,
  type PlacesState,
} from './DeliveryFields';
import { OrderConfirmation } from './OrderConfirmation';
import { describedBy } from './described-by';
import {
  minutesLabel,
  PLACE_REJECTION_TEXT,
  TO_PICKUP_TEXT,
  placeSaid,
  placeSentence,
  shortfallText,
} from './delivery-format';
import { articleCount, draftLabel } from './draft-label';
import { opensKeyboard } from './keyboard-open';
import {
  CLOSED_TITLE,
  closedBlockText,
  closedDetailText,
  nextOpeningKnown,
  recheckDelayMs,
} from './opening-text';
import { changedLineId, revealInOwnArea } from './reveal-line';
import {
  choiceAskAfterAdd,
  choiceBlockText,
  choiceNamesOf,
  openChoiceText,
  sheetForNewChoice,
  shownVariantName,
  withSize,
} from './line-choices';
import { TimeSection } from './TimeSection';
import {
  chosenMinutesOf,
  durationHint,
  preorderHint,
  requestedText,
  todayIn,
  whenOf,
} from './time-text';
import {
  addItem,
  addressGaps,
  canWaiveMinimum,
  changeQuantity,
  chooseMinutes,
  chooseWhen,
  hasContent,
  isLocked,
  isLineError,
  isPlaceError,
  isUnclearLock,
  openPieces,
  withKnownChoices,
  setAddressField,
  setCustomerField,
  setOrderType,
  setPlace,
  withListedPlace,
  setPreorderField,
  setStep,
  shownPieceOf,
  addressFieldOfPath,
  openRejectionKey,
  pickStreetSuggestion,
  type AddressErrorField,
  type AddressField,
  type AddressGapField,
  type CustomerField,
  type DraftStep,
  type DraftEdit,
  type DraftEditFailure,
  type DraftRejection,
  type LockReason,
  type OrderDraft,
  type PieceGroup,
  type PreorderField,
  type StreetPlaceOutcome,
} from './order-draft';
import { pieceAmountsOf } from './piece-amounts';
import { useCreateOrder } from './use-create-order';
import { ManualTotalSheet } from './ManualTotalSheet';
import { useManualTotal, type ManualTotalFacts } from './use-manual-total';
import { useSheetHistory } from './use-sheet-history';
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
  previewRejectionOf,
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
// zusammengefasst, der Fokus geht zurück auf die Position. Außerhalb der Öffnungszeit steht bei den
// Hinweisen der Seite, wann wieder geöffnet wird (Uhrzeit des Servers, Zeitzone des Restaurants), und
// „Bestellung anlegen“ ist mit Grund gesperrt (ADR 0040, Nachtrag 2026-11-03); auf dem leeren Zettel ist
// das noch nicht bekannt, weil keine Vorschau hinausgeht. Kein Inhalt, auch kein Suchbegriff, geht in
// Adresse, Konsole oder Browser-Speicher (Regel 8).

const ORDER_TYPES: readonly OrderType[] = ['delivery', 'pickup', 'takeaway'];

export const LIMIT_TEXT: Readonly<Record<DraftEditFailure, string>> = {
  position_limit: `Höchstens ${MAX_ORDER_POSITIONS} Positionen je Bestellung.`,
  quantity_limit: `Menge höchstens ${MAX_POSITION_QUANTITY} je Position.`,
  option_limit: EXTRAS_LIMIT_TEXT,
  removal_limit: REMOVALS_LIMIT_TEXT,
  unknown_line: 'Diese Position steht nicht mehr auf dem Zettel.',
  field_limit: 'Zu lang für dieses Feld.',
  locked: 'Die Bestellung ist abgeschickt; der Zettel ist bis zum Ergebnis gesperrt.',
};

// Anlegen: geht es noch nicht, ist der Knopf da, aber als nicht verfügbar markiert und nennt den
// Grund — wie der Prototyp jedes noch nicht mögliche Anlegen zeigt. Ohne Ort gibt es keine Zone und
// keine Summe, also keine Lieferung; der Tipp führt zum Ort. Straße und Hausnummer dürfen fehlen, das
// nennt das Blatt vor dem Anlegen (ADR 0040, Nachtrag 2026-11-04).
const NO_ITEMS_TEXT = 'Noch kein Artikel auf dem Zettel.';
const PLACE_MISSING_TEXT = 'Erst die Zone wählen: Liefergebühr und Lieferzeit hängen daran.';

// Warum „Bestellung anlegen“ nicht geht: `shown` steht sichtbar am Knopf, `said` ist die Ansage
// beim Tipp — eine Ansage nennt nie einen Betrag.
interface BlockReason {
  readonly shown: string;
  readonly said: string;
}

function blockOf(text: string): BlockReason {
  return { shown: text, said: text };
}

// Was die Vorschau einer Lieferung am Ort ablehnt, legt auch `createOrder` nicht an; Grund wie im
// Prototyp. Unter dem Mindestbestellwert sperrt nichts: angelegt wird dann nur als Ausnahme (FA-05
// Ausnahme 4b), nach Rückfrage im Blatt.
function deliveryBlockOf(preview: OrderPreviewResponse): BlockReason | null {
  if (preview.quote.order_type !== 'delivery') return null;
  switch (previewRejectionOf(preview)) {
    case 'outside_delivery_area':
      return {
        shown: placeSentence('outside_delivery_area'),
        said: placeSaid('outside_delivery_area'),
      };
    case 'delivery_unavailable':
      return {
        shown: placeSentence('delivery_unavailable'),
        said: placeSaid('delivery_unavailable'),
      };
    default:
      return null;
  }
}

// Stelle der Position, die das Urteil der Vorschau als „aus“ nennt. Wie im Prototyp sperrt das vorab; was
// sonst an einer Position hängt (nicht auf der Karte, kein Preis), entscheidet erst der Server beim Anlegen.
function unavailableIndexOf(preview: OrderPreviewResponse): number | null {
  const { goods } = preview.quote;
  if (previewRejectionOf(preview) !== 'item_unavailable' || goods.ok) return null;
  return goods.item_index;
}

// Fehlbetrag und Mindestwert einer Lieferung unter dem Mindestbestellwert, nur aus der Vorschau des
// Servers; `null` ohne eine solche Vorschau.
interface MinimumShortfall {
  readonly shortfallCents: Cents;
  readonly minimumCents: Cents;
}

function minimumShortfallOf(preview: OrderPreviewState): MinimumShortfall | null {
  if (preview.kind !== 'ready') return null;
  const { quote } = preview.preview;
  if (previewRejectionOf(preview.preview) !== 'below_minimum_order') return null;
  if (quote.order_type !== 'delivery' || quote.charge === null) return null;
  return {
    shortfallCents: quote.charge.minimum_order_shortfall_cents,
    minimumCents: quote.delivery.terms.min_order_cents,
  };
}

// Rückfrage vor dem Anlegen: ein Blatt für alle offenen Punkte (unter dem Mindestbestellwert, leere
// Felder), damit ein Doppeltipp auf „Trotzdem anlegen“ nie zwei Rückfragen ungesehen bestätigt. Die
// Überschrift richtet sich nach dem Inhalt. Der Betrag steht nie in einer Live-Ansage; im Text des
// Blatts und im Hinweis am Knopf ist er zulässig (nur sichtbar bzw. Beschreibung).
const MINIMUM_SHEET_TITLE = 'Unter dem Mindestbestellwert — trotzdem anlegen?';
const MISSING_SHEET_TITLE = 'Nicht alles ausgefüllt';
const BOTH_SHEET_TITLE = 'Unter dem Mindestbestellwert, nicht alles ausgefüllt — trotzdem anlegen?';
const MINIMUM_SHEET_TEXT = 'Angelegt wird dann als Ausnahme; das wird protokolliert.';
const ADDRESS_GAP_SHEET_TEXT =
  'Die Bestellung trägt dann „Adresse nachtragen“. Nachtragen geht später im Detailblatt der Übersicht.';

// Leeres Feld im Blatt; die Reihenfolge ist die, in der „Zurück zum Ausfüllen“ den Fokus setzt.
interface MissingField {
  readonly field: 'name' | 'phone' | AddressGapField;
  readonly text: string;
}

const NAME_MISSING: MissingField = { field: 'name', text: 'Name leer.' };
const PHONE_MISSING: MissingField = { field: 'phone', text: 'Rufnummer leer.' };
const ADDRESS_GAP_MISSING: Readonly<Record<AddressGapField, MissingField>> = {
  street: { field: 'street', text: 'Straße leer.' },
  houseNumber: { field: 'houseNumber', text: 'Hausnummer leer.' },
};

function isAddressGap(field: MissingField['field']): field is AddressGapField {
  return field === 'street' || field === 'houseNumber';
}

// Inhalt der Rückfrage, festgehalten beim Öffnen: ändert sich der Stand (etwa eine Vorschau trifft
// erst danach ein), bleibt das Blatt, wie es gesehen wurde, und „Trotzdem anlegen“ wirkt nur so.
interface CreateSheet {
  readonly kind: 'create';
  readonly belowMinimum: boolean;
  readonly shortfall: MinimumShortfall | null;
  readonly missing: readonly MissingField[];
}

function createSheetTitle(belowMinimum: boolean, missingCount: number): string {
  if (!belowMinimum) return MISSING_SHEET_TITLE;
  return missingCount === 0 ? MINIMUM_SHEET_TITLE : BOTH_SHEET_TITLE;
}

// Feldpfade des Servers, die ein Kundenfeld meinen. `Map` statt Objekt: ein Pfad wie `constructor` darf
// nie auf etwas Geerbtes treffen.
const FIELD_OF_PATH: ReadonlyMap<string, CustomerField> = new Map<string, CustomerField>([
  ['contact_name', 'name'],
  ['contact_phone', 'phone'],
  ['note', 'note'],
]);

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

// Position (1-basiert) aus einem Pfad wie `items.2.quantity`.
function positionOfPath(path: string): number | null {
  const index = /^items\.(\d+)(\.|$)/.exec(path)?.[1];
  return index === undefined ? null : Number(index);
}

// Grund einer sicheren Ablehnung, mit nächstem Schritt; vollständig je Code. Nie ein Wert aus der
// Eingabe (Regel 8) — nur Feldname oder Nummer der Position.
function rejectionReason(rejection: DraftRejection, preorder: boolean): string {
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
        : 'das Restaurant hat gerade geschlossen. Auf Papier aufnehmen oder später erneut anlegen.';
    case 'requested_time_past':
      return 'die Wunschzeit ist schon vorbei. Datum oder Uhrzeit ändern, dann erneut anlegen.';
    case 'day_closed':
      return preorder
        ? 'der Tag der Wunschzeit ist schon abgeschlossen. Datum oder Uhrzeit ändern, dann erneut anlegen.'
        : 'der Tag ist schon abgeschlossen. Auf Papier aufnehmen und beim Inhaber melden.';
    case 'below_minimum_order':
      return 'unter dem Mindestbestellwert. Artikel ergänzen oder als Ausnahme anlegen.';
    case 'outside_delivery_area':
      return `${PLACE_REJECTION_TEXT.outside_delivery_area.inSentence}. ${TO_PICKUP_TEXT}`;
    case 'delivery_unavailable':
      return `${PLACE_REJECTION_TEXT.delivery_unavailable.inSentence}. ${TO_PICKUP_TEXT}`;
    case 'manual_total_exceeds_limit':
      return 'der Gesamtpreis ist zu hoch. Betrag prüfen, dann erneut anlegen.';
    // Die Seite sperrt das Anlegen ohne Wahl schon vorher; kommt es doch an, sagt es dasselbe (ADR 0055).
    case 'choice_missing':
      return 'bei einer Position fehlt die Wahl. Position antippen und wählen.';
    case 'choice_conflict':
      return 'bei einer Position sind zwei Wahlen aus einer Gruppe. Position antippen und eine wählen.';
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

// Ohne gesicherte Verbindung kein Anlegen (ADR 0013: auf Papier, keine Warteschlange); der Grund steht
// am Knopf und geht jedem anderen vor. Bei gestörtem Server (5xx) ebenso, mit eigenem Grund. Während der
// Prüfung nur kurz warten.
const OFFLINE_REASON = 'Offline: diese Bestellung auf Papier aufnehmen.';
const DEGRADED_REASON = 'Server gestört: diese Bestellung auf Papier aufnehmen.';
const CHECKING_REASON = 'Verbindung wird geprüft — einen Moment.';

function connectionReasonOf(connection: ConnectionStatus): string | null {
  switch (connection) {
    case 'offline':
      return OFFLINE_REASON;
    case 'degraded':
      return DEGRADED_REASON;
    case 'checking':
      return CHECKING_REASON;
    case 'online':
      return null;
  }
}

// Hinweis offline oder gestört (Prototyp annahme-bestellung): dauerhaft; den Wechsel sagt die Hülle an.
const OFFLINE_TITLE = 'Keine Verbindung.';
const DEGRADED_TITLE = 'Server gestört.';
const OFFLINE_DETAIL =
  'Diese Bestellung auf Papier aufnehmen; die Eingabe bleibt zum Abschreiben stehen.';

// Nach der Rückkehr, für Eingaben, die während der Störung offen waren: eine gesperrte wird nie von selbst
// gesendet (ADR 0043); eine änderbare mit Inhalt kann schon auf Papier stehen.
const BACK_ONLINE_LOCKED_TEXT =
  'Verbindung wieder da — erst in der Übersicht prüfen, dann erneut versuchen oder verwerfen.';
const OPEN_DURING_OUTAGE_TEXT =
  'Während der Störung offen — schon auf Papier aufgenommen? Dann verwerfen, nicht zusätzlich anlegen.';

export const SEARCH_OFFLINE_TEXT =
  'Artikelsuche ohne Verbindung nicht verfügbar. Suche leeren und über die Kategorien wählen.';

// Das Senden durfte nicht beginnen, weil sich der Entwurf inzwischen geändert hat.
const STALE_TEXT = 'Die Eingabe hat sich gerade geändert. Bitte noch einmal „Bestellung anlegen“.';

export interface MenuEntry {
  readonly item: OrderingMenuItem;
  readonly variant: OrderingMenuVariant;
}

export function entriesByVariant(menu: OrderingMenu): ReadonlyMap<string, MenuEntry> {
  const entries = new Map<string, MenuEntry>();
  for (const category of menu.categories) {
    for (const item of category.items) {
      for (const variant of item.variants) entries.set(variant.id, { item, variant });
    }
  }
  return entries;
}

const NO_ENTRIES: ReadonlyMap<string, MenuEntry> = new Map<string, MenuEntry>();

export interface ItemOnMenu {
  readonly item: OrderingMenuItem;
  readonly categoryId: string;
  readonly categoryName: string;
}

// Artikel der geladenen Karte nach ID: die Treffer der Suche tragen keine Größen.
export function itemsById(menu: OrderingMenu): ReadonlyMap<string, ItemOnMenu> {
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
export function extrasOf(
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

// Weggelassenes einer Position als „− Name“: aus der Karte, sonst aus der Rechnung des Servers, sonst ein
// Hinweis — nie still nichts, wenn etwas weggelassen ist.
export function removalsOf(
  item: OrderingMenuItem | undefined,
  removedIngredientIds: readonly string[],
  serverLine: QuoteLine | undefined,
  menu: MenuState,
): readonly string[] {
  if (removedIngredientIds.length === 0) return [];
  if (item !== undefined) return removalLabels(item, removedIngredientIds);
  if (serverLine !== undefined && serverLine.removals_snapshot.length > 0) {
    return serverLine.removals_snapshot.map((removal) => `− ${removal.name}`);
  }
  return [
    menu.kind === 'ready' ? 'Zutaten weggelassen' : 'Zutaten weggelassen, Karte nicht geladen',
  ];
}

// Stand eines Treffers ohne Größen aus der Karte.
export function hitStateText(menu: MenuState): string {
  if (menu.kind === 'ready') return 'nicht auf der geladenen Karte';
  if (menu.kind === 'loading') return 'Karte wird geladen';
  return 'Karte nicht geladen';
}

const SHEET_LOST_TEXT = 'Die Position steht nicht mehr auf dem Zettel.';
const SHEET_WITHOUT_MENU_TEXT = 'Extras und Notiz erst, wenn die Karte geladen ist.';

// Name einer Position: aus der Karte, sonst aus der Rechnung des Servers, sonst ein Platzhalter, der den
// Stand nennt.
export function lineLabel(
  entry: MenuEntry | undefined,
  serverLine: QuoteLine | undefined,
  menu: MenuState,
): string {
  if (entry !== undefined) {
    const size = shownVariantName(entry.variant.name);
    return size === null ? itemLabel(entry.item) : `${itemLabel(entry.item)}, ${size}`;
  }
  if (serverLine !== undefined) {
    const name = itemLabel({ item_number: serverLine.item_number, name: serverLine.item_name });
    const size = shownVariantName(serverLine.variant_name);
    return size === null ? name : `${name}, ${size}`;
  }
  if (menu.kind === 'ready') return 'Artikel nicht mehr auf der Karte';
  if (menu.kind === 'loading') return 'Artikel (Karte wird geladen)';
  return 'Artikel (Karte nicht geladen)';
}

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

// Wohin der Fokus nach dem nächsten Zeichnen geht: Mengenwahl einer Zeile, die Überschrift des
// Zettels, ein Kundenfeld, ein Feld der Lieferadresse, das Suchfeld, „Bestellung anlegen“, „Erneut
// versuchen“, „Eingabe verwerfen“, die Überschrift des Schritts „Kunde“ oder ein Schritt-Reiter.
type FocusTarget =
  | { readonly line: string }
  | { readonly edit: string }
  | { readonly category: string }
  | { readonly field: CustomerField }
  | { readonly address: AddressErrorField }
  | { readonly preorder: PreorderField }
  | { readonly tab: DraftStep }
  | 'search'
  | 'ticket'
  // Summen-Knopf „Gesamtpreis ändern“ (sonst die Überschrift des Zettels).
  | 'sum'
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
      <DraftPage
        key={props.draft.id}
        {...props}
        now={now}
        menu={menu}
        places={places}
        previewMemo={previewMemo}
      />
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
  places,
  previewMemo,
  now,
  timezone,
  connection = 'online',
  openDuringOutage = false,
}: DraftPageProps) {
  const offline = isOffline(connection);
  const connectionReason = connectionReasonOf(connection);
  const menuHeadingId = useId();
  const createWhyId = useId();
  const nextWhyId = useId();
  const outageId = useId();
  // Jede Ansage ist ein neuer Textknoten, damit auch eine Wiederholung angesagt wird.
  const [said, setSaid] = useState<{ readonly text: string; readonly key: number } | null>(null);
  // Nach einer Ortswahl: „wird geprüft“ erst ansagen, wenn die Anfrage nach der Tipp-Pause
  // hinausgeht — Pfeiltasten auf der Auswahl lösen bei jedem Schritt eine Wahl aus.
  const placeCheckRef = useRef(false);
  const preview = useOrderPreview(
    api,
    draft,
    onSessionExpired,
    previewDelayMs,
    previewMemo,
    (body) => {
      if (body.order_type !== 'delivery') placeCheckRef.current = false;
      if (!placeCheckRef.current) return;
      placeCheckRef.current = false;
      setSaid((last) => ({ text: 'Liefergebiet wird geprüft …', key: (last?.key ?? 0) + 1 }));
    },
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
  // Wechsel nach geschlossen: einmal mit der Uhrzeit ansagen, gleich bei welcher Bestellart. Was beim
  // Einhängen schon galt, ist bekannt. Die Rückkehr sagen die Summe bzw. der Satz zur Lieferung an.
  const [closedSaid, setClosedSaid] = useState(closedNow);
  if (closedSaid !== closedNow && connection !== 'checking') {
    setClosedSaid(closedNow);
    if (nextOpening !== null) {
      const text = closedBlockText(nextOpening.reopensAt, timezone, now());
      setSaid((last) => ({ text, key: (last?.key ?? 0) + 1 }));
    }
  }
  // Solange geschlossen ist, fragt die Seite wieder: zur genannten Öffnung, sonst gilt der stehende
  // Zettel erst, wenn jemand ihn ändert. Der Knopf bliebe gesperrt, obwohl längst geöffnet ist.
  const { retry: retryPreview } = preview;
  const closedAnswer =
    preview.state.kind === 'ready' && !preview.state.preview.time.now.open
      ? preview.state.preview.time.now
      : null;
  useEffect(() => {
    if (closedAnswer === null) return;
    const timer = setTimeout(retryPreview, recheckDelayMs(closedAnswer.reopens_at, now()));
    return () => clearTimeout(timer);
  }, [closedAnswer, retryPreview, now]);
  // Angelegt, während diese Eingabe zu sehen war (oder über „… öffnen“ hierher): dann bekommt die
  // Bestätigung den Fokus. Beim bloßen Umschalten auf eine angelegte Eingabe bleibt er am Umschalter.
  const [createdHere] = useState(draft.submission.kind !== 'created');
  const menuHeadingRef = useRef<HTMLHeadingElement>(null);
  const ticketHeadingRef = useRef<HTMLHeadingElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Zuletzt hinzugefügte oder erhöhte Position: nach dem Zeichnen im Zettel sichtbar machen.
  const revealLineRef = useRef<string | null>(null);
  // Ein Artikel „momentan aus“ wurde angetippt: seinen Hinweis nach dem Zeichnen in der Liste zeigen.
  const revealBlockedRef = useRef(false);
  const createRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<Partial<Record<DraftStep, HTMLButtonElement | null>>>({});
  const tabIds = { items: useId(), customer: useId() };
  const panelId = useId();
  const tabWhyId = useId();
  const narrow = useNarrow();
  const phoneRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const streetRef = useRef<HTMLInputElement>(null);
  const houseNumberRef = useRef<HTMLInputElement>(null);
  const floorRef = useRef<HTMLInputElement>(null);
  const placeRef = useRef<HTMLSelectElement>(null);
  const placeReadOnlyRef = useRef<HTMLInputElement>(null);
  const preorderDateRef = useRef<HTMLInputElement>(null);
  const preorderClockRef = useRef<HTMLInputElement>(null);
  // Nach dem ersten Versuch, ohne Ort anzulegen, steht die Meldung am Ort.
  const [addressTried, setAddressTried] = useState(false);
  const pendingFocusRef = useRef<FocusTarget | null>(null);
  // Nach der Ablehnung einer Position: die neue Vorschau nennt sie, dann geht der Fokus dorthin.
  const awaitLineFocusRef = useRef(false);
  // Offenes Blatt: Rückfrage bei fehlendem Namen, vor dem Verwerfen, oder eine Position (Extras, Notiz).
  // `create`: die eine Rückfrage vor dem Anlegen (Mindestbestellwert und leere Felder). `total`:
  // „Gesamtpreis ändern“ mit den Beträgen beim Öffnen.
  const [sheet, setSheet] = useState<
    | CreateSheet
    | 'discard'
    | { readonly pieces: PieceGroup }
    | { readonly total: ManualTotalFacts }
    | null
  >(null);
  // Suche: der Begriff lebt nur hier (nicht gemerkt, nie im Browser-Speicher).
  const [query, setQuery] = useState('');
  // Offline fragt die Suche nicht; der Begriff bleibt im Feld.
  const search = useMenuSearch(api, offline ? '' : query, onSessionExpired, searchDelayMs);
  const ownSearchInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = searchFieldRef ?? ownSearchInputRef;
  // Zuletzt fokussiertes Element der Seite: verschwindet es beim Wechsel der Verbindung (ein Knopf zum
  // Neuladen, der offline nicht hilft), geht der Fokus auf einen bleibenden Nachbarn statt ins Leere.
  // Geht der Fokus woandershin oder ins Leere, während das Element noch steht (Tipp daneben), ist es kein
  // Ziel mehr; ebenso nach einer Behandlung — so holt kein veraltetes Ziel den Fokus zurück.
  const lastFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      lastFocusRef.current =
        target instanceof HTMLElement && rootRef.current?.contains(target) === true ? target : null;
    };
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget !== null) return;
      const target = event.target;
      // Erst nach dem Ereignis entscheiden: verschwand das Element, bleibt es das Ziel für den Nachbarn.
      queueMicrotask(() => {
        if (
          target instanceof HTMLElement &&
          target.isConnected &&
          lastFocusRef.current === target
        ) {
          lastFocusRef.current = null;
        }
      });
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);
  useLayoutEffect(() => {
    const last = lastFocusRef.current;
    if (last === null || last.isConnected) return;
    lastFocusRef.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    switch (last.dataset['refocus']) {
      case 'ticket':
        ticketHeadingRef.current?.focus();
        return;
      case 'search':
        searchInputRef.current?.focus();
        return;
      case 'place':
        (placeRef.current ?? placeReadOnlyRef.current)?.focus();
        return;
      case 'menu':
        menuHeadingRef.current?.focus();
        return;
      default:
        return;
    }
  }, [offline, searchInputRef]);
  // Nach jedem Zeichnen: steht die zuletzt hinzugefügte Position schon im Zettel, rollt nur der
  // Positionsbereich zu ihr (bei voller Liste stünde sie sonst unsichtbar unten). Ohne eigenen
  // Scrollbereich (hochkant, schmal) bewegt sich nichts. Ebenso der Hinweis unter einem angetippten
  // Artikel „momentan aus“: an der letzten sichtbaren Zeile entstünde er sonst unter dem Rand der Liste.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const lineId = revealLineRef.current;
    // Je Hinzufügen nur ein Versuch: fehlt die Zeile, soll ein späteres Zeichnen nicht ungefragt rollen.
    revealLineRef.current = null;
    if (lineId !== null) {
      const ticket = root.querySelector('.ticket');
      const row = ticket
        ?.querySelector(`[data-line-id="${CSS.escape(lineId)}"]`)
        ?.closest('.cart__line');
      if (ticket !== null && row !== null && row !== undefined) revealInOwnArea(row, ticket);
    }
    if (!revealBlockedRef.current) return;
    revealBlockedRef.current = false;
    const blockedRow = root.querySelector('.items .item__blocked')?.closest('.item');
    const list = blockedRow?.closest('.items');
    if (blockedRow !== null && blockedRow !== undefined && list !== null && list !== undefined) {
      revealInOwnArea(blockedRow, list);
    }
  });
  const resultsRef = useRef<HTMLDivElement>(null);
  const [chosenCategoryId, setChosenCategoryId] = useState<string | null>(null);
  // Zuletzt angetippter Artikel „momentan aus“: unter seiner Zeile steht der Grund.
  const [blockedItemId, setBlockedItemId] = useState<string | null>(null);
  const sheetOpen = sheet !== null;
  const say = (text: string) => setSaid((last) => ({ text, key: (last?.key ?? 0) + 1 }));
  // Grenze sichtbar am Zettel, bis zur nächsten gelungenen Änderung.
  const [notice, setNotice] = useState<string | null>(null);
  // Zuletzt angesagter Stand der Summe; nachgeführt während des Zeichnens (abgeleiteter Zustand),
  // damit eine Ansage nur bei einem neuen Stand erscheint. Beim Einhängen (anderer Entwurf,
  // gemerkte Vorschau) wird nichts angesagt: der Stand beim ersten Zeichnen gilt als schon gesagt.
  // Bei Lieferung schweigt sie; dort sagt der eine Satz zum Stand an (unten). Während Lieferung
  // hält sie `NOTHING_SAID`: nach einem Wechsel zu Abholung oder Mitnehmen kommt kein veralteter
  // Satz der Lieferung und kein „Summe steht wieder da“.
  const sumForDelivery = draft.orderType === 'delivery';
  const [sumSaidAtMount] = useState(() =>
    sumForDelivery ? NOTHING_SAID : nextSumAnnouncement(NOTHING_SAID, preview.state),
  );
  const [sumSaid, setSumSaid] = useState<SumSaid>(sumSaidAtMount);
  // Während die Verbindung geprüft wird, schweigt die Summe: ein Fehlschlag kann noch zur Störung
  // gehören, die die Hülle ansagt (ADR 0045). Endet die Prüfung mit online, gilt er und wird gesagt.
  const nextSumSaid = sumForDelivery
    ? NOTHING_SAID
    : connection === 'checking'
      ? sumSaid
      : nextSumAnnouncement(sumSaid, preview.state);
  if (nextSumSaid !== sumSaid) setSumSaid(nextSumSaid);

  // Der eine Satz zum Stand einer Lieferung (`deliveryStatusText`), nachgeführt während des
  // Zeichnens: ändert er sich, während die Seite eingehängt ist, wird er einmal angesagt. Beim
  // Einhängen gilt der aktuelle Satz als gesagt; ist noch keine Antwort da, wird die erste zur
  // selben Fassung still übernommen. Ohne Lieferung (und nach einer Ortswahl) ist er vergessen.
  const statusForgotten = draft.orderType !== 'delivery' || nextOpening !== null;
  const statusText = statusForgotten ? null : deliveryStatusText(preview.state);
  const [statusSaid, setStatusSaid] = useState<StatusSaid>(() => ({
    text: statusText,
    adoptVersion: statusText === null && !statusForgotten ? preview.versionKey : null,
  }));
  const statusStep = nextStatus(
    statusSaid,
    statusText,
    statusForgotten,
    preview.versionKey,
    preview.state.kind === 'ready',
  );
  // Während der Prüfung der Verbindung hält der Satz wie die Summe still (ADR 0045, siehe oben).
  if (statusStep.next !== statusSaid && connection !== 'checking') {
    setStatusSaid(statusStep.next);
    const said = statusStep.next.text;
    if (statusStep.announce && said !== null) {
      setSaid((last) => ({ text: said, key: (last?.key ?? 0) + 1 }));
    }
  }

  // Fokus nach dem Ausgang des Anlegens: eine sichere Ablehnung führt zum Feld oder zur Position,
  // ein unklarer Ausgang zu „Erneut versuchen“. Abgeleitet aus dem Entwurf, gleich welche Seite
  // gesendet hat; nur wenn sich der Stand ändert, während diese Seite eingehängt ist — was beim
  // Einhängen schon da war, gilt als gesehen (nach einem Wechsel der Ansicht behält die Hülle den
  // Fokus auf der Überschrift). Vor dem Effekt, der den Fokus setzt, damit er das Ziel im selben
  // Durchgang anwendet.
  const outcomeKey = outcomeKeyOf(draft);
  const seenOutcomeRef = useRef(outcomeKey);
  // Eine Sperre, die beim Einhängen schon bestand, ist bekannt: ihr Hinweis steht sichtbar, aber nicht in
  // der Alarm-Region (sonst läse ein Vorleser ihn beim Öffnen des Entwurfs sofort vor). Die Region
  // bleibt eingehängt, damit ein neuer Stand angesagt wird.
  const [lockKeyAtMount] = useState(() => (draft.submission.kind === 'locked' ? outcomeKey : null));
  useEffect(() => {
    if (outcomeKey === seenOutcomeRef.current) return;
    seenOutcomeRef.current = outcomeKey;
    const { submission } = draft;
    if (submission.kind === 'locked') {
      pendingFocusRef.current = 'retry';
      return;
    }
    if (submission.kind !== 'editing' || submission.rejection === null) return;
    const { error, paths } = submission.rejection;
    const path = paths[0];
    const field = path === undefined ? undefined : FIELD_OF_PATH.get(path);
    const addressField = path === undefined ? undefined : addressFieldOfPath(path);
    const position = path === undefined ? null : positionOfPath(path);
    const line = position === null ? undefined : draft.lines[position];
    if (field !== undefined) pendingFocusRef.current = { field };
    else if (addressField !== undefined) pendingFocusRef.current = { address: addressField };
    else if (line !== undefined) pendingFocusRef.current = { line: line.lineId };
    else if (isLineError(error)) {
      // Die Antwort nennt die Position nicht; die neue Vorschau tut es.
      pendingFocusRef.current = 'ticket';
      awaitLineFocusRef.current = true;
    } else if (isPlaceError(error)) {
      pendingFocusRef.current = { address: 'place' };
    } else if (error === 'requested_time_past' || (error === 'closed' && when === 'preorder')) {
      pendingFocusRef.current = { preorder: 'clock' };
    } else if (error === 'below_minimum_order') {
      // Wie „Artikel ergänzen“: in den Schritt „Artikel“ (setzt der Entwurf), Fokus ins Suchfeld.
      pendingFocusRef.current = 'search';
    } else pendingFocusRef.current = 'create';
    // Nur bei einem neuen Stand; der Entwurf dazu ist der dieser Kennung.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcomeKey]);

  // Fokus nach dem Entfernen erst, wenn die neue Zeilenliste gezeichnet ist.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    if (target === 'ticket') {
      ticketHeadingRef.current?.focus();
      return;
    }
    if (target === 'sum') {
      const button = rootRef.current?.querySelector<HTMLElement>('[data-sum-tap]');
      if (button === null || button === undefined) ticketHeadingRef.current?.focus();
      else button.focus();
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
    if (target === 'search') {
      searchInputRef.current?.focus();
      return;
    }
    if ('preorder' in target) {
      (target.preorder === 'date' ? preorderDateRef : preorderClockRef).current?.focus();
      return;
    }
    if ('address' in target) {
      const field = target.address;
      if (field === 'place') (placeRef.current ?? placeReadOnlyRef.current)?.focus();
      else if (field === 'street') streetRef.current?.focus();
      else if (field === 'houseNumber') houseNumberRef.current?.focus();
      else floorRef.current?.focus();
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
      // Bei einer Sperre zuerst ihr Titel: er nennt den Grund, den „Erneut versuchen“ allein nicht sagt.
      root?.querySelector<HTMLElement>('.ticket__alert [tabindex="-1"]') ??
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
  });

  const entries = useMemo(
    () => (menu.state.kind === 'ready' ? entriesByVariant(menu.state.menu) : NO_ENTRIES),
    [menu.state],
  );
  const menuItems = useMemo(
    () => (menu.state.kind === 'ready' ? itemsById(menu.state.menu) : NO_ITEMS),
    [menu.state],
  );
  // Nach jedem Laden der Karte: eine Wahl, deren Option oder Gruppe es nicht mehr gibt, fällt weg (ADR 0055).
  useEffect(() => {
    if (entries === NO_ENTRIES || isLocked(draft)) return;
    const next = withKnownChoices(draft, (line) =>
      entries
        .get(line.variantId)
        ?.item.choice_groups.flatMap((group) => group.choices.map((choice) => choice.id)),
    );
    if (next !== draft) onDraftChange(draft, next);
  }, [entries, draft, onDraftChange]);

  // Stand der Suche einmal ansagen, nie mit dem Begriff: die Zahl der Treffer je Begriff (wieder bei
  // jedem Wechsel des Begriffs, auch zurück zu einem schon beantworteten), gebremst, gescheitert,
  // unzulässig. Ein leeres Feld vergisst die letzte Ansage.
  const searchState = search.state;
  const searchTerm = query.trim();
  // Den Wechsel der Verbindung sagt die Hülle an, nicht die Suche: beim Wechsel nach offline wird der
  // stehende Begriff nur gemerkt (erst Tippen während der Störung sagt einmal, warum es nichts gibt), und
  // die Antwort der nach der Rückkehr wiederholten Suche zum selben Begriff wird nicht angesagt.
  const searchSaidRef = useRef<{ readonly term: string; readonly kind: string } | null>(null);
  const searchOfflineRef = useRef(offline);
  useEffect(() => {
    const switched = searchOfflineRef.current !== offline;
    searchOfflineRef.current = offline;
    if (searchTerm === '') {
      searchSaidRef.current = null;
      return;
    }
    if (offline) {
      const last = searchSaidRef.current;
      if (switched) {
        searchSaidRef.current = { term: searchTerm, kind: 'offline_unsaid' };
        return;
      }
      if (last?.kind === 'offline') return;
      if (last?.kind === 'offline_unsaid' && last.term === searchTerm) return;
      // Offline einmal sagen, warum es keine Treffer gibt — nie still „kein Treffer“.
      searchSaidRef.current = { term: searchTerm, kind: 'offline' };
      setSaid((previous) => ({ text: SEARCH_OFFLINE_TEXT, key: (previous?.key ?? 0) + 1 }));
      return;
    }
    if (switched) {
      searchSaidRef.current = { term: searchTerm, kind: 'resumed' };
      return;
    }
    if (
      searchState.kind === 'idle' ||
      searchState.kind === 'pending' ||
      searchState.kind === 'expired'
    ) {
      return;
    }
    const last = searchSaidRef.current;
    if (last !== null && last.term === searchTerm && last.kind === searchState.kind) return;
    searchSaidRef.current = { term: searchTerm, kind: searchState.kind };
    // Die wiederholte Suche nach der Rückkehr: Treffer wie vorher, nicht noch einmal ansagen.
    if (last?.kind === 'resumed' && last.term === searchTerm && searchState.kind === 'ready')
      return;
    const text =
      searchState.kind === 'ready'
        ? hitsAnnouncement(searchState.suggestions.length)
        : searchState.kind === 'rate_limited'
          ? SEARCH_LIMITED_TEXT
          : searchState.kind === 'invalid'
            ? SEARCH_INVALID_TEXT
            : searchFailedText(searchState);
    setSaid((previous) => ({ text, key: (previous?.key ?? 0) + 1 }));
  }, [searchState, searchTerm, offline]);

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
        menu.state,
      ),
      ...extrasOf(
        entries.get(line.variantId)?.item,
        line.optionIds,
        serverLines?.[index],
        menu.state,
      ),
    ],
    note: line.note.trim(),
    open: openChoiceText(entries.get(line.variantId)?.item, line),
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
      revealBlockedRef.current = true;
      setBlockedItemId(item.id);
      say(`${itemLabel(item)} ist ${UNAVAILABLE_TEXT}. Eine Alternative anbieten.`);
      return;
    }
    // Mit Pflicht-Auswahl (ADR 0055) immer eine neue Position, und das Blatt öffnet sich mit der Wahl oben.
    const needsChoice = item.choice_groups.length > 0;
    const next = apply(addItem(draft, item.id, variant.id, needsChoice));
    if (next === null) return;
    revealLineRef.current = changedLineId(draft.lines, next.lines);
    setBlockedItemId(null);
    const opened = sheetForNewChoice(next, revealLineRef.current, item);
    if (opened !== null) {
      setSheet({ pieces: opened });
      say(
        `${itemLabel(item)} aufgenommen. ${articleCount(next)} Artikel.${choiceAskAfterAdd(item)}`,
      );
      return;
    }
    // Mit der Zahl der Artikel, nie mit einem Betrag (den nennt nur der Server).
    say(`${withSize(itemLabel(item), variant.name)} aufgenommen. ${articleCount(next)} Artikel`);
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
    const opening = openPieces(draft, lineId);
    if (!opening.ok) {
      say(LIMIT_TEXT[opening.reason]);
      return;
    }
    // Ein Hinweis von vorher am Zettel steht sonst auch im Blatt, als gehörte er zu den Stücken.
    setNotice(null);
    setSheet({ pieces: opening.group });
  };

  const sheetGroup =
    typeof sheet === 'object' && sheet !== null && 'pieces' in sheet ? sheet.pieces : null;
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
  }, [sheetLost]);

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

  const sheetTotal =
    typeof sheet === 'object' && sheet !== null && 'total' in sheet ? sheet.total : null;
  const manualTotal = useManualTotal({
    draft,
    preview: preview.state,
    offline,
    applyEdit: apply,
    say,
    onOpen: (facts) => setSheet({ total: facts }),
    onClose: (focus) => {
      setSheet(null);
      pendingFocusRef.current = focus;
    },
  });

  // Nach „Zurück zum Ausfüllen“ nennt jedes leere Feld den Grund, bis es ausgefüllt ist (Prototyp
  // `backToFill`, `warned`); der Fokus steht im ersten.
  const [warned, setWarned] = useState(false);
  const backToFill = ({ field }: MissingField) => {
    setWarned(true);
    pendingFocusRef.current = isAddressGap(field) ? { address: field } : { field };
  };
  // Ohne Wirkung schließen (Escape, Schleier, Zurück-Geste): mit unterschrittenem Mindestwert zurück auf
  // „Bestellung anlegen“, sonst wie „Zurück zum Ausfüllen“.
  const dismissCreateSheet = (shown: CreateSheet) => {
    const first = shown.missing[0];
    if (shown.belowMinimum || first === undefined) pendingFocusRef.current = 'create';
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
      pendingFocusRef.current = draft.submission.kind === 'editing' ? 'discard' : 'retry';
      return;
    }
    if (typeof sheet === 'object' && sheet !== null && 'kind' in sheet) {
      dismissCreateSheet(sheet);
      return;
    }
    pendingFocusRef.current = 'create';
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
    pendingFocusRef.current = neighbour === undefined ? 'ticket' : { line: neighbour.lineId };
  };

  const { submission } = draft;
  const locked = isLocked(draft);
  // Eine offene Pflicht-Auswahl sperrt „Weiter“ und das Anlegen (ADR 0055).
  const choiceBlock = choiceBlockText(draft.lines, (line) => entries.get(line.variantId)?.item);
  const sending = submission.kind === 'sending';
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
  const requestedState =
    preview.state.kind === 'ready' ? preview.state.preview.time.requested : null;
  const preorderText = requestedText({
    state: requestedState,
    date: draft.time.date,
    clock: draft.time.clock,
    timezone,
    checking: preview.state.kind === 'ready' || preview.state.kind === 'pending',
  });
  const preorderBlock = when === 'preorder' ? preorderText.block : null;
  const chosenMinutes = chosenMinutesOf(draft.time, preselectedMinutes);
  const timeHint =
    when === 'preorder'
      ? preorderHint(draft.time.date, draft.time.clock, today)
      : chosenMinutes === null
        ? null
        : durationHint(draft.orderType, chosenMinutes);
  const placeMissing = delivery && draft.address.place === null;
  const unavailableLine =
    preview.state.kind === 'ready' ? unavailableIndexOf(preview.state.preview) : null;
  const unavailableEntry = unavailableLine === null ? undefined : draft.lines[unavailableLine];
  const unavailableName =
    unavailableEntry === undefined
      ? 'Ein Artikel'
      : (entries.get(unavailableEntry.variantId)?.item.name ?? 'Ein Artikel');
  const block: BlockReason | null =
    connectionReason !== null
      ? blockOf(connectionReason)
      : draft.lines.length === 0
        ? blockOf(NO_ITEMS_TEXT)
        : choiceBlock !== null
          ? blockOf(choiceBlock)
          : closedReason !== null
            ? blockOf(closedReason)
            : preorderBlock !== null
              ? blockOf(preorderBlock)
              : placeMissing
                ? blockOf(PLACE_MISSING_TEXT)
                : unavailableLine !== null
                  ? blockOf(`${unavailableName} ist inzwischen aus. Entfernen oder ersetzen.`)
                  : preview.state.kind === 'ready'
                    ? deliveryBlockOf(preview.state.preview)
                    : null;
  const blockReason = block?.shown ?? null;
  // Unter dem Mindestbestellwert, laut Vorschau oder letzter sicherer Ablehnung: Anlegen nur als
  // Ausnahme. Der Hinweis am Knopf nennt den Mindestwert nur aus der Vorschau.
  const shortfall = delivery ? minimumShortfallOf(preview.state) : null;
  const belowMinimum =
    canWaiveMinimum(draft) &&
    (shortfall !== null ||
      (submission.kind === 'editing' && submission.rejection?.error === 'below_minimum_order'));
  // Ohne Vorschau, die den Mindestwert nennt (etwa nach einer 409 bei Vorschau „erreicht“), ohne Betrag.
  const minimumHint = !belowMinimum
    ? null
    : shortfall === null
      ? 'Unter dem Mindestbestellwert — Anlegen nur als Ausnahme.'
      : `Unter dem Mindestbestellwert von ${formatCents(shortfall.minimumCents)} — Anlegen nur als Ausnahme.`;
  const createHint = blockReason ?? minimumHint;
  // Ob der Server einen Namen erwartet, sagt die Vorschau; ohne sie gilt er als erwartet (nur ein Hinweis).
  const nameExpected =
    preview.state.kind === 'ready' ? preview.state.preview.contact_name_expected : true;
  // Wie im Prototyp (`empties`): bei Abholung und Lieferung fehlen Name und Rufnummer, bei
  // Mitnehmen nur ein erwarteter Name (keine Rufnummer am Tresen), bei Lieferung auch Straße und
  // Hausnummer. Nur ein Hinweis — „Trotzdem anlegen“ bleibt möglich.
  const missing: readonly MissingField[] = [
    ...(draft.orderType !== 'takeaway' && draft.customer.phone.trim() === ''
      ? [PHONE_MISSING]
      : []),
    ...(nameExpected && draft.customer.name.trim() === '' ? [NAME_MISSING] : []),
    ...(delivery ? addressGaps(draft.address).map((gap) => ADDRESS_GAP_MISSING[gap]) : []),
  ];

  // Nach dem Absenden ist nichts mehr zu füllen; die Felder sind dann nur lesbar.
  const emptyHintOf = (wanted: MissingField['field']): string | null =>
    warned && !locked ? (missing.find(({ field }) => field === wanted)?.text ?? null) : null;

  // Scheitert das Laden der Orte, während Schritt 2 einer Lieferung offen ist: einmal ansagen.
  const placesKind = places.state.kind;
  const placesKindRef = useRef(placesKind);
  useEffect(() => {
    const before = placesKindRef.current;
    placesKindRef.current = placesKind;
    if (placesKind !== 'failed' || before === 'failed' || step !== 'customer' || !delivery) return;
    setSaid((last) => ({
      // Offline hilft „Erneut laden“ nicht; nach der Rückkehr lädt die Seite selbst neu.
      text: offline
        ? PLACES_OFFLINE_TEXT
        : `${PLACES_FAILED_TEXT} Erneut laden oder auf Papier aufnehmen.`,
      key: (last?.key ?? 0) + 1,
    }));
    // Nur beim Scheitern ansagen; einen späteren Wechsel der Verbindung sagt die Hülle an.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placesKind, step, delivery]);

  const changeCustomer = (field: CustomerField, value: string) => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    apply(setCustomerField(draft, field, value));
  };

  const changeWhen = (next: 'minutes' | 'preorder') => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    apply(chooseWhen(draft, next, today));
    say(next === 'preorder' ? 'Vorbestellung' : 'Dauer');
  };

  const changeMinutes = (minutes: number) => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    apply(chooseMinutes(draft, minutes));
    say(minutesLabel(minutes));
  };

  const changePreorder = (field: PreorderField, value: string) => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    apply(setPreorderField(draft, field, value));
  };

  const changeAddress = (field: AddressField, value: string) => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    apply(setAddressField(draft, field, value));
  };

  // Ein Ort ist gesetzt (gewählt oder aus einem Straßenvorschlag): das Ergebnis wird wieder angesagt,
  // auch wenn es dasselbe ist wie vorher. Eine Ansage zum alten Ort verschwindet sofort; „wird geprüft“
  // kommt mit der Anfrage. Ohne Position gibt es keine Vorschau, also nichts anzukündigen; den Wert
  // nennt der Vorleser selbst (Pfeiltasten in der Auswahl lösen so keinen Schwall von Ansagen aus).
  const placeChanged = () => {
    setStatusSaid(NOTHING_SAID_STATUS);
    setSaid(null);
    // Ist geschlossen, prüft der Server kein Liefergebiet; bei einer Vorbestellung gilt die Wunschzeit.
    placeCheckRef.current = draft.lines.length > 0 && (nextOpening === null || when === 'preorder');
  };

  const choosePlace = (place: DeliveryPlace | null) => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    if (apply(setPlace(draft, place)) === null) return;
    if (place !== null) {
      placeChanged();
      return;
    }
    setStatusSaid(NOTHING_SAID_STATUS);
    placeCheckRef.current = false;
    say('Keine Zone gewählt.');
  };

  // Straßenvorschlag übernehmen: Straße und, wenn eindeutig, der Ort aus der Ortsliste. Ändert sich
  // der Ort, gilt dasselbe wie bei der Ortswahl; den Ausgang sagt das Straßenfeld selbst an.
  const pickStreet = (suggestion: StreetSuggestion): StreetPlaceOutcome | null => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return null;
    }
    const listed = places.state.kind === 'ready' ? places.state.places : null;
    const pick = pickStreetSuggestion(draft, suggestion, listed);
    if (!pick.ok) {
      apply(pick);
      return null;
    }
    if (apply({ ok: true, draft: pick.draft }) === null) return null;
    if (pick.place === 'set' || pick.place === 'changed') placeChanged();
    return pick.place;
  };

  // „Artikel ergänzen“ (unter dem Mindestwert): zurück zu den Artikeln, Fokus ins Suchfeld.
  const moreItems = () => {
    if (locked) {
      say(LIMIT_TEXT.locked);
      return;
    }
    if (onDraftChange(draft, setStep(draft, 'items'))) pendingFocusRef.current = 'search';
  };

  const retryPlaces = () => {
    places.retry();
    // Der Knopf verschwindet beim Laden; die Ortsauswahl bleibt.
    placeRef.current?.focus();
  };

  // Summe der Vorschau beim Absenden, für den Abgleich in der Bestätigung: eine angenommene, mit der
  // Ausnahme auch die unter dem Mindestbestellwert (sie ist vollständig gerechnet). Bewusst die aktuelle
  // Vorschau, nicht der beim Öffnen des Blatts festgehaltene Stand: der Body entsteht aus dem aktuellen
  // Entwurf, und die Bestätigung vergleicht mit der Summe genau dieses Bodys.
  const send = (text: string, waive: boolean) => {
    const ready = preview.state.kind === 'ready' ? preview.state.preview : null;
    const charge =
      ready !== null && (ready.verdict.ok || (waive && shortfall !== null))
        ? ready.quote.charge
        : null;
    // Zahlbar laut Vorschau: ein gesetzter Betrag nur, wenn der Server ihn in dieser Antwort nennt.
    // Ist ein Betrag gesetzt, nennt die Vorschau ihn aber nicht (etwa unter dem Mindestwert), gibt es
    // keinen Vergleichswert.
    const payable =
      ready === null || charge === null
        ? null
        : ready.manual_total !== null
          ? ready.manual_total.total_cents
          : draft.manualTotalCents === null
            ? charge.computed_total_cents
            : null;
    const refused = sendDraft(payable, {
      ...(waive ? { waiveMinimumOrder: true } : {}),
      ...(preselectedMinutes === null ? {} : { preselectedMinutes }),
    });
    switch (refused) {
      case null:
        say(text);
        return;
      case 'stale':
        setNotice(STALE_TEXT);
        say(STALE_TEXT);
        return;
      // Inzwischen ohne Verbindung: nichts ging hinaus, der Knopf nennt den Grund.
      case 'offline':
        say(connectionReason ?? OFFLINE_REASON);
        return;
      // Schon vorher abgefangen und sichtbar: der Knopf ist gesperrt und nennt den Grund (leerer
      // Zettel, Adresse), läuft gerade, ist angelegt oder vom Vortag.
      case 'no_items':
      case 'address':
      case 'time':
      case 'sending':
      case 'created':
      case 'carried':
        return;
      default: {
        const unknown: never = refused;
        return unknown;
      }
    }
  };

  const onCreate = () => {
    if (locked) return;
    if (connectionReason !== null) {
      say(connectionReason);
      return;
    }
    if (block !== null) {
      say(block.said);
      // Ist geschlossen, hilft kein Feld und keine Position: Es gibt nichts, wohin der Fokus führen könnte.
      if (draft.lines.length === 0 || closedReason !== null) return;
      if (preorderBlock !== null) {
        pendingFocusRef.current = { preorder: preorderText.field === 'date' ? 'date' : 'clock' };
      } else if (placeMissing) {
        setAddressTried(true);
        pendingFocusRef.current = { address: 'place' };
      } else if (delivery && previewRejectsPlace(preview.state)) {
        pendingFocusRef.current = { address: 'place' };
      } else if (unavailableEntry !== undefined) {
        // Wie bei einer Ablehnung der Position: zu den Artikeln, Fokus auf die Position.
        goToStep('items', { line: unavailableEntry.lineId });
      }
      return;
    }
    if (belowMinimum || missing.length > 0) {
      setSheet({ kind: 'create', belowMinimum, shortfall, missing });
      return;
    }
    send('Bestellung wird angelegt …', false);
  };

  // Der Anlegen-Knopf bleibt während des Sendens stehen (beschäftigt): ein bleibendes Fokusziel.
  const retry = () => {
    // Ohne gesicherte Verbindung nichts senden; nach der Rückkehr nur auf ausdrücklichen Tipp (ADR 0043).
    if (connectionReason !== null) {
      say(connectionReason);
      return;
    }
    pendingFocusRef.current = 'create';
    // Der abgeschickte Body geht unverändert noch einmal hinaus, mit oder ohne Ausnahme.
    send('Bestellung wird erneut angelegt …', false);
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

  // Ansage zum Stand der Karte nur bei ihrem eigenen Wechsel (Laden, Scheitern — offline mit dem Satz
  // zum Papier), nie beim Wechsel der Verbindung: den sagt die Hülle an, und nach der Rückkehr lädt die
  // Karte selbst still neu — ohne die alte Fehleransage und ohne „Karte wird geladen“.
  const menuSaidText = () =>
    menu.state.kind === 'loading' && menu.quietLoading ? '' : menuAnnouncement(menu.state, offline);
  const [menuSaid, setMenuSaid] = useState(() => ({ state: menu.state, text: menuSaidText() }));
  if (menuSaid.state !== menu.state) {
    setMenuSaid({ state: menu.state, text: menuSaidText() });
  }

  // Stand der Karte über den Treffern, solange sie nicht bereit ist: die Treffer brauchen ihre Größen.
  // Offline hilft „Karte neu laden“ nicht; nach der Rückkehr lädt die Seite selbst neu.
  const hitsMenuNote = () =>
    menu.state.kind === 'loading' ? (
      <p className="results__head">Karte wird geladen…</p>
    ) : menu.state.kind === 'failed' && offline ? (
      <p className="results__head">{MENU_OFFLINE_TEXT}</p>
    ) : menu.state.kind === 'failed' ? (
      <div className="menu__state">
        <p>
          <b>Karte nicht geladen.</b> Ohne Karte lassen sich Treffer nicht aufnehmen.
        </p>
        <button
          type="button"
          className="btn btn--primary"
          data-refocus="search"
          onClick={retryMenu}
        >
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
          createdDuringOutage={openDuringOutage}
          timezone={timezone}
          nowMs={now()}
          onSessionExpired={onSessionExpired}
          onNewOrder={onNewOrder}
          onShowOverview={onShowOverview}
        />
      </div>
    );
  }

  // Hinweis nach der Rückkehr für eine Eingabe, die während der Störung offen war; er hängt am Knopf.
  const outageText =
    !openDuringOutage || offline
      ? null
      : submission.kind === 'locked'
        ? BACK_ONLINE_LOCKED_TEXT
        : submission.kind === 'editing' && hasContent(draft)
          ? OPEN_DURING_OUTAGE_TEXT
          : null;
  const rejection = submission.kind === 'editing' ? submission.rejection : null;
  const alert =
    submission.kind === 'locked' ? (
      <div className="note note--error">
        <NoteIcon />
        <div>
          <b tabIndex={-1}>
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
            <button
              ref={retryRef}
              type="button"
              className="btn btn--primary"
              aria-disabled={connectionReason !== null || undefined}
              aria-describedby={describedBy(
                connectionReason === null ? null : createWhyId,
                outageText === null ? null : outageId,
              )}
              onClick={retry}
            >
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
          <b tabIndex={-1}>Nicht angelegt: {rejectionReason(rejection, when === 'preorder')}</b>
        </div>
      </div>
    );

  const phoneField =
    draft.orderType === 'takeaway' ? null : (
      <PhoneField
        value={draft.customer.phone}
        locked={locked}
        error={fieldErrorsOf(rejection).phone}
        emptyHint={emptyHintOf('phone')}
        inputRef={phoneRef}
        onChange={(value) => changeCustomer('phone', value)}
      />
    );

  const unavailable = blockReason !== null || sending;
  const lockKnownAtMount = lockKeyAtMount !== null && outcomeKey === lockKeyAtMount;
  const actions = (
    <>
      <div role="alert" className="ticket__alert">
        {lockKnownAtMount ? null : alert}
      </div>
      {lockKnownAtMount ? <div className="ticket__alert">{alert}</div> : null}
      <div role="status" className="ticket__notice">
        {rejectionNote}
      </div>
      {step === 'items' ? (
        <>
          {choiceBlock === null ? null : (
            <p className="blocked" id={nextWhyId}>
              {choiceBlock}
            </p>
          )}
          <button
            type="button"
            className="btn btn--primary btn--big ticket__next"
            aria-disabled={choiceBlock === null ? undefined : true}
            aria-describedby={choiceBlock === null ? undefined : nextWhyId}
            onClick={() => {
              if (choiceBlock !== null) {
                say(choiceBlock);
                return;
              }
              goToStep('customer', 'step');
            }}
          >
            <span>
              Weiter<span className="next__more">: {stepLabel('customer', draft.orderType)}</span>
            </span>
          </button>
        </>
      ) : submission.kind === 'locked' ? (
        // Grund, warum „Erneut versuchen“ gerade nicht geht — außerhalb der Alarm-Region.
        connectionReason === null || draft.carriedFrom !== null ? null : (
          <p className="blocked" id={createWhyId}>
            {connectionReason}
          </p>
        )
      ) : (
        <>
          {blockReason !== null ? (
            <p className="blocked" id={createWhyId}>
              {blockReason}
            </p>
          ) : minimumHint !== null ? (
            <p className="warn-note" id={createWhyId}>
              {minimumHint}
            </p>
          ) : null}
          <button
            ref={createRef}
            type="button"
            className="btn btn--primary btn--big ticket__create"
            aria-disabled={unavailable || undefined}
            aria-busy={sending || undefined}
            aria-describedby={describedBy(
              createHint === null ? null : createWhyId,
              outageText === null ? null : outageId,
            )}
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

  const pageNotes =
    !offline && outageText === null && nextOpening === null ? null : (
      <div className="notes" inert={sheetOpen}>
        {nextOpening === null ? null : (
          <div className="note note--error">
            <ClockIcon />
            <div>
              <b>{CLOSED_TITLE}</b>
              <span>{closedDetailText(nextOpening.reopensAt, timezone, now())}</span>
            </div>
          </div>
        )}
        {offline ? (
          <div className="note note--error">
            <OfflineIcon />
            <div>
              <b>{connection === 'degraded' ? DEGRADED_TITLE : OFFLINE_TITLE}</b>
              <span>{OFFLINE_DETAIL}</span>
            </div>
          </div>
        ) : null}
        {outageText === null ? null : (
          <div className="note note--warning">
            <NoteIcon />
            <div>
              <span id={outageId}>{outageText}</span>
            </div>
          </div>
        )}
      </div>
    );

  return (
    <div ref={rootRef} className="new-order__page">
      {pageNotes}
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
                      // Der Schritt bleibt (Prototyp); bei Lieferung zeigt Schritt 2 auch die
                      // Adresse.
                      if (!onDraftChange(draft, setOrderType(draft, type))) return;
                      placeCheckRef.current = false;
                      // Weg von Lieferung: die Meldung am Ort gilt nicht mehr.
                      if (delivery) setAddressTried(false);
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
              {locked ? LIMIT_TEXT.locked : (choiceBlock ?? '')}
            </span>
          </div>
          {narrow && phoneField !== null ? <div className="entry__phone">{phoneField}</div> : null}
          <div
            id={panelId}
            role="tabpanel"
            aria-labelledby={tabIds[step]}
            className={step === 'customer' ? 'panel panel--customer' : 'panel'}
          >
            {step === 'items' ? (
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
                  {query.trim() !== '' && offline ? (
                    <p className="results__head">{SEARCH_OFFLINE_TEXT}</p>
                  ) : query.trim() === '' ? (
                    <MenuPanel
                      state={menu.state}
                      offline={offline}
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
                {...(draft.orderType === 'delivery'
                  ? {
                      orderType: 'delivery',
                      address: (
                        <DeliveryAddressSection
                          api={api}
                          onSessionExpired={onSessionExpired}
                          onStreetPick={pickStreet}
                          address={draft.address}
                          places={places.state}
                          preview={preview.state}
                          locked={locked}
                          errors={addressErrorsOf(rejection, addressTried && placeMissing)}
                          emptyHints={{
                            street: emptyHintOf('street'),
                            houseNumber: emptyHintOf('houseNumber'),
                          }}
                          streetRef={streetRef}
                          houseNumberRef={houseNumberRef}
                          floorRef={floorRef}
                          placeRef={placeRef}
                          placeReadOnlyRef={placeReadOnlyRef}
                          onFieldChange={changeAddress}
                          onPlaceChange={choosePlace}
                          onRetryPlaces={retryPlaces}
                          onMoreItems={moreItems}
                          offline={offline}
                          closed={
                            when === 'preorder'
                              ? preview.state.kind === 'ready' && !preview.state.preview.quote.open
                              : nextOpening !== null
                          }
                        />
                      ),
                    }
                  : { orderType: draft.orderType })}
                customer={draft.customer}
                time={
                  <TimeSection
                    orderType={draft.orderType}
                    time={draft.time}
                    when={when}
                    choice={timeChoice}
                    zoneName={zoneName}
                    closedText={
                      nextOpening === null
                        ? null
                        : closedDetailText(nextOpening.reopensAt, timezone, now())
                    }
                    preorderText={preorderText}
                    today={today}
                    locked={locked}
                    dateRef={preorderDateRef}
                    clockRef={preorderClockRef}
                    onWhen={changeWhen}
                    onMinutes={changeMinutes}
                    onPreorderField={changePreorder}
                  />
                }
                nameOptional={!nameExpected}
                locked={locked}
                errors={fieldErrorsOf(rejection)}
                nameEmptyHint={emptyHintOf('name')}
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
          reasonNamedBeside={step === 'customer'}
          timeHint={timeHint}
          manualTotal={{
            onEdit: manualTotal.facts === null ? undefined : manualTotal.open,
            setWithoutSum: manualTotal.setWithoutSum,
            onRevert: manualTotal.canRevert ? manualTotal.revert : undefined,
          }}
          emptyText={
            step === 'customer' ? 'Noch leer. Unter „1 Artikel“ aufnehmen.' : EMPTY_ITEMS_TEXT
          }
          actions={actions}
        />
      </div>
      {/* Eigener `key` je Blatt: Rückfrage und Verwerfen stehen an derselben Stelle; ein neues Blatt
          wird neu eingehängt, der Fokus geht auf seine Überschrift. */}
      {typeof sheet === 'object' && sheet !== null && 'kind' in sheet ? (
        <CreateSheetView
          key="create"
          sheet={sheet}
          onConfirm={() => {
            setSheet(null);
            pendingFocusRef.current = 'create';
            send('Bestellung wird angelegt …', sheet.belowMinimum);
          }}
          onBack={() => {
            setSheet(null);
            const first = sheet.missing[0];
            if (first === undefined) moreItems();
            else backToFill(first);
          }}
          onDismiss={() => {
            setSheet(null);
            dismissCreateSheet(sheet);
          }}
        />
      ) : sheetGroup !== null && sheetLine !== undefined && sheetEntry !== undefined ? (
        <PositionSheet
          // Je Gericht ein Blatt: Beim Stückwechsel bleibt es eingehängt, Fokus und Tipp-Schutz bleiben. Die
          // Berührung gilt nicht für das nächste Gericht, dazwischen ist das Blatt zu.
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
      ) : sheetTotal !== null ? (
        <ManualTotalSheet
          key="total"
          initialCents={sheetTotal.payableCents}
          withDeliveryFee={sheetTotal.deliveryFeeCents !== null}
          facts={manualTotal.current}
          sumState={manualTotal.sumState}
          isSet={draft.manualTotalCents !== null}
          onApply={manualTotal.apply}
          onRevert={manualTotal.revert}
          onDismiss={manualTotal.dismiss}
        />
      ) : sheet === 'discard' ? (
        <ConfirmSheet
          key="discard"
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
        {menuSaid.text}
      </span>
      <span role="status" className="visually-hidden">
        {delivery || nextSumSaid === sumSaidAtMount ? null : nextSumSaid.text}
      </span>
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

// Zuletzt gesagter Satz zum Stand einer Lieferung. `adoptVersion`: beim Einhängen noch ohne Antwort
// — die erste Antwort zu dieser Fassung wird still übernommen.
interface StatusSaid {
  readonly text: string | null;
  readonly adoptVersion: string | null;
}

const NOTHING_SAID_STATUS: StatusSaid = { text: null, adoptVersion: null };

function nextStatus(
  last: StatusSaid,
  text: string | null,
  forgotten: boolean,
  versionKey: string,
  // Still übernommen wird nur eine Summe (`ready`); ein Fehler als erste Antwort wird angesagt.
  answered: boolean,
): { readonly next: StatusSaid; readonly announce: boolean } {
  if (forgotten) {
    return {
      next: last.text === null && last.adoptVersion === null ? last : NOTHING_SAID_STATUS,
      announce: false,
    };
  }
  // Ändert sich die Fassung vor der ersten Antwort (Zettel geändert), wird sie angesagt.
  const sameVersion = last.adoptVersion !== null && last.adoptVersion === versionKey;
  if (text === null || text === last.text) {
    const next = sameVersion || last.adoptVersion === null ? last : { ...last, adoptVersion: null };
    return { next, announce: false };
  }
  return { next: { text, adoptVersion: null }, announce: !(sameVersion && answered) };
}

// Die eine Rückfrage vor dem Anlegen; liest nur den beim Öffnen festgehaltenen Inhalt.
function CreateSheetView({
  sheet,
  onConfirm,
  onBack,
  onDismiss,
}: {
  readonly sheet: CreateSheet;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
  readonly onDismiss: () => void;
}) {
  const { belowMinimum, shortfall, missing } = sheet;
  return (
    <ConfirmSheet
      title={createSheetTitle(belowMinimum, missing.length)}
      confirmLabel="Trotzdem anlegen"
      backLabel={missing.length > 0 ? 'Zurück zum Ausfüllen' : 'Artikel ergänzen'}
      onConfirm={onConfirm}
      onBack={onBack}
      // Mit dem Mindestwert hat der Nebenknopf eine eigene Wirkung; Escape und Schleier schließen
      // dann nur. Fehlen nur Angaben, wirken sie wie „Zurück zum Ausfüllen“ (wie bisher).
      {...(belowMinimum ? { onDismiss } : {})}
    >
      {/* `role="list"`: Safari mit VoiceOver lässt eine Liste mit `list-style: none` sonst als Liste
          fallen; das Tablet der Annahme kann ein iPad sein. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- siehe Kommentar oben (Safari/VoiceOver) */}
      <ul className="empty-list" role="list">
        {belowMinimum ? (
          <li>
            <NoteIcon />
            <span>
              {shortfall === null
                ? 'Unter dem Mindestbestellwert.'
                : `Unter dem Mindestbestellwert: ${shortfallText(shortfall.shortfallCents, shortfall.minimumCents)}.`}
            </span>
          </li>
        ) : null}
        {missing.map(({ field, text }) => (
          <li key={field}>
            <NoteIcon />
            <span>{text}</span>
          </li>
        ))}
      </ul>
      {belowMinimum ? <p className="sheet__hint">{MINIMUM_SHEET_TEXT}</p> : null}
      {missing.some(({ field }) => isAddressGap(field)) ? (
        <p className="sheet__hint">{ADDRESS_GAP_SHEET_TEXT}</p>
      ) : null}
    </ConfirmSheet>
  );
}
