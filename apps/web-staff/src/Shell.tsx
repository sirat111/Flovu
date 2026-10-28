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
import { Brand, PlusIcon } from './icons';
import { NavBar } from './NavBar';
import { ORDER_TYPE_LABEL, formatBusinessDay, formatClock } from './orders/format';
import { urlWithOrderAt } from './orders/order-url';
import { OrdersView } from './orders/OrdersView';
import { NewOrderPage } from './new-order/NewOrderPage';
import { createdOrderOf, type OrderDraft } from './new-order/order-draft';
import type { DraftsStore } from './new-order/use-drafts-store';
import { TodayView } from './today/TodayView';
import { pathForView, viewFromPath, type ShellView } from './view-url';

// Angemeldete Hülle der Annahme (Prototyp annahme-uebersicht, `header.top`): Kopf mit Wortmarke,
// Restaurant · Geschäftstag · Uhrzeit und rechts „Neue Bestellung“; im Hauptbereich die Übersicht (`/`),
// die Seite „Heute“ (`/heute`) oder die Seite „Neue Bestellung“ (`/neu`); unten die Navigationsleiste
// mit der angemeldeten Person (sie öffnet den Personenwechsel). Die offenen Eingaben gehören der App
// (`drafts`), nicht der Hülle. Alle Werte aus der Sitzung des Servers. Die Uhrzeit ist der Stand beim Laden der
// Sitzung, nicht die Uhr des Geräts. Meldet eine Ansicht eine abgelaufene Sitzung, gibt die Hülle das
// nach oben; die App zeigt dann die Anmeldung mit Hinweis.
//
// Ansicht und Adresse ohne Router (ADR 0034): die Ansicht folgt dem Pfad, ein Wechsel schreibt ihn per
// `pushState` (kein Neuladen), die Zurück-/Vor-Taste (`popstate`) führt zurück. Nur die aktive Ansicht
// ist eingehängt, damit „Heute“ die Listen der Übersicht nicht abruft und umgekehrt. Nach jedem Wechsel
// steht der Fokus auf der Hauptüberschrift der neuen Ansicht, damit Vorleser ihn ansagen.

const DAY_DISCARD_TEXT = 'Eingabe vom Vortag verworfen.';

// Warum ein Kopfknopf nichts Neues öffnet — nach Zustand der offenen Eingabe und nur mit Knöpfen, die es
// dort wirklich gibt. `null`: der Kopfknopf wirkt.
function headBlockedText(draft: OrderDraft): string | null {
  const { submission } = draft;
  if (submission.kind === 'sending') {
    return 'Die offene Eingabe wird gerade angelegt. Danach geht eine neue Bestellung.';
  }
  if (submission.kind !== 'locked') return null;
  if (draft.carriedFrom !== null) {
    return 'Die offene Eingabe vom Vortag ist ungeklärt — erst klären: „Übersicht öffnen“ oder „Eingabe verwerfen“. Danach geht eine neue Bestellung.';
  }
  return 'Die offene Eingabe ist abgeschickt und gesperrt — erst klären: „Erneut versuchen“, „Übersicht öffnen“ oder „Eingabe verwerfen“. Danach geht eine neue Bestellung.';
}

function count(n: number, what: string): string {
  return `${n} ${n === 1 ? 'Bestellung' : 'Bestellungen'} ${what} — öffnen`;
}

// Beschriftung des Knopfs auf eine offene Anlage; `null`, wenn keine offen ist. Reihenfolge nach
// Dringlichkeit: läuft gerade, ungeklärt, sicher nicht angelegt, angelegt und noch nicht gesehen.
function pendingOf(drafts: readonly OrderDraft[]): string | null {
  if (drafts.some((draft) => draft.submission.kind === 'sending')) {
    return 'Bestellung wird angelegt — öffnen';
  }
  const unclear = drafts.filter(
    (draft) => draft.submission.kind === 'locked' && draft.submission.reason !== 'session_expired',
  ).length;
  if (unclear > 0) return count(unclear, 'ungeklärt');
  const notCreated = drafts.filter(
    (draft) =>
      (draft.submission.kind === 'locked' && draft.submission.reason === 'session_expired') ||
      (draft.submission.kind === 'editing' && draft.submission.rejection !== null),
  ).length;
  if (notCreated > 0) return count(notCreated, 'nicht angelegt');
  for (const draft of drafts) {
    if (draft.submission.kind === 'created') {
      return `Bestellung ${draft.submission.order.orderNumber} angelegt — öffnen`;
    }
  }
  return null;
}

// Eine Meldung der Hülle. `head`: Hinweis zu einem Kopfknopf (verschwindet, sobald nichts mehr offen
// ist); `info`: kurze Meldung (verschwindet beim nächsten Wechsel der Ansicht).
interface ShellMessage {
  readonly text: string;
  readonly kind: 'head' | 'info';
  readonly key: number;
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
  onSwitchPerson,
  onSessionExpired,
  headingRef,
}: ShellProps) {
  // Sichtbar ist der aktive Entwurf; ein Kopfknopf wechselt nur dessen Bestellart.
  const {
    active: draft,
    startNewOrder: startDraft,
    replace: replaceDraft,
    update: updateDraft,
    beginSend,
    close: closeDraft,
  } = drafts;
  const draftRef = useRef(draft);
  useLayoutEffect(() => {
    draftRef.current = draft;
  });
  const [view, setView] = useState<ShellView>(() => viewFromPath(window.location.pathname));
  // Meldungen der Hülle. Jede ist ein neuer Textknoten (fortlaufender Schlüssel), damit auch eine
  // Wiederholung angesagt wird.
  const [notes, setNotes] = useState<{
    readonly seq: number;
    readonly message: ShellMessage | null;
  }>({ seq: 0, message: null });
  const message = notes.message;
  const announce = useCallback(
    (text: string, kind: ShellMessage['kind'] = 'info') =>
      setNotes((now) => ({ seq: now.seq + 1, message: { text, kind, key: now.seq + 1 } })),
    [],
  );
  const silence = useCallback(() => setNotes((now) => ({ ...now, message: null })), []);
  const pending = pendingOf(drafts.state.drafts);
  // Abgeleitete Meldungen (während des Zeichnens, nur bei neuem Stand): beim Tageswechsel verworfene
  // Eingaben; eine angelegte Bestellung, während eine andere Ansicht offen ist; ein Kopfknopf-Hinweis,
  // sobald nichts mehr offen ist, fällt weg.
  const dayDiscards = drafts.state.dayDiscards;
  const createdOrder =
    drafts.state.drafts.map(createdOrderOf).find((order) => order !== null) ?? null;
  const createdKey = createdOrder?.orderId ?? null;
  const [seen, setSeen] = useState({ dayDiscards, createdKey });
  if (seen.dayDiscards !== dayDiscards || seen.createdKey !== createdKey) {
    setSeen({ dayDiscards, createdKey });
    if (dayDiscards > seen.dayDiscards) announce(DAY_DISCARD_TEXT);
    if (createdOrder !== null && createdKey !== seen.createdKey && view !== 'new') {
      announce(`Bestellung ${createdOrder.orderNumber} angelegt.`);
    }
  }
  if (message?.kind === 'head' && headBlockedText(draft) === null) silence();
  // Blatt oder Rückfrage der Übersicht offen: Kopf und Leiste sind dann inert, damit Tastatur und
  // Vorleser in der obersten Ebene bleiben.
  const [covered, setCovered] = useState(false);
  // Die Referenz der App, sonst eine eigene: beide Ansichten hängen sie an ihre Hauptüberschrift.
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const activeHeadingRef = headingRef ?? ownHeadingRef;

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
      setNotes((now) => (now.message?.kind === 'info' ? { ...now, message: null } : now));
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

  // Kopfknopf Lieferung/Abholung/Mitnehmen: offener Entwurf bekommt diese Bestellart (seine Zeilen
  // bleiben), sonst entsteht einer mit ihr.
  const startNewOrder = useCallback(
    (orderType: OrderType) => {
      const blocked = startDraft(orderType) === 'locked' ? headBlockedText(draftRef.current) : null;
      show('new');
      if (blocked === null) silence();
      else announce(blocked, 'head');
    },
    [show, startDraft, announce, silence],
  );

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
    const onPopState = () => enter(viewFromPath(window.location.pathname));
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
  const openPending = useCallback(() => {
    focusNoticeRef.current = true;
    setFocusNotice(true);
    show('new');
  }, [show]);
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

  return (
    <div className="app-shell has-nav">
      <header className="top" inert={covered}>
        <Brand />
        <p className="top__meta">
          <b>{session.restaurant.name}</b> · {formatBusinessDay(session.business_day)} ·{' '}
          {formatClock(session.server_time, session.timezone)}
        </p>
        <div className="top__right">
          <div className="seg seg--new" role="group" aria-label="Neue Bestellung">
            {NEW_ORDER_TYPES.map((type) => (
              <button key={type} type="button" className="btn" onClick={() => startNewOrder(type)}>
                <PlusIcon />
                <span>{ORDER_TYPE_LABEL[type]}</span>
              </button>
            ))}
          </div>
        </div>
      </header>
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
              {pending}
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
      {view === 'new' ? (
        <main className="new-order">
          <NewOrderPage
            api={newOrderApi}
            draft={draft}
            onDraftChange={replaceDraft}
            onBeginSend={beginSend}
            onSessionExpired={onSessionExpired}
            onDraftUpdate={updateDraft}
            // Die nächste Eingabe übernimmt die Bestellart der eben angelegten.
            onNewOrder={() => closeDraft(draft.id, draft.orderType)}
            // Eine angelegte Eingabe schließt der Wechsel der Ansicht (`enter`).
            onShowOverview={() => show('orders')}
            onDiscard={() => {
              closeDraft(draft.id);
              announce('Eingabe verworfen.');
            }}
            onCoverChange={setCovered}
            focusNotice={focusNotice}
            onNoticeFocused={noticeFocused}
            headingRef={activeHeadingRef}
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
        <main className="overview">
          <h1 ref={activeHeadingRef} tabIndex={-1} className="visually-hidden">
            Offene Bestellungen
          </h1>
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
