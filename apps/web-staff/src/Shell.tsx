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
import { flushSync } from 'react-dom';
import type { OrderType, SessionResponse } from '@fluvo/schemas';
import { useShellAiIntake } from './ai-intake/use-shell-ai-intake';
import type { AiIntakeApi } from './api/ai-intake';
import type { CallbackTicketsApi } from './api/callback-tickets';
import type { NewOrderApi } from './api/new-order';
import type { OrderChangedBonApi } from './api/order-changed-bon';
import type { OrderReprintApi } from './api/order-reprint';
import type { PrintingApi } from './api/printing';
import type {
  DayOrdersApi,
  DaySearchApi,
  OrderHistoryApi,
  OrdersApi,
  TodaySheetApi,
  OrderAmendApi,
} from './api/orders';
import { useShellCallbacks, useTakeOver } from './callbacks/use-shell-callbacks';
import {
  ConnectionNotes,
  SNAPSHOT_NOT_SAVED,
  SnapshotNotSavedNote,
} from './connectivity/ConnectionNotes';
import { isOffline, type ConnectionStatus } from './connectivity/connectivity';
import { BACK_SAID } from './connectivity/outage-notice';
import {
  MOUNT_OUTAGE_SAY_DELAY_MS,
  useOutageAnnouncement,
} from './connectivity/use-outage-announcement';
import { BrandButton, NoteIcon, OfflineIcon, PlusIcon } from './icons';
import { ShellPrintAlert, useShellPrinting } from './printing/use-shell-printing';
import { LiveNotes } from './live/LiveNotes';
import type { LiveSetup } from './live/live-setup';
import { openCallbacksOf } from './live/live-signals';
import { LiveSheetContext, useSheetLive } from './live/SheetLiveNote';
import { useShellLive } from './live/use-shell-live';
import { NavBar, type NavPerson } from './NavBar';
import { ORDER_TYPE_LABEL, formatBusinessDay, formatClock } from './orders/format';
import { urlWithOrderAt } from './orders/order-url';
import { OrdersView, type OrdersViewAmend } from './orders/OrdersView';
import { TOAST_MS } from './orders/Toast';
import { NewOrderScreen } from './late/NewOrderScreen';
import { useOrderPages } from './late/use-order-pages';
import { DRAFTS_LIMIT_TEXT, DraftsBar, draftButtonIn } from './new-order/DraftsBar';
import { draftLabel, draftName } from './new-order/draft-label';
import {
  MAX_DRAFTS,
  canOpenDraft,
  hasContent,
  isUnclearLock,
  type DraftsState,
  type OrderDraft,
} from './new-order/order-draft';
import { ORDER_TYPE_LATER_SAID } from './new-order/delivery-format';
import { useKeyboardOpen } from './new-order/keyboard-open';
import { CREATED_DURING_OUTAGE_TEXT } from './new-order/OrderConfirmation';
import { hasVisibleOutageHint, NO_OUTAGE_MARKS, type OutageMarks } from './new-order/outage-marks';
import type { DraftsStore } from './new-order/use-drafts-store';
import { isNewOrderSheetEntry } from './new-order/use-sheet-history';
import { isOperatorSession } from './operator/session';
import {
  LockedHere,
  useInOperatorAccess,
  useWriteLock,
  WRITE_LOCK_REASON,
  writeLockedProps,
} from './operator/write-lock';
import { useReloadAnnouncement } from './pwa/AppVersionNote';
import { SaidRegion } from './SaidRegion';
import { TodayView } from './today/TodayView';
import { useTapPause } from './use-tap-pause';
import { pathForView, viewFromPath, type ShellView } from './view-url';

// Angemeldete Hülle der Annahme (Prototyp annahme-uebersicht, `header.top`): Kopf mit Wortmarke,
// Restaurant · Geschäftstag · Uhrzeit und rechts „Neue Bestellung“ (auf `/neu` ersetzt ihn die Kopfleiste
// mit den offenen Eingaben, Prototyp annahme-bestellung); im Hauptbereich die Übersicht (`/`),
// die Seite „Heute“ (`/heute`) oder die Seite „Neue Bestellung“ (`/neu`); unten die Navigationsleiste
// mit der angemeldeten Person (sie öffnet den Personenwechsel). Die offenen Eingaben gehören der App
// (`drafts`), nicht der Hülle. Alle Werte aus der Sitzung des Servers. Die Uhrzeit ist der Stand beim Laden der
// Sitzung, nicht die Uhr des Geräts. Meldet eine Ansicht eine abgelaufene Sitzung, gibt die Hülle das
// nach oben; die App zeigt dann die Anmeldung mit Hinweis.
//
// Ansicht und Adresse ohne Router (ADR 0034): die Ansicht folgt dem Pfad, ein Wechsel schreibt ihn per
// `pushState` (kein Neuladen), die Zurück-/Vor-Taste (`popstate`) führt zurück. Nur die aktive Ansicht
// ist eingehängt, damit „Heute“ die Listen der Übersicht nicht abruft und umgekehrt. Nach jedem Wechsel
// der Ansicht steht der Fokus auf ihrer Hauptüberschrift, damit Vorleser ihn ansagen — außer nach einer
// neuen Eingabe über einen Kopfknopf (online): dann im Suchfeld; nach einem Wechsel der Eingabe auf `/neu`
// steht er auf dem gedrückten Umschalter.
//
// Meldungen: sichtbar nur, was ein Mensch wissen muss, ohne hinzusehen — Ausgänge in einer Eingabe, die
// gerade nicht zu sehen ist, verworfene Eingaben (Tageswechsel, Verwerfen), ungeklärte Eingaben neben einer
// neuen und ein volles Tablet. Jede verschwindet, sobald sie nicht mehr stimmt. Was nur den Handgriff
// bestätigt („+ Neue Bestellung“, Tipp auf die Grenze), hört nur der Vorleser. Mehrere Meldungen aus
// demselben Zeichnen werden eine.

const FULL_TEXT = `${MAX_DRAFTS} Eingaben offen — erst eine abschließen oder auf Papier aufnehmen.`;
const FULL_TEXT_IN_ACCESS = `${MAX_DRAFTS} Eingaben offen — erst eine abschließen.`;

// Wechsel der Verbindung, einmal angesagt in der immer eingehängten Region der Hülle — in jeder Ansicht,
// nie zusätzlich auf einer Seite. Nach der Rückkehr in der Übersicht der Satz zum Nachtragen, mit einem
// sichtbaren Hinweis an einer Eingabe aus der Störung um die offene Eingabe ergänzt (ein Satz); auf den
// anderen Seiten mit einem solchen Hinweis die Kurzform zum Papier. Erscheint die Hülle schon im Ausfall
// (Start ohne Netz, Rückkehr vom Personenwechsel), sagt sie die Kurzansage einmal leicht verzögert: eine
// Meldung, die schon beim Laden dasteht, liest ein Vorleser sonst nicht vor.
const BACK_OVERVIEW_SAID = 'Verbindung wieder da — Abgeholtes und Geliefertes nachtragen.';
const BACK_MARKED_SAID = 'Verbindung wieder da — erst prüfen, ob schon auf Papier.';
const BACK_OVERVIEW_MARKED_SAID =
  'Verbindung wieder da — Abgeholtes und Geliefertes nachtragen, offene Eingabe prüfen.';
const RECOVERED_SAID = 'Nachtragen beendet.';

// Ansicht zur Adresse; im Betreiber-Zugriff ohne die Befugnis für Bestellungen führt `/neu` zur Übersicht, auch in der
// Adresse.
function viewAtPath(locked: boolean): ShellView {
  const wanted = viewFromPath(window.location.pathname);
  if (wanted !== 'new' || !locked) return wanted;
  window.history.replaceState(null, '', pathForView('orders'));
  return 'orders';
}

// Der zweite Tipp eines Doppeltipps bedient nicht schon die neue Ansicht, etwa das Blatt nach „In der Übersicht
// bearbeiten“.
function useShellView(locked: boolean) {
  const [view, setView] = useState<ShellView>(() => viewAtPath(locked));
  useTapPause(view);
  return [view, setView] as const;
}

// Im Betreiber-Zugriff gibt es keine Bereichswahl: Das Logo führt in den Inhaber-Bereich.
function brandTargetOf(session: SessionResponse): { readonly target?: string } {
  return isOperatorSession(session) ? { target: 'Zum Inhaber-Bereich' } : {};
}

function navPersonOf(session: SessionResponse): NavPerson | 'operator' {
  if (isOperatorSession(session)) return 'operator';
  return {
    name: session.user.display_name,
    sinceLabel: formatClock(session.signed_in_at, session.timezone),
  };
}

// Im Betreiber-Zugriff ohne die Befugnis für Bestellungen bleiben die Knöpfe sichtbar und fokussierbar; ihr Grund steht direkt darüber, ein
// Tipp sagt ihn Vorlesern in der Status-Region der Hülle.
function NewOrderButtons({
  onStart,
  onLocked,
}: {
  readonly onStart: (orderType: OrderType) => void;
  readonly onLocked: (reason: string) => void;
}) {
  const whyId = useId();
  const writeLock = useWriteLock('orders');
  return (
    <LockedHere why={writeLock} id={whyId}>
      <div className="seg seg--new" role="group" aria-label="Neue Bestellung">
        {NEW_ORDER_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="btn"
            {...writeLockedProps(writeLock, whyId)}
            onClick={() => (writeLock === null ? onStart(type) : onLocked(writeLock))}
          >
            <PlusIcon />
            <span>{ORDER_TYPE_LABEL[type]}</span>
          </button>
        ))}
      </div>
    </LockedHere>
  );
}

// Der Grund der Sperre im Betreiber-Zugriff steht sichtbar am gesperrten Knopf; die Meldung beim Tipp hören nur Vorleser,
// und sie steht nur kurz in der Status-Region. Eine neuere Meldung räumt den Zeitgeber ab.
function useBriefLockNote(message: ShellMessage | null, silence: () => void): void {
  const briefKey = message?.text === WRITE_LOCK_REASON ? message.key : null;
  useEffect(() => {
    if (briefKey === null) return undefined;
    const timer = setTimeout(silence, TOAST_MS);
    return () => clearTimeout(timer);
  }, [briefKey, silence]);
}

// Meldung der Hülle in ihrer Status-Region. Die Sperre des Betreiber-Zugriffs steht sichtbar am Knopf und hier nur für
// Vorleser: So schiebt sie nichts zwischen Kopf und Inhalt.
function ShellSaid({ message }: { readonly message: ShellMessage | null }) {
  return (
    <div role="status" className="shell__said">
      {message === null ? null : (
        <p
          key={message.key}
          className={message.text === WRITE_LOCK_REASON ? 'visually-hidden' : 'note note--info'}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

// Im Betreiber-Zugriff keine Live-Meldung (ADR 0076): Leitung und Abfrage im Takt hielten den Leerlauf am Server wach
// und könnten über das Ende des Zugriffs hinaus melden; auch mit Befugnissen lädt der Betreiber selbst neu.
function useLiveOutsideAccess(live: LiveSetup | undefined): LiveSetup | undefined {
  return useInOperatorAccess() ? undefined : live;
}

// Die Suche nach dem Ende der Rufnummer ist ein POST: im Betreiber-Zugriff nur mit der Befugnis für Bestellungen.
function useSearchIfAllowed(api: DaySearchApi | undefined): DaySearchApi | undefined {
  return useWriteLock('orders') === null ? api : undefined;
}

// Was im Betreiber-Zugriff für die ganze Hülle anders ist: Aufnehmen geht nur mit der Befugnis für Bestellungen, und
// kein Text nennt das Papier — weder bei vollem Tablet noch nach einer Störung.
function useShellAccess(outageMarks: OutageMarks) {
  const inAccess = useInOperatorAccess();
  return {
    inAccess,
    orderingLocked: useWriteLock('orders') !== null,
    fullText: inAccess ? FULL_TEXT_IN_ACCESS : FULL_TEXT,
    paperMarks: inAccess ? NO_OUTAGE_MARKS : outageMarks,
  };
}

// Im Betreiber-Zugriff wird nichts nachgetragen.
function backSaid(marked: boolean, view: ShellView, inAccess: boolean): string {
  if (inAccess) return BACK_SAID;
  if (view === 'orders') return marked ? BACK_OVERVIEW_MARKED_SAID : BACK_OVERVIEW_SAID;
  return marked ? BACK_MARKED_SAID : BACK_SAID;
}

// Bestellart einer Eingabe aus „+ Neue Bestellung“ (Prototyp `newdraft`).
const NEW_DRAFT_TYPE: OrderType = 'delivery';

function newDraftText(orderType: OrderType, pageThere = true): string {
  const next = pageThere ? ORDER_TYPE_LATER_SAID : 'Die Seite lädt.';
  return `Neue Bestellung, ${ORDER_TYPE_LABEL[orderType]}. ${next}`;
}

function dayDiscardText(n: number): string {
  return `${n} ${n === 1 ? 'Eingabe' : 'Eingaben'} vom Vortag verworfen.`;
}

function count(n: number, what: string): string {
  return `${n} ${n === 1 ? 'Bestellung' : 'Bestellungen'} ${what} — öffnen`;
}

function isUnclear(draft: OrderDraft): boolean {
  return draft.submission.kind === 'locked' && isUnclearLock(draft.submission.reason);
}

// Knopf auf eine offene Anlage: Beschriftung und die Eingabe, zu der er führt (die erste betroffene);
// `null`, wenn keine offen ist. Reihenfolge nach Dringlichkeit: läuft gerade, ungeklärt, sicher nicht
// angelegt, angelegt und noch nicht gesehen.
interface Pending {
  readonly text: string;
  readonly draftId: string;
}

function pendingOf(drafts: readonly OrderDraft[]): Pending | null {
  const sending = drafts.find((draft) => draft.submission.kind === 'sending');
  if (sending !== undefined) {
    return { text: 'Bestellung wird angelegt — öffnen', draftId: sending.id };
  }
  const unclear = drafts.filter(isUnclear);
  if (unclear[0] !== undefined) {
    return { text: count(unclear.length, 'ungeklärt'), draftId: unclear[0].id };
  }
  const notCreated = drafts.filter(
    (draft) =>
      (draft.submission.kind === 'locked' && !isUnclear(draft)) ||
      (draft.submission.kind === 'editing' && draft.submission.rejection !== null),
  );
  if (notCreated[0] !== undefined) {
    return { text: count(notCreated.length, 'nicht angelegt'), draftId: notCreated[0].id };
  }
  for (const draft of drafts) {
    if (draft.submission.kind === 'created') {
      return {
        text: `Bestellung ${draft.submission.order.orderNumber} angelegt — öffnen`,
        draftId: draft.id,
      };
    }
  }
  return null;
}

function unclearNote(draft: OrderDraft): string {
  return `Bestellung ${draftName(draft)} ungeklärt — erst in der Übersicht prüfen, ob sie schon da ist.`;
}

// Text neben einer neuen Eingabe, dazu der Hinweis auf eine noch ungeklärte.
function besideUnclear(text: string | null, state: DraftsState): string {
  const unclear = state.drafts.find(isUnclear);
  return [text, unclear === undefined ? null : unclearNote(unclear)]
    .filter((part) => part !== null)
    .join(' ');
}

// Satz zum Ausgang einer Anlage in einer nicht angezeigten Eingabe; `null`, wenn es nichts zu sagen gibt.
// Nur Bestellart, Stand und die letzten Ziffern der Rufnummer (wie im Kopf), nie mehr.
// Während einer Störung abgeschickt und angelegt: dazu der Satz der Bestätigung zum Papierzettel.
function outcomeText(draft: OrderDraft, sentDuringOutage: boolean): string | null {
  const { submission } = draft;
  switch (submission.kind) {
    case 'created': {
      const created = `Bestellung ${submission.order.orderNumber} angelegt (${draftName(draft)}).`;
      return sentDuringOutage ? `${created} ${CREATED_DURING_OUTAGE_TEXT}` : created;
    }
    case 'locked':
      return isUnclear(draft)
        ? unclearNote(draft)
        : `Bestellung ${draftName(draft)} nicht angelegt.`;
    case 'editing':
      return submission.rejection === null
        ? null
        : `Bestellung ${draftName(draft)} nicht angelegt.`;
    case 'sending':
      return null;
  }
}

// Nur offene, änderbare Eingaben mit Inhalt (Prototyp annahme-uebersicht, `openDrafts`): zu gesperrten,
// sendenden und angelegten führt der Hinweis „… öffnen“, nie zwei Knöpfe zu derselben Eingabe.
function isResumable(draft: OrderDraft): boolean {
  return draft.submission.kind === 'editing' && hasContent(draft);
}

function resumeLabel(n: number): string {
  return n === 1 ? 'Offene Eingabe' : `${n} offene Eingaben`;
}

// Kein Platz für eine weitere Eingabe: eine leere würde weiterverwendet, eine angelegte für die neue
// geschlossen — dann ist das Tablet nicht voll, und der Grenztext stimmt nicht.
function isFull(state: DraftsState): boolean {
  return (
    !canOpenDraft(state) &&
    !state.drafts.some(
      (draft) =>
        draft.submission.kind === 'created' ||
        (draft.submission.kind === 'editing' && !hasContent(draft)),
    )
  );
}

// Eine sichtbare Meldung der Hülle und wie lange sie stimmt:
//  - `info`: bis zum nächsten Wechsel der Ansicht (Verwerfen, Tageswechsel);
//  - `full`: solange das Tablet voll ist;
//  - `taken`: solange die übernommene Eingabe offen ist und die ungeklärten noch ungeklärt sind;
//  - `watch`: solange jede genannte Eingabe noch im genannten Stand ist (Ausgänge im Hintergrund,
//    ungeklärte Eingabe neben einer neuen).
interface Watched {
  readonly id: string;
  readonly kind: OrderDraft['submission']['kind'];
}

type MessageScope =
  | { readonly kind: 'info' }
  | { readonly kind: 'full' }
  | { readonly kind: 'taken'; readonly draftId: string; readonly unclear: readonly Watched[] }
  | { readonly kind: 'watch'; readonly drafts: readonly Watched[] };

interface ShellMessage {
  readonly text: string;
  readonly scope: MessageScope;
  readonly key: number;
}

function watching(draft: OrderDraft): Watched {
  return { id: draft.id, kind: draft.submission.kind };
}

function stillWatched(drafts: readonly Watched[], state: DraftsState): boolean {
  return drafts.every((watched) =>
    state.drafts.some((draft) => draft.id === watched.id && draft.submission.kind === watched.kind),
  );
}

function endsWithView({ kind }: MessageScope): boolean {
  return kind === 'info' || kind === 'taken';
}

function besideScope(state: DraftsState): MessageScope {
  const unclear = state.drafts.find(isUnclear);
  return unclear === undefined ? { kind: 'info' } : { kind: 'watch', drafts: [watching(unclear)] };
}

function takenScope(state: DraftsState, draftId: string): MessageScope {
  return { kind: 'taken', draftId, unclear: state.drafts.filter(isUnclear).map(watching) };
}

function stillTrue(scope: MessageScope, state: DraftsState): boolean {
  switch (scope.kind) {
    case 'info':
      return true;
    case 'full':
      return isFull(state);
    case 'taken':
      return state.activeId === scope.draftId && stillWatched(scope.unclear, state);
    case 'watch':
      return stillWatched(scope.drafts, state);
  }
}

// Reihenfolge wie im Prototyp.
const NEW_ORDER_TYPES = ['delivery', 'pickup', 'takeaway'] as const;

export interface ShellProps {
  // Sitzung einer Person oder des Betreibers im Betrieb (ADR 0075); was der ändern darf, sagt seine Sitzung (`useWriteLock`).
  readonly session: SessionResponse;
  // Hinweisbalken über allem, etwa im Betreiber-Zugriff; inert, solange ein Blatt offen ist.
  readonly banner?: ReactNode;
  readonly ordersApi: OrdersApi;
  readonly dayOrdersApi: DayOrdersApi;
  // Suche nach dem Ende der Rufnummer auf „Heute“; ohne sie sucht die Seite nur in der Liste.
  readonly daySearchApi?: DaySearchApi;
  // Verlauf für das Detailblatt auf „Heute“; ohne ihn ist dort keine Zeile antippbar.
  readonly orderHistoryApi?: OrderHistoryApi;
  // Karte und Vorschau der Seite „Neue Bestellung“.
  readonly newOrderApi: NewOrderApi;
  // Bestellung und Notiz ändern; ohne sie bietet das Detailblatt beides nicht an.
  readonly orderAmendApi?: OrderAmendApi;
  // Nachdruck eines Bon-Exemplars im Blatt auf „Heute“; ohne sie zeigt das Blatt keinen Abschnitt „Ausdrucken“.
  readonly orderReprintApi?: OrderReprintApi;
  // Geänderter Bon nach dem Ändern; ohne sie bietet die Ansicht nach dem Speichern ihn nicht an.
  readonly orderChangedBonApi?: OrderChangedBonApi | undefined;
  // Druckzustand für Übersicht, „Heute“ und die Bestätigung nach dem Anlegen; ohne sie steht nichts zum Druck da.
  readonly printingApi?: PrintingApi | undefined;
  // Rückruf-Zettel der Telefon-KI in der Übersicht; ohne sie gibt es den Abschnitt „Zurückrufen“ nicht.
  readonly callbackTicketsApi?: CallbackTicketsApi | undefined;
  // Schalter der KI-Annahme (FA-13); ohne ihn steht kein Status der KI im Kopf.
  readonly aiIntakeApi?: AiIntakeApi | undefined;
  // Live-Meldung (ADR 0076): neue Bestellungen klingeln, die Übersicht lädt nach; ohne sie ruht das alles.
  readonly live?: LiveSetup | undefined;
  // Offene Eingaben des Tablets; die App hält sie, damit sie Personenwechsel und neue Anmeldung
  // überstehen.
  readonly drafts: DraftsStore;
  // Verbindungszustand der App; offline steht „Offline“ im Kopf, bei gestörtem Server „Störung“. Ohne
  // Angabe online.
  readonly connection?: ConnectionStatus;
  // Eingaben, die während einer Störung offen waren.
  readonly outageMarks?: OutageMarks;
  // Nach einer Störung wieder online, noch nicht „Übergaben nachgetragen“; die App hält es, damit es
  // Personenwechsel und neue Anmeldung übersteht.
  readonly reconnected?: boolean;
  readonly onRecovered?: () => void;
  // Verzögerung der Kurzansage, wenn die Hülle schon im Ausfall erscheint; hereingereicht, damit Tests
  // ohne echte Wartezeit auskommen. Ohne Angabe `MOUNT_OUTAGE_SAY_DELAY_MS`.
  readonly outageSayDelayMs?: number;
  readonly onSwitchPerson: () => void;
  readonly onSessionExpired: () => void;
  // Tipp aufs Logo: zur Bereichswahl (ADR 0050). Die App behält dabei Sitzung, Adresse und Eingaben.
  readonly onShowAreaChoice?: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  // Die Übersicht hat die offene Liste geladen; die App frischt daraufhin den Stand für den Ausfall auf.
  readonly onOpenListLoaded?: () => void;
  // Der Stand für den Ausfall ließ sich zuletzt nicht sichern.
  readonly snapshotNotSaved?: boolean;
}

const NO_AREA_CHOICE = () => undefined;

// Kleiner Status im Kopf, in jeder Ansicht; den Grund nennen die Seiten selbst.
function OfflineStatus({ connection }: { readonly connection: ConnectionStatus }) {
  if (!isOffline(connection)) return null;
  return (
    <span className="top__status">
      <OfflineIcon />
      {connection === 'degraded' ? 'Störung' : 'Offline'}
    </span>
  );
}

// Das Lese-Blatt auf „Heute“ braucht vom Übersichts-API nur das Detail.
function useTodaySheetApi(
  ordersApi: OrdersApi,
  orderHistoryApi: OrderHistoryApi | undefined,
): TodaySheetApi | undefined {
  return useMemo<TodaySheetApi | undefined>(
    () =>
      orderHistoryApi === undefined
        ? undefined
        : {
            getOrderDetail: (id) => ordersApi.getOrderDetail(id),
            getOrderHistory: (id) => orderHistoryApi.getOrderHistory(id),
          },
    [ordersApi, orderHistoryApi],
  );
}

// „Ändern“ gibt es nur mit Änderungs-Zugang; der geänderte Bon nur zusätzlich mit seinem.
function amendPropsOf(
  orders: OrderAmendApi | undefined,
  ordering: NewOrderApi,
  changedBon: OrderChangedBonApi | undefined,
  banner: ReactNode,
): { readonly amend?: OrdersViewAmend } {
  if (orders === undefined) return {};
  return {
    amend: { orders, ordering, banner, ...(changedBon === undefined ? {} : { changedBon }) },
  };
}

// Platz für eine neue Eingabe: ist das Tablet voll, gibt eine im Hintergrund angelegte (noch nicht
// gesehene) Eingabe ihren Platz frei; die Meldung sagt es. `null`, wenn nichts geschlossen wurde.
function useMakeRoom(drafts: DraftsStore): () => string | null {
  const { close } = drafts;
  return useCallback((): string | null => {
    const { state } = drafts;
    if (canOpenDraft(state)) return null;
    if (
      state.drafts.some(
        (candidate) => candidate.submission.kind === 'editing' && !hasContent(candidate),
      )
    ) {
      return null;
    }
    const created = state.drafts.find((candidate) => candidate.submission.kind === 'created');
    if (created?.submission.kind !== 'created') return null;
    close(created.id);
    return `Bestellung ${created.submission.order.orderNumber} angelegt — Bestätigung geschlossen.`;
  }, [drafts, close]);
}

// Der Titel des Tabs nennt die Ansicht (WCAG 2.4.2); ohne Hülle gilt wieder der Name der App.
const VIEW_TITLE: Readonly<Record<ShellView, string>> = {
  orders: 'Bestellungen · flovu',
  new: 'Neue Bestellung · flovu',
  today: 'Heute · flovu',
};

function useShellTitle(view: ShellView): void {
  useEffect(() => {
    document.title = VIEW_TITLE[view];
  }, [view]);
  useEffect(
    () => () => {
      document.title = 'flovu';
    },
    [],
  );
}

function shellClassOf(view: ShellView, keyboardOpen: boolean): string {
  if (view !== 'new') return 'app-shell has-nav';
  return `app-shell app-shell--fixed-height ${keyboardOpen ? 'kb-open' : 'has-nav'}`;
}

export function Shell({
  session,
  banner,
  ordersApi,
  dayOrdersApi,
  daySearchApi,
  orderHistoryApi,
  newOrderApi,
  orderAmendApi,
  orderReprintApi,
  orderChangedBonApi,
  printingApi,
  callbackTicketsApi,
  aiIntakeApi,
  live: liveGiven,
  drafts,
  connection = 'online',
  outageMarks = NO_OUTAGE_MARKS,
  reconnected = false,
  onRecovered,
  outageSayDelayMs = MOUNT_OUTAGE_SAY_DELAY_MS,
  onSwitchPerson,
  onSessionExpired,
  onShowAreaChoice = NO_AREA_CHOICE,
  headingRef,
  onOpenListLoaded,
  snapshotNotSaved = false,
}: ShellProps) {
  const offlineStatus = <OfflineStatus connection={connection} />;
  const { inAccess, orderingLocked, fullText, paperMarks } = useShellAccess(outageMarks);
  const searchApi = useSearchIfAllowed(daySearchApi);
  const liveSetup = useLiveOutsideAccess(liveGiven);
  // Sichtbar ist der aktive Entwurf; daneben stehen die anderen offenen Eingaben im Kopf.
  const {
    active: draft,
    startNewOrder: startDraft,
    openNew,
    select,
    replace: replaceDraft,
    update: updateDraft,
    beginSend,
    close: closeDraft,
    replaceWithNew,
  } = drafts;
  const draftRef = useRef(draft);
  useLayoutEffect(() => {
    draftRef.current = draft;
  });
  // Eine Anlage kann nach dem Umschalten oder Wechsel der Ansicht noch mit 401 enden; das meldet die Hülle
  // weiter, solange sie steht — nach einem Personenwechsel (Hülle ausgehängt) nicht mehr.
  const shellMountedRef = useRef(true);
  useEffect(() => {
    shellMountedRef.current = true;
    return () => {
      shellMountedRef.current = false;
    };
  }, []);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useLayoutEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
  });
  const sessionExpiredWhileShown = useCallback(() => {
    if (shellMountedRef.current) onSessionExpiredRef.current();
  }, []);
  const [view, setView] = useShellView(orderingLocked);
  // Meldungen der Hülle. Jede ist ein neuer Textknoten (fortlaufender Schlüssel), damit auch eine
  // Wiederholung angesagt wird.
  const [notes, setNotes] = useState<{
    readonly seq: number;
    readonly message: ShellMessage | null;
  }>({ seq: 0, message: null });
  const message = notes.message;
  const announce = useCallback(
    (text: string, scope: MessageScope = { kind: 'info' }) =>
      setNotes((now) => ({ seq: now.seq + 1, message: { text, scope, key: now.seq + 1 } })),
    [],
  );
  const silence = useCallback(() => setNotes((now) => ({ ...now, message: null })), []);
  useBriefLockNote(message, silence);
  // Nur für Vorleser: bestätigt einen Handgriff, den man ohnehin sieht.
  const [spoken, setSpoken] = useState<{ readonly text: string; readonly key: number } | null>(
    null,
  );
  const speak = useCallback(
    (text: string) => setSpoken((last) => ({ text, key: (last?.key ?? 0) + 1 })),
    [],
  );
  useReloadAnnouncement(speak);
  // Einmal je Wechsel zu „nicht gesichert“, abgeleitet beim Zeichnen wie die übrigen Meldungen.
  const [snapshotNoteSaid, setSnapshotNoteSaid] = useState(false);
  if (snapshotNoteSaid !== snapshotNotSaved) {
    setSnapshotNoteSaid(snapshotNotSaved);
    if (snapshotNotSaved) speak(SNAPSHOT_NOT_SAVED);
  }
  // Wechsel der Verbindung: einmal ansagen; ein schon beim Einhängen geltender Ausfall verzögert.
  useOutageAnnouncement({
    connection,
    speak,
    backSaid: () =>
      backSaid(hasVisibleOutageHint(outageMarks, drafts.state.drafts), view, inAccess),
    withPaper: !inAccess,
    mountDelayMs: outageSayDelayMs,
  });
  const pending = pendingOf(drafts.state.drafts);
  // Abgeleitete Meldungen (während des Zeichnens, nur bei neuem Stand): beim Tageswechsel verworfene
  // Eingaben und der Ausgang einer Anlage in einer Eingabe, die gerade nicht zu sehen ist (andere Ansicht
  // oder andere Eingabe) — die angezeigte meldet ihre Seite selbst. Alles aus einem Zeichnen wird eine
  // Meldung.
  const dayDiscards = drafts.state.dayDiscards;
  const [seen, setSeen] = useState({ dayDiscards, drafts: drafts.state.drafts });
  if (seen.dayDiscards !== dayDiscards || seen.drafts !== drafts.state.drafts) {
    setSeen({ dayDiscards, drafts: drafts.state.drafts });
    const texts: string[] = [];
    const watched: Watched[] = [];
    if (dayDiscards > seen.dayDiscards) texts.push(dayDiscardText(dayDiscards - seen.dayDiscards));
    for (const candidate of drafts.state.drafts) {
      const before = seen.drafts.find((old) => old.id === candidate.id);
      if (before?.submission.kind !== 'sending' || candidate.submission.kind === 'sending')
        continue;
      if (view === 'new' && candidate.id === drafts.state.activeId) continue;
      const text = outcomeText(candidate, paperMarks.has(candidate.id));
      if (text === null) continue;
      texts.push(text);
      watched.push(watching(candidate));
    }
    if (texts.length > 0) {
      announce(
        texts.join(' '),
        watched.length > 0 ? { kind: 'watch', drafts: watched } : { kind: 'info' },
      );
    }
  }
  if (message !== null && !stillTrue(message.scope, drafts.state)) silence();
  // Blatt oder Rückfrage der Übersicht offen: Kopf und Leiste sind dann inert, damit Tastatur und
  // Vorleser in der obersten Ebene bleiben.
  const [covered, setCovered] = useState(false);
  // Die Referenz der App, sonst eine eigene: beide Ansichten hängen sie an ihre Hauptüberschrift.
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const activeHeadingRef = headingRef ?? ownHeadingRef;
  // Sichtbares Fokusziel der Übersicht, wenn „Übergaben nachgetragen“ verschwindet (Prototyp): die erste
  // Aktion an einer Bestellung, sonst der Fußlink, sonst die erste Spaltenüberschrift oder die des
  // Leerzustands; zuletzt die Hauptüberschrift.
  const overviewRef = useRef<HTMLElement>(null);
  const focusOverviewTarget = useCallback(() => {
    const main = overviewRef.current;
    const target =
      main?.querySelector<HTMLElement>('.now button, .row__open') ??
      main?.querySelector<HTMLElement>('.foot a') ??
      main?.querySelector<HTMLElement>('.lane h2, .overview__state h2') ??
      activeHeadingRef.current;
    target?.focus();
  }, [activeHeadingRef]);

  // Verlässt die Übersicht die Hülle, meldet sie das Schließen eines offenen Blatts nicht mehr (etwa
  // bei der Vor-Taste mit offenem Blatt); deshalb setzt der Wechsel „verdeckt“ selbst zurück.
  // Wer die Bestätigung gesehen hat und sie verlässt, hat sie erledigt: die angelegte Eingabe wird
  // geschlossen. Ist sie angelegt worden, während eine andere Ansicht offen war, bleibt sie bis dahin.
  // Kurze Meldungen der Hülle verschwinden mit dem Wechsel.
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  });
  const enter = useCallback(
    (next: ShellView) => {
      const current = draftRef.current;
      const leavingConfirmation = viewRef.current === 'new' && next !== 'new';
      if (leavingConfirmation && current.submission.kind === 'created') closeDraft(current.id);
      setNotes((now) =>
        now.message !== null && endsWithView(now.message.scope) ? { ...now, message: null } : now,
      );
      setView(next);
      if (next !== 'orders') setCovered(false);
    },
    [closeDraft, setView],
  );

  const show = useCallback(
    (next: ShellView) => {
      const path = pathForView(next);
      if (window.location.pathname !== path || window.location.search !== '') {
        // Steht oben noch der Eintrag eines Blatts (es schließt gerade mit diesem Wechsel), ersetzt die
        // neue Adresse ihn; sonst bliebe ein toter Eintrag, und ein späteres Zurück liefe ins Leere.
        if (isNewOrderSheetEntry(window.history.state)) window.history.replaceState(null, '', path);
        else window.history.pushState(null, '', path);
      }
      enter(next);
    },
    [enter],
  );

  const makeRoom = useMakeRoom(drafts);

  // Neben einer neuen Eingabe: steht noch eine ungeklärte, sagt die Hülle sichtbar, was zu tun ist.
  const noteBesideNew = useCallback(
    (freed: string | null) => {
      const text = besideUnclear(freed, drafts.state);
      if (text === '') silence();
      else announce(text, besideScope(drafts.state));
    },
    [drafts.state, announce, silence],
  );

  // Nach „+ Neue Bestellung“ (wie Prototyp `newdraft`) und nach einem Kopfknopf geht der Fokus ins
  // Suchfeld der neuen Eingabe: als Nächstes wird ein Artikel getippt. Beim bloßen Umschalten bleibt er auf
  // dem Umschalter. Der Wunsch gilt nur für das Zeichnen gleich danach; wer ihn prüft, erledigt ihn.
  const searchFocusRef = useRef(false);
  const searchFieldRef = useRef<HTMLInputElement>(null);
  const takeSearchFocus = useCallback((): boolean => {
    const wanted = searchFocusRef.current;
    searchFocusRef.current = false;
    const box = searchFieldRef.current;
    if (!wanted || view !== 'new' || covered || box === null) return false;
    box.focus();
    return true;
  }, [view, covered]);

  // Kopfknopf Lieferung/Abholung/Mitnehmen: immer eine neue Eingabe mit dieser Bestellart, solange Platz
  // ist — auch neben einer gesperrten oder sendenden; eine leere wird weiterverwendet. Ist das Tablet voll,
  // bleibt die Übersicht stehen und sagt es deutlich.
  // Der Fokus geht ins Suchfeld, damit am Tablet die Tastatur aufgeht — Abweichung vom Prototyp, der hier
  // die Seitenüberschrift fokussiert; der Vorleser hört deshalb die Bestellart aus der Status-Region statt
  // aus der Überschrift. Ohne Verbindung wird auf Papier aufgenommen: Fokus auf der Seitenüberschrift.
  // Synchron im Tipp: Chrome auf Android öffnet die Bildschirmtastatur nur, wenn `focus()` noch in der
  // Nutzeraktion läuft. Die Seite hängt mit dem Wechsel neu ein; deshalb wird sie hier gleich gezeichnet,
  // statt erst im Effekt danach zu fokussieren. Der Suchwunsch bleibt gesetzt, damit die Hauptüberschrift
  // ihm den Fokus nicht nimmt.
  const { state: pages, load: loadPages } = useOrderPages();
  const pageThere = pages.kind === 'ready';
  const startNewOrder = useCallback(
    (orderType: OrderType) => {
      // Fehlt die Seite noch, gibt es weder Suchfeld noch Bestellart; angesagt wird dann ihre Überschrift.
      const wantsSearch = pageThere && !isOffline(connection);
      const opened = flushSync((): boolean => {
        const freed = makeRoom();
        if (startDraft(orderType) === 'full') {
          announce(fullText, { kind: 'full' });
          return false;
        }
        if (wantsSearch) {
          searchFocusRef.current = true;
          speak(newDraftText(orderType));
        }
        show('new');
        noteBesideNew(freed);
        return true;
      });
      if (opened && wantsSearch) searchFieldRef.current?.focus();
    },
    [pageThere, makeRoom, startDraft, announce, fullText, connection, speak, show, noteBesideNew],
  );

  // Kopfleiste auf `/neu`. Eine gesehene Bestätigung ist mit dem Wegschalten erledigt (wie beim Wechsel
  // der Ansicht).
  const headerRef = useRef<HTMLElement>(null);
  const leaveShownConfirmation = useCallback(() => {
    const current = draftRef.current;
    if (current.submission.kind === 'created') closeDraft(current.id);
  }, [closeDraft]);
  const switchTo = useCallback(
    (id: string) => {
      if (id === draftRef.current.id) return;
      leaveShownConfirmation();
      select(id);
    },
    [leaveShownConfirmation, select],
  );
  const openNewDraft = useCallback(() => {
    leaveShownConfirmation();
    const freed = makeRoom();
    if (openNew(NEW_DRAFT_TYPE) === 'full') {
      speak(DRAFTS_LIMIT_TEXT);
      return;
    }
    searchFocusRef.current = pageThere;
    speak(newDraftText(NEW_DRAFT_TYPE, pageThere));
    loadPages();
    noteBesideNew(freed);
  }, [leaveShownConfirmation, makeRoom, openNew, speak, noteBesideNew, pageThere, loadPages]);
  const full = isFull(drafts.state);
  const filled = drafts.state.drafts.filter(isResumable);
  const lastFilledId = filled[filled.length - 1]?.id ?? null;
  const resume = () => {
    if (!isResumable(draftRef.current) && lastFilledId !== null) select(lastFilledId);
    show('new');
  };

  // Verwerfen: eine andere offene Eingabe rückt nach; war es die letzte, geht es zur Übersicht (Prototyp).
  const discard = () => {
    const rest = drafts.state.drafts.filter((candidate) => candidate.id !== draft.id);
    const next = rest[rest.length - 1];
    closeDraft(draft.id);
    if (next === undefined) {
      show('orders');
      announce('Eingabe verworfen.');
      return;
    }
    announce(`Eingabe verworfen. Jetzt: ${draftLabel(next)}.`);
  };

  // „In der Übersicht bearbeiten“ auf „Heute“: in die Übersicht mit der Bestellung in der Adresse; dort
  // öffnet die Übersicht ihr Blatt (mit Befehlen) aus der Adresse.
  const editInOverview = useCallback(
    (orderId: string) => {
      window.history.pushState(null, '', urlWithOrderAt(pathForView('orders'), orderId));
      enter('orders');
    },
    [enter],
  );

  const todaySheetApi = useTodaySheetApi(ordersApi, orderHistoryApi);
  const printing = useShellPrinting(printingApi, connection, view, sessionExpiredWhileShown);
  const takeOver = useTakeOver({
    openFilled: drafts.openFilled,
    makeRoom,
    show,
    announce: (text, draftId) =>
      announce(besideUnclear(text, drafts.state), takenScope(drafts.state, draftId)),
    fullText,
  });
  const aiIntake = useShellAiIntake({
    api: aiIntakeApi,
    session,
    connection,
    view,
    covered,
    onSessionExpired: sessionExpiredWhileShown,
  });
  const live = useShellLive(liveSetup, connection, view, sessionExpiredWhileShown);
  const callbacks = useShellCallbacks(callbackTicketsApi, {
    ordering: newOrderApi,
    connection,
    view,
    live,
    onSessionExpired: sessionExpiredWhileShown,
    onTakeOver: takeOver,
  });

  useEffect(() => {
    // Bleibt die Ansicht gleich (etwa der Verlaufseintrag eines Blatts auf „Neue Bestellung“), gibt es
    // nichts zu betreten: Meldungen und „verdeckt“ bleiben, das Blatt regelt seinen Eintrag selbst.
    const onPopState = () => {
      const next = viewAtPath(orderingLocked);
      if (next === viewRef.current) return;
      enter(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [enter, orderingLocked]);

  const { channel: sheetLive, shellLive } = useSheetLive(live, covered);

  useShellTitle(view);

  // Fokus nur nach einem Wechsel; beim ersten Anzeigen setzt ihn die App.
  // „… öffnen“ in den Hinweisen: auf `/neu`, der Fokus geht dort auf den Hinweis im Zettel (die Seite
  // setzt ihn), nicht auf die Hauptüberschrift.
  const [focusNotice, setFocusNotice] = useState(false);
  const focusNoticeRef = useRef(false);
  const pendingDraftId = pending?.draftId ?? null;
  const openPending = useCallback(() => {
    if (pendingDraftId !== null) select(pendingDraftId);
    focusNoticeRef.current = true;
    setFocusNotice(true);
    show('new');
  }, [pendingDraftId, select, show]);
  const noticeFocused = useCallback(() => {
    focusNoticeRef.current = false;
    setFocusNotice(false);
  }, []);
  // Auf `/neu` zeigt die Seite die offene Eingabe selbst; der Knopf der Hülle wäre doppelt.
  const showOpenButton = pending !== null && view !== 'new';
  // Verschwindet der Knopf, während er den Fokus hat, geht der Fokus auf die Hauptüberschrift.
  const openButtonHadFocusRef = useRef(false);
  useLayoutEffect(() => {
    if (showOpenButton || !openButtonHadFocusRef.current) return;
    openButtonHadFocusRef.current = false;
    if (focusNoticeRef.current) return;
    activeHeadingRef.current?.focus();
  }, [showOpenButton, activeHeadingRef]);

  const shownViewRef = useRef(view);
  useEffect(() => {
    if (shownViewRef.current === view) return;
    shownViewRef.current = view;
    // Über „… öffnen“ hierher: den Fokus setzt die Seite auf den Hinweis (sie läuft vor diesem Effekt).
    if (focusNotice) return;
    // Öffnet die neue Ansicht ein Blatt (Adresse mit Bestellung), hat dessen Überschrift den Fokus schon;
    // die Hauptüberschrift darf ihn ihr nicht nehmen.
    if (document.activeElement?.closest('[role="dialog"]')) return;
    // Nach einem Kopfknopf ins Suchfeld statt auf die Hauptüberschrift.
    if (takeSearchFocus()) return;
    activeHeadingRef.current?.focus();
  }, [view, activeHeadingRef, focusNotice, takeSearchFocus]);

  // Andere Eingabe auf `/neu` (umgeschaltet, neu, verworfen, nachgerückt): Fokus auf den gedrückten
  // Umschalter — die Seite der Eingabe hängt neu ein und setzt selbst keinen. Läuft nach den Effekten der
  // Seite; war gerade ein Blatt offen (Rückfrage beim Verwerfen), erst wenn die Kopfleiste nicht mehr
  // inert ist, sonst griffe der Fokus nicht.
  // Tastatur offen auf „Neue Bestellung“: nur was beim Tippen zählt (Prototyp, Klasse `kb-open`). Die
  // Leiste „Ansichten“ ist dann nicht im Baum, damit weder Tab-Reihenfolge noch Vorleser sie finden.
  const keyboardOpen = useKeyboardOpen(view === 'new');

  const shownDraftRef = useRef({ view, id: draft.id });
  const switchFocusRef = useRef<string | null>(null);
  useEffect(() => {
    const before = shownDraftRef.current;
    shownDraftRef.current = { view, id: draft.id };
    const switched = view === 'new' && before.view === 'new' && before.id !== draft.id;
    if (switched && !focusNoticeRef.current) switchFocusRef.current = draft.id;
    // Nach „+ Neue Bestellung“ ins Suchfeld statt auf den Umschalter.
    if (takeSearchFocus()) {
      switchFocusRef.current = null;
      return;
    }
    const id = switchFocusRef.current;
    // Im Modus „Tastatur offen“ ist der Kopf verborgen; der Fokus wartet, bis der Modus vorbei ist (der
    // Effekt läuft nach jedem Zeichnen, also auch nach dem Ende des Modus).
    if (id === null || covered || keyboardOpen) return;
    switchFocusRef.current = null;
    // Sichtbar macht ihn die Kopfleiste selbst; der Fokus scrollt nicht noch einmal anders.
    if (id === draft.id) draftButtonIn(headerRef.current, id)?.focus({ preventScroll: true });
  });

  // Mit dem Wechsel des Modus verschiebt sich die Seite (Kopf weg oder zurück): das fokussierte Element
  // kann dabei aus dem Bild rutschen, etwa wenn der Fokus per Tab auf einen Knopf geht und der Modus
  // endet. Nach dem Zeichnen rollt es wieder ins Bild (WCAG 2.4.11). `scrollIntoView` fehlt in manchen
  // Umgebungen (jsdom).
  const shellRef = useRef<HTMLDivElement>(null);
  const keyboardOpenBeforeRef = useRef(keyboardOpen);
  useLayoutEffect(() => {
    if (keyboardOpenBeforeRef.current === keyboardOpen) return;
    keyboardOpenBeforeRef.current = keyboardOpen;
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || focused === document.body) return;
    if (shellRef.current?.contains(focused) !== true) return;
    if (typeof focused.scrollIntoView !== 'function') return;
    focused.scrollIntoView({ block: 'nearest' });
  }, [keyboardOpen]);

  return (
    <div ref={shellRef} className={shellClassOf(view, keyboardOpen)}>
      {banner === undefined ? null : <div inert={covered}>{banner}</div>}
      {view === 'new' ? (
        <header ref={headerRef} className="top top--drafts" inert={covered}>
          <DraftsBar
            drafts={drafts.state.drafts}
            activeId={draft.id}
            full={full}
            onShowOverview={() => show('orders')}
            onShowAreaChoice={onShowAreaChoice}
            onSelect={switchTo}
            onNew={openNewDraft}
            {...brandTargetOf(session)}
          />
          {offlineStatus}
        </header>
      ) : (
        <header className="top" inert={covered}>
          <BrandButton area="Annahme" onClick={onShowAreaChoice} {...brandTargetOf(session)} />
          <p className="top__meta">
            <b>{session.restaurant.name}</b> · {formatBusinessDay(session.business_day)} ·{' '}
            {formatClock(session.server_time, session.timezone)}
          </p>
          <div className="top__right">
            {aiIntake.chip}
            {offlineStatus}
            {filled.length > 0 ? (
              <button type="button" className="btn btn--attention" onClick={resume}>
                <NoteIcon />
                {resumeLabel(filled.length)}
              </button>
            ) : null}
            <NewOrderButtons onStart={startNewOrder} onLocked={announce} />
          </div>
        </header>
      )}
      {view === 'new' ? null : aiIntake.bar}
      {/* Dauerhaft, außerhalb des Ansichtswechsels, in einer benannten Landmarke: der Knopf zu einer
          offenen Anlage (inert, solange ein Blatt offen ist) und daneben die gesprochenen Meldungen in
          einer Status-Region, die nie inert wird. */}
      <section aria-label="Hinweise zur Annahme" className="shell__notes">
        <div className="shell__open" inert={covered}>
          {showOpenButton ? (
            <button
              type="button"
              className="btn btn--attention"
              onClick={openPending}
              onFocus={() => {
                openButtonHadFocusRef.current = true;
              }}
              onBlur={() => {
                openButtonHadFocusRef.current = false;
              }}
            >
              {pending?.text}
            </button>
          ) : null}
        </div>
        <ShellSaid message={message} />
        <LiveNotes
          setup={liveSetup}
          live={shellLive}
          view={view}
          covered={covered}
          keyboardOpen={keyboardOpen}
          timezone={session.timezone}
          headingRef={activeHeadingRef}
          onShowOrders={() => show('orders')}
        />
      </section>
      <p role="status" className="visually-hidden shell__sr">
        {spoken === null ? null : <span key={spoken.key}>{spoken.text}</span>}
      </p>
      <SaidRegion said={callbacks.view.said} silent={covered || view !== 'orders'} />
      <LiveSheetContext value={liveSetup === undefined ? null : sheetLive}>
        {/* Nie inert; mit offenem Blatt sagt das Blatt die Störung an, damit sie trotz `aria-modal` zu hören ist. */}
        <ShellPrintAlert printing={printing} timezone={session.timezone}>
          {view === 'new' ? (
            <NewOrderScreen
              speak={speak}
              api={newOrderApi}
              draft={draft}
              onDraftChange={replaceDraft}
              onBeginSend={beginSend}
              onSessionExpired={sessionExpiredWhileShown}
              onDraftUpdate={updateDraft}
              // An die Stelle der eben angelegten tritt eine frische Eingabe mit ihrer Bestellart; die
              // anderen offenen Eingaben bleiben.
              onNewOrder={() => replaceWithNew(draft.id, draft.orderType)}
              // Eine angelegte Eingabe schließt der Wechsel der Ansicht (`enter`).
              onShowOverview={() => show('orders')}
              onDiscard={discard}
              onCoverChange={setCovered}
              focusNotice={focusNotice}
              onNoticeFocused={noticeFocused}
              connection={connection}
              timezone={session.timezone}
              openDuringOutage={outageMarks.has(draft.id)}
              headingRef={activeHeadingRef}
              searchFieldRef={searchFieldRef}
              printingApi={printingApi}
            />
          ) : view === 'today' ? (
            <main className="day">
              <TodayView
                api={dayOrdersApi}
                searchApi={searchApi}
                sheetApi={todaySheetApi}
                reprintApi={orderReprintApi}
                changedBonApi={orderChangedBonApi}
                printingApi={printingApi}
                printStatus={printing.view}
                onCoverChange={setCovered}
                onEditInOverview={editInOverview}
                timezone={session.timezone}
                onSessionExpired={onSessionExpired}
                headingRef={activeHeadingRef}
                connection={connection}
              />
            </main>
          ) : (
            <main ref={overviewRef} className="overview">
              <h1 ref={activeHeadingRef} tabIndex={-1} className="visually-hidden">
                Offene Bestellungen
              </h1>
              <ConnectionNotes
                connection={connection}
                reconnected={reconnected}
                inert={covered}
                onRecovered={() => {
                  onRecovered?.();
                  speak(RECOVERED_SAID);
                  // Der Knopf verschwindet: Fokus auf ein sichtbares Ziel, das bleibt.
                  focusOverviewTarget();
                }}
                onFocusLost={focusOverviewTarget}
              />
              {/* Bei Ausfall steht nur die Papier-Meldung: dann ist das Sichern ohnehin kein Thema mehr. */}
              {snapshotNotSaved && !isOffline(connection) ? (
                <SnapshotNotSavedNote inert={covered} />
              ) : null}
              <OrdersView
                api={ordersApi}
                timezone={session.timezone}
                businessDay={session.business_day}
                onSessionExpired={onSessionExpired}
                onCoverChange={setCovered}
                onShowToday={() => show('today')}
                connection={connection}
                headingRef={activeHeadingRef}
                onShowAreaChoice={onShowAreaChoice}
                printingApi={printingApi}
                printStatus={printing.view}
                callbacks={callbackTicketsApi === undefined ? undefined : callbacks}
                ordersRevision={live.state?.orders_revision}
                onCommandDone={live.refresh}
                {...(onOpenListLoaded === undefined ? {} : { onOpenListLoaded })}
                {...amendPropsOf(orderAmendApi, newOrderApi, orderChangedBonApi, banner)}
              />
            </main>
          )}
        </ShellPrintAlert>
      </LiveSheetContext>
      {keyboardOpen ? null : (
        <NavBar
          current={view === 'new' ? null : view}
          person={navPersonOf(session)}
          onSwitchPerson={onSwitchPerson}
          openCallbacks={openCallbacksOf(live.state, callbacks.view.hidden)}
          onShowOrders={() => show('orders')}
          onShowToday={() => show('today')}
          inert={covered}
        />
      )}
    </div>
  );
}
