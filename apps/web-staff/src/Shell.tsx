import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { OrderType, SessionInfo } from '@fluvo/schemas';
import type { NewOrderApi } from './api/new-order';
import type {
  DayOrdersApi,
  DaySearchApi,
  OrderHistoryApi,
  OrdersApi,
  TodaySheetApi,
} from './api/orders';
import { ConnectionNotes } from './connectivity/ConnectionNotes';
import { isOffline, type ConnectionStatus } from './connectivity/connectivity';
import { Brand, NoteIcon, OfflineIcon, PlusIcon } from './icons';
import { NavBar } from './NavBar';
import { ORDER_TYPE_LABEL, formatBusinessDay, formatClock } from './orders/format';
import { urlWithOrderAt } from './orders/order-url';
import { OrdersView } from './orders/OrdersView';
import { NewOrderPage } from './new-order/NewOrderPage';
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
import { CREATED_DURING_OUTAGE_TEXT } from './new-order/OrderConfirmation';
import { hasVisibleOutageHint, NO_OUTAGE_MARKS, type OutageMarks } from './new-order/outage-marks';
import type { DraftsStore } from './new-order/use-drafts-store';
import { TodayView } from './today/TodayView';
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
// der Ansicht steht der Fokus auf ihrer Hauptüberschrift, damit Vorleser ihn ansagen; nach einem Wechsel
// der Eingabe auf `/neu` steht er auf dem gedrückten Umschalter.
//
// Meldungen: sichtbar nur, was ein Mensch wissen muss, ohne hinzusehen — Ausgänge in einer Eingabe, die
// gerade nicht zu sehen ist, verworfene Eingaben (Tageswechsel, Verwerfen), ungeklärte Eingaben neben einer
// neuen und ein volles Tablet. Jede verschwindet, sobald sie nicht mehr stimmt. Was nur den Handgriff
// bestätigt („+ Neue Bestellung“, Tipp auf die Grenze), hört nur der Vorleser. Mehrere Meldungen aus
// demselben Zeichnen werden eine.

const FULL_TEXT = `${MAX_DRAFTS} Eingaben offen — erst eine abschließen oder auf Papier aufnehmen.`;

// Wechsel der Verbindung, einmal angesagt in der immer eingehängten Region der Hülle — in jeder Ansicht,
// nie zusätzlich auf einer Seite. Nach der Rückkehr in der Übersicht der Satz zum Nachtragen, mit einem
// sichtbaren Hinweis an einer Eingabe aus der Störung um die offene Eingabe ergänzt (ein Satz); auf den
// anderen Seiten mit einem solchen Hinweis die Kurzform zum Papier. Erscheint die Hülle schon im Ausfall
// (Start ohne Netz, Personenwechsel, neue Anmeldung), sagt sie die Kurzansage einmal leicht verzögert: eine
// Meldung, die schon beim Laden dasteht, liest ein Vorleser sonst nicht vor.
const OFFLINE_SAID = 'Keine Verbindung — auf Papier aufnehmen.';
const DEGRADED_SAID = 'Server gestört — auf Papier aufnehmen.';
const BACK_SAID = 'Verbindung wieder da.';
const BACK_OVERVIEW_SAID = 'Verbindung wieder da — Abgeholtes und Geliefertes nachtragen.';
const BACK_MARKED_SAID = 'Verbindung wieder da — erst prüfen, ob schon auf Papier.';
const BACK_OVERVIEW_MARKED_SAID =
  'Verbindung wieder da — Abgeholtes und Geliefertes nachtragen, offene Eingabe prüfen.';
const RECOVERED_SAID = 'Nachtragen beendet.';
export const MOUNT_OUTAGE_SAY_DELAY_MS = 600;

function backSaid(marked: boolean, view: ShellView): string {
  if (view === 'orders') return marked ? BACK_OVERVIEW_MARKED_SAID : BACK_OVERVIEW_SAID;
  return marked ? BACK_MARKED_SAID : BACK_SAID;
}

function outageSaid(connection: 'offline' | 'degraded'): string {
  return connection === 'degraded' ? DEGRADED_SAID : OFFLINE_SAID;
}
const NEW_DRAFT_TEXT = 'Neue Bestellung, Lieferung. Bestellart oben umstellbar.';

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
//  - `watch`: solange jede genannte Eingabe noch im genannten Stand ist (Ausgänge im Hintergrund,
//    ungeklärte Eingabe neben einer neuen).
interface Watched {
  readonly id: string;
  readonly kind: OrderDraft['submission']['kind'];
}

type MessageScope =
  | { readonly kind: 'info' }
  | { readonly kind: 'full' }
  | { readonly kind: 'watch'; readonly drafts: readonly Watched[] };

interface ShellMessage {
  readonly text: string;
  readonly scope: MessageScope;
  readonly key: number;
}

function watching(draft: OrderDraft): Watched {
  return { id: draft.id, kind: draft.submission.kind };
}

function stillTrue(scope: MessageScope, state: DraftsState): boolean {
  switch (scope.kind) {
    case 'info':
      return true;
    case 'full':
      return isFull(state);
    case 'watch':
      return scope.drafts.every((watched) =>
        state.drafts.some(
          (draft) => draft.id === watched.id && draft.submission.kind === watched.kind,
        ),
      );
  }
}

// Reihenfolge wie im Prototyp.
const NEW_ORDER_TYPES = ['delivery', 'pickup', 'takeaway'] as const;

export interface ShellProps {
  readonly session: SessionInfo;
  readonly ordersApi: OrdersApi;
  readonly dayOrdersApi: DayOrdersApi;
  // Suche nach dem Ende der Rufnummer auf „Heute“; ohne sie sucht die Seite nur in der Liste.
  readonly daySearchApi?: DaySearchApi;
  // Verlauf für das Detailblatt auf „Heute“; ohne ihn ist dort keine Zeile antippbar.
  readonly orderHistoryApi?: OrderHistoryApi;
  // Karte und Vorschau der Seite „Neue Bestellung“.
  readonly newOrderApi: NewOrderApi;
  // Offene Eingaben des Tablets; die App hält sie, damit sie Personenwechsel und neue Anmeldung
  // überstehen.
  readonly drafts: DraftsStore;
  // Verbindungszustand der App; offline steht „Offline“ im Kopf, bei gestörtem Server „Störung“. Ohne
  // Angabe online.
  readonly connection?: ConnectionStatus;
  // Eingaben, die während einer Störung offen waren.
  readonly outageMarks?: OutageMarks;
  // Nach einer Störung wieder online, noch nicht „Alles nachgetragen“; die App hält es, damit es
  // Personenwechsel und neue Anmeldung übersteht.
  readonly reconnected?: boolean;
  readonly onRecovered?: () => void;
  // Verzögerung der Kurzansage, wenn die Hülle schon im Ausfall erscheint; hereingereicht, damit Tests
  // ohne echte Wartezeit auskommen. Ohne Angabe `MOUNT_OUTAGE_SAY_DELAY_MS`.
  readonly outageSayDelayMs?: number;
  readonly onSwitchPerson: () => void;
  readonly onSessionExpired: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
}

export function Shell({
  session,
  ordersApi,
  dayOrdersApi,
  daySearchApi,
  orderHistoryApi,
  newOrderApi,
  drafts,
  connection = 'online',
  outageMarks = NO_OUTAGE_MARKS,
  reconnected = false,
  onRecovered,
  outageSayDelayMs = MOUNT_OUTAGE_SAY_DELAY_MS,
  onSwitchPerson,
  onSessionExpired,
  headingRef,
}: ShellProps) {
  // Kleiner Status im Kopf, in jeder Ansicht; den Grund nennen die Seiten selbst.
  const offlineStatus = isOffline(connection) ? (
    <span className="top__status">
      <OfflineIcon />
      {connection === 'degraded' ? 'Störung' : 'Offline'}
    </span>
  ) : null;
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
  const [view, setView] = useState<ShellView>(() => viewFromPath(window.location.pathname));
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
  // Nur für Vorleser: bestätigt einen Handgriff, den man ohnehin sieht.
  const [spoken, setSpoken] = useState<{ readonly text: string; readonly key: number } | null>(
    null,
  );
  const speak = useCallback(
    (text: string) => setSpoken((last) => ({ text, key: (last?.key ?? 0) + 1 })),
    [],
  );
  // Wechsel der Verbindung (abgeleitet beim Zeichnen): ansagen. Ein schon beim Einhängen geltender
  // Ausfall wird einmal verzögert angesagt (Effekt unten), es sei denn, ein Wechsel kommt ihm zuvor.
  const [seenConnection, setSeenConnection] = useState(connection);
  if (seenConnection !== connection) {
    setSeenConnection(connection);
    if (connection === 'offline' || connection === 'degraded') {
      speak(outageSaid(connection));
    } else if (connection === 'online' && isOffline(seenConnection)) {
      speak(backSaid(hasVisibleOutageHint(outageMarks, drafts.state.drafts), view));
    }
  }
  const mountConnectionRef = useRef(connection);
  const mountSayDelayRef = useRef(outageSayDelayMs);
  const mountSayTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const atMount = mountConnectionRef.current;
    if (atMount !== 'offline' && atMount !== 'degraded') return;
    const timer = setTimeout(() => speak(outageSaid(atMount)), mountSayDelayRef.current);
    mountSayTimerRef.current = timer;
    return () => clearTimeout(timer);
  }, [speak]);
  useEffect(() => {
    if (connection !== mountConnectionRef.current) clearTimeout(mountSayTimerRef.current);
  }, [connection]);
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
      const text = outcomeText(candidate, outageMarks.has(candidate.id));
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
  // Sichtbares Fokusziel der Übersicht, wenn „Alles nachgetragen“ verschwindet (Prototyp): die erste
  // Aktion an einer Bestellung, sonst der Fußlink, sonst die erste Spaltenüberschrift; zuletzt die
  // Hauptüberschrift.
  const overviewRef = useRef<HTMLElement>(null);
  const focusOverviewTarget = useCallback(() => {
    const main = overviewRef.current;
    const target =
      main?.querySelector<HTMLElement>('.now button, .row__open') ??
      main?.querySelector<HTMLElement>('.foot a') ??
      main?.querySelector<HTMLElement>('.lane h2') ??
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
      setNotes((now) => (now.message?.scope.kind === 'info' ? { ...now, message: null } : now));
      setView(next);
      if (next !== 'orders') setCovered(false);
    },
    [closeDraft],
  );

  const show = useCallback(
    (next: ShellView) => {
      const path = pathForView(next);
      if (window.location.pathname !== path || window.location.search !== '') {
        window.history.pushState(null, '', path);
      }
      enter(next);
    },
    [enter],
  );

  // Platz für eine neue Eingabe: ist das Tablet voll, gibt eine im Hintergrund angelegte (noch nicht
  // gesehene) Eingabe ihren Platz frei; die Meldung sagt es. `null`, wenn nichts geschlossen wurde.
  const makeRoom = useCallback((): string | null => {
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
    closeDraft(created.id);
    return `Bestellung ${created.submission.order.orderNumber} angelegt — Bestätigung geschlossen.`;
  }, [drafts, closeDraft]);

  // Neben einer neuen Eingabe: steht noch eine ungeklärte, sagt die Hülle sichtbar, was zu tun ist.
  const noteBesideNew = useCallback(
    (freed: string | null) => {
      const unclear = drafts.state.drafts.find(isUnclear);
      const texts = [freed, unclear === undefined ? null : unclearNote(unclear)].filter(
        (text): text is string => text !== null,
      );
      if (texts.length === 0) silence();
      else if (unclear === undefined) announce(texts.join(' '));
      else announce(texts.join(' '), { kind: 'watch', drafts: [watching(unclear)] });
    },
    [drafts.state.drafts, announce, silence],
  );

  // Kopfknopf Lieferung/Abholung/Mitnehmen: immer eine neue Eingabe mit dieser Bestellart, solange Platz
  // ist — auch neben einer gesperrten oder sendenden; eine leere wird weiterverwendet. Ist das Tablet voll,
  // bleibt die Übersicht stehen und sagt es deutlich.
  const startNewOrder = useCallback(
    (orderType: OrderType) => {
      const freed = makeRoom();
      if (startDraft(orderType) === 'full') {
        announce(FULL_TEXT, { kind: 'full' });
        return;
      }
      show('new');
      noteBesideNew(freed);
    },
    [makeRoom, startDraft, announce, show, noteBesideNew],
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
  // Nach „+ Neue Bestellung“ geht der Fokus ins Suchfeld der neuen Eingabe (Prototyp `newdraft`): als
  // Nächstes wird ein Artikel getippt. Beim bloßen Umschalten bleibt er auf dem Umschalter.
  const searchFocusRef = useRef(false);
  const searchFieldRef = useRef<HTMLInputElement>(null);
  const openNewDraft = useCallback(() => {
    leaveShownConfirmation();
    const freed = makeRoom();
    if (openNew() === 'full') {
      speak(DRAFTS_LIMIT_TEXT);
      return;
    }
    searchFocusRef.current = true;
    speak(NEW_DRAFT_TEXT);
    noteBesideNew(freed);
  }, [leaveShownConfirmation, makeRoom, openNew, speak, noteBesideNew]);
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

  // Das Lese-Blatt auf „Heute“ braucht vom Übersichts-API nur das Detail.
  const todaySheetApi = useMemo<TodaySheetApi | undefined>(
    () =>
      orderHistoryApi === undefined
        ? undefined
        : {
            getOrderDetail: (id) => ordersApi.getOrderDetail(id),
            getOrderHistory: (id) => orderHistoryApi.getOrderHistory(id),
          },
    [ordersApi, orderHistoryApi],
  );

  useEffect(() => {
    // Bleibt die Ansicht gleich (etwa der Verlaufseintrag eines Blatts auf „Neue Bestellung“), gibt es
    // nichts zu betreten: Meldungen und „verdeckt“ bleiben, das Blatt regelt seinen Eintrag selbst.
    const onPopState = () => {
      const next = viewFromPath(window.location.pathname);
      if (next === viewRef.current) return;
      enter(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [enter]);

  // Der Titel des Tabs nennt die Ansicht (WCAG 2.4.2); ohne Hülle gilt wieder der Name der App.
  useEffect(() => {
    document.title =
      view === 'today'
        ? 'Heute · fluvo'
        : view === 'new'
          ? 'Neue Bestellung · fluvo'
          : 'Bestellungen · fluvo';
  }, [view]);
  useEffect(
    () => () => {
      document.title = 'fluvo';
    },
    [],
  );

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
    activeHeadingRef.current?.focus();
  }, [view, activeHeadingRef, focusNotice]);

  // Andere Eingabe auf `/neu` (umgeschaltet, neu, verworfen, nachgerückt): Fokus auf den gedrückten
  // Umschalter — die Seite der Eingabe hängt neu ein und setzt selbst keinen. Läuft nach den Effekten der
  // Seite; war gerade ein Blatt offen (Rückfrage beim Verwerfen), erst wenn die Kopfleiste nicht mehr
  // inert ist, sonst griffe der Fokus nicht.
  const shownDraftRef = useRef({ view, id: draft.id });
  const switchFocusRef = useRef<string | null>(null);
  useEffect(() => {
    const before = shownDraftRef.current;
    shownDraftRef.current = { view, id: draft.id };
    const switched = view === 'new' && before.view === 'new' && before.id !== draft.id;
    if (switched && !focusNoticeRef.current) switchFocusRef.current = draft.id;
    // Der Wunsch gilt nur für das Zeichnen gleich nach „+ Neue Bestellung“; danach ist er erledigt.
    const wantsSearch = searchFocusRef.current;
    searchFocusRef.current = false;
    if (wantsSearch && view === 'new' && !covered) {
      const box = searchFieldRef.current;
      if (box !== null) {
        switchFocusRef.current = null;
        box.focus();
        return;
      }
    }
    const id = switchFocusRef.current;
    if (id === null || covered) return;
    switchFocusRef.current = null;
    // Sichtbar macht ihn die Kopfleiste selbst; der Fokus scrollt nicht noch einmal anders.
    if (id === draft.id) draftButtonIn(headerRef.current, id)?.focus({ preventScroll: true });
  });

  return (
    <div className="app-shell has-nav">
      {view === 'new' ? (
        <header ref={headerRef} className="top top--drafts" inert={covered}>
          <DraftsBar
            drafts={drafts.state.drafts}
            activeId={draft.id}
            full={full}
            onShowOverview={() => show('orders')}
            onSelect={switchTo}
            onNew={openNewDraft}
          />
          {offlineStatus}
        </header>
      ) : (
        <header className="top" inert={covered}>
          <Brand />
          <p className="top__meta">
            <b>{session.restaurant.name}</b> · {formatBusinessDay(session.business_day)} ·{' '}
            {formatClock(session.server_time, session.timezone)}
          </p>
          <div className="top__right">
            {offlineStatus}
            {filled.length > 0 ? (
              <button type="button" className="btn btn--attention" onClick={resume}>
                <NoteIcon />
                {resumeLabel(filled.length)}
              </button>
            ) : null}
            <div className="seg seg--new" role="group" aria-label="Neue Bestellung">
              {NEW_ORDER_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  className="btn"
                  onClick={() => startNewOrder(type)}
                >
                  <PlusIcon />
                  <span>{ORDER_TYPE_LABEL[type]}</span>
                </button>
              ))}
            </div>
          </div>
        </header>
      )}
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
        <div role="status" className="shell__said">
          {message === null ? null : (
            <p key={message.key} className="note note--info">
              {message.text}
            </p>
          )}
        </div>
      </section>
      <p role="status" className="visually-hidden shell__sr">
        {spoken === null ? null : <span key={spoken.key}>{spoken.text}</span>}
      </p>
      {view === 'new' ? (
        <main className="new-order">
          <NewOrderPage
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
            openDuringOutage={outageMarks.has(draft.id)}
            headingRef={activeHeadingRef}
            searchFieldRef={searchFieldRef}
          />
        </main>
      ) : view === 'today' ? (
        <main className="day">
          <TodayView
            api={dayOrdersApi}
            searchApi={daySearchApi}
            sheetApi={todaySheetApi}
            onCoverChange={setCovered}
            onEditInOverview={editInOverview}
            timezone={session.timezone}
            onSessionExpired={onSessionExpired}
            headingRef={activeHeadingRef}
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
          <OrdersView
            api={ordersApi}
            timezone={session.timezone}
            businessDay={session.business_day}
            onSessionExpired={onSessionExpired}
            onCoverChange={setCovered}
            onShowToday={() => show('today')}
          />
        </main>
      )}
      <NavBar
        current={view === 'new' ? null : view}
        person={{
          name: session.user.display_name,
          sinceLabel: formatClock(session.signed_in_at, session.timezone),
        }}
        onSwitchPerson={onSwitchPerson}
        onShowOrders={() => show('orders')}
        onShowToday={() => show('today')}
        inert={covered}
      />
    </div>
  );
}
