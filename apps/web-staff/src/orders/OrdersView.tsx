import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react';
import type { IncompleteOrderListItem, OpenOrdersResponse } from '@fluvo/schemas';
import type { OrderCommandResult, OrdersApi } from '../api/orders';
import { ComingSoon } from '../ComingSoon';
import { CalendarIcon, NoteIcon } from '../icons';
import { CancelSheet, type EndChoice } from './CancelSheet';
import { ConfirmAdvanceDialog } from './ConfirmAdvanceDialog';
import { ADVANCE_ACTION, type CommandFailure, type EndKind, type OrderTarget } from './end-actions';
import { NowBar } from './NowBar';
import { OrderColumns } from './OrderColumns';
import { OrderDetailSheet, type SheetLayer } from './OrderDetailSheet';
import { REASON_LABEL } from './reason-labels';
import { Toast } from './Toast';
import { readOrderIdFromUrl, urlWithOrder, urlWithoutOrder } from './order-url';

// Übersicht: offene Bestellungen in Spalten, darunter der Fuß „Erledigt heute: N“ (Prototyp
// annahme-uebersicht; die erledigten Bestellungen selbst zeigt die Seite „Heute“). Lädt beim Öffnen, auf
// Knopfdruck und wenn die Seite wieder sichtbar wird — nie, solange schon ein Abruf läuft, und ohne
// Dauer-Polling. Die erledigte Liste wird daneben nur für die Zahl im Fuß abgerufen; scheitert sie,
// fehlt nur die Zahl, die Übersicht bleibt.
//
// Beenden und Stornieren laufen über eigene Ebenen (Rückfrage, Grund-Blatt) über Liste und Blatt; alles
// darunter ist inert, die Hülle erfährt es über `onCoverChange`. Der Server entscheidet jeden
// Übergang: ein Konflikt oder eine verschwundene Bestellung führen zu einem Hinweis und neuem Laden. Jeder Fehlerweg hat eine Fläche mit Überschrift und „Erneut
// versuchen"; eine abgelaufene Sitzung geht nach oben. Zeitzone und heutiger Geschäftstag kommen aus der
// Sitzung, nicht aus der Uhr des Geräts. Eine Zeile öffnet das Detail-Blatt; die Adresse trägt dann nur
// die Bestell-ID (`?order=<uuid>`), damit die Zurück-Taste das Blatt schließt.

type FailureKind = 'network' | 'timeout' | 'error';

type ViewState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly failure: FailureKind }
  | {
      readonly kind: 'ready';
      readonly list: OpenOrdersResponse;
      readonly reloading: boolean;
      // Ansage der Hinweise nach einem Neuladen; `announceId` macht eine gleiche Ansage erneut hörbar.
      readonly announcement: string | null;
      readonly announceId: number;
    };

type ViewAction =
  | { readonly type: 'reload' }
  | { readonly type: 'loaded'; readonly list: OpenOrdersResponse; readonly announce: boolean }
  | { readonly type: 'failed'; readonly failure: FailureKind };

function reducer(state: ViewState, action: ViewAction): ViewState {
  switch (action.type) {
    case 'reload':
      // Eine geladene Liste bleibt beim Neuladen stehen; ein Fehler weicht dem Laden-Zustand.
      return state.kind === 'ready' ? { ...state, reloading: true } : { kind: 'loading' };
    case 'loaded':
      return {
        kind: 'ready',
        list: action.list,
        reloading: false,
        announcement: action.announce ? notesAnnouncement(action.list) : null,
        announceId: state.kind === 'ready' ? state.announceId + 1 : 0,
      };
    case 'failed':
      return { kind: 'failed', failure: action.failure };
  }
}

// Was die Hinweise sagen, als ein Satz für die Live-Region; nur Nummern, keine Personendaten.
function notesAnnouncement(list: OpenOrdersResponse): string | null {
  const parts: string[] = [];
  if (list.truncated) parts.push('Liste gekürzt: ältere offene Bestellungen sind ausgeblendet.');
  for (const item of list.incomplete) {
    parts.push(`Bitte ansehen: Bestellung ${item.order_number} ist unvollständig gespeichert.`);
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

function latestCount(_previous: number | null, next: number | null): number | null {
  return next;
}

const FAILURE_TEXT: Record<FailureKind, { readonly title: string; readonly detail: string }> = {
  network: {
    title: 'Keine Verbindung.',
    detail:
      'Die Bestellungen ließen sich nicht laden. Sobald wieder Internet da ist, erneut versuchen.',
  },
  timeout: {
    title: 'Das hat zu lange gedauert.',
    detail: 'Die Bestellungen ließen sich nicht laden. Bitte erneut versuchen.',
  },
  error: {
    title: 'Etwas ist schiefgelaufen.',
    detail: 'Die Bestellungen ließen sich nicht laden. Bitte erneut versuchen.',
  },
};

interface Selected {
  readonly id: string;
  readonly orderNumber: string | null;
}

interface LayerBase {
  readonly target: OrderTarget;
  // Wohin der Fokus nach „Abbrechen" / „Zurück" geht.
  readonly trigger: HTMLElement;
  readonly busy: boolean;
  readonly failure: CommandFailure | null;
  // Je Ebene ein Schlüssel: ein neuer Versuch nach einem Verbindungsfehler wirkt nicht doppelt.
  readonly idempotencyKey: string;
}

type Layer =
  | (LayerBase & { readonly kind: 'confirm' })
  | (LayerBase & { readonly kind: 'end'; readonly endKind: EndKind });

interface ToastMessage {
  readonly id: number;
  readonly text: string;
}

export interface OrdersViewProps {
  readonly api: OrdersApi;
  readonly timezone: string;
  readonly businessDay: string;
  readonly onSessionExpired: () => void;
  // Liegt ein Blatt oder eine Rückfrage offen, macht die Hülle Kopf und Leiste inert.
  readonly onCoverChange?: (covered: boolean) => void;
}

export function OrdersView({
  api,
  timezone,
  businessDay,
  onSessionExpired,
  onCoverChange,
}: OrdersViewProps) {
  const [state, dispatch] = useReducer(reducer, { kind: 'loading' });
  // Anzahl der heute erledigten Bestellungen für den Fuß; `null`, solange sie unbekannt ist.
  // Wie die Liste über einen Reducer gesetzt: das Setzen geschieht erst nach dem Abruf.
  const [doneCount, setDoneCount] = useReducer(latestCount, null);
  // Läuft ein Abruf, startet Neu laden keinen zweiten; nur das Ergebnis des jüngsten Abrufs zählt.
  const inFlightRef = useRef(false);
  const requestRef = useRef(0);
  const doneRequestRef = useRef(0);
  // Beide Abrufe können dieselbe abgelaufene Sitzung melden; nach oben geht sie nur einmal.
  const expiredRef = useRef(false);
  const mountedRef = useRef(true);
  // Immer der aktuelle Rückruf, ohne dass ein neuer Rückruf das Laden neu anstößt.
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  const reportExpired = useCallback(() => {
    if (expiredRef.current) return;
    expiredRef.current = true;
    onExpiredRef.current();
  }, []);
  const errorTitleId = useId();
  const errorHeadingRef = useRef<HTMLHeadingElement>(null);

  // Detail-Blatt: beim Start direkt aus der Adresse, sonst aus einer Zeile.
  const [selected, setSelected] = useState<Selected | null>(() => {
    const id = readOrderIdFromUrl();
    return id === null ? null : { id, orderNumber: null };
  });
  // Hat diese Ansicht den Adress-Eintrag selbst angelegt? Dann schließt „Zurück" ihn wieder.
  const pushedRef = useRef(false);
  const triggerRef = useRef<HTMLElement | null>(null);

  const [layer, setLayer] = useState<Layer | null>(null);
  // Ein laufender Befehl sperrt jeden weiteren (Doppeltipp).
  const busyRef = useRef(false);
  const focusAfterRef = useRef<HTMLElement | null>(null);
  const reloadButtonRef = useRef<HTMLButtonElement>(null);
  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  // Nummer der Bestellung, die sich nicht beenden ließ, weil der Server sie anders kennt.
  const [stale, setStale] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Nur die Zahl: Fehler blenden sie aus, ohne Fehlerfläche — die offene Liste ist das Wichtige.
  const fetchDoneCount = useCallback(async () => {
    doneRequestRef.current += 1;
    const request = doneRequestRef.current;
    const current = () => mountedRef.current && request === doneRequestRef.current;
    try {
      const result = await api.listOrders('done');
      if (!current()) return;
      if (result.status === 'ok' && result.view === 'done') {
        // Unvollständige Einträge zählen nicht: sie stehen in keiner Liste und haben keinen
        // Endzustand, den die Zahl „erledigt“ verspräche.
        setDoneCount(result.list.orders.length);
      } else {
        setDoneCount(null);
        if (result.status === 'session_expired') reportExpired();
      }
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, fehlt nur die Zahl.
      if (current()) setDoneCount(null);
    }
  }, [api, reportExpired]);

  const fetchOpen = useCallback(
    async (announce: boolean) => {
      requestRef.current += 1;
      const request = requestRef.current;
      inFlightRef.current = true;
      const current = () => mountedRef.current && request === requestRef.current;
      try {
        const result = await api.listOrders('open');
        if (!current()) return;
        if (result.status === 'ok') {
          if (result.view === 'open') dispatch({ type: 'loaded', list: result.list, announce });
          else dispatch({ type: 'failed', failure: 'error' });
        } else if (result.status === 'session_expired') {
          reportExpired();
        } else if (result.status === 'network' || result.status === 'timeout') {
          dispatch({ type: 'failed', failure: result.status });
        } else {
          dispatch({ type: 'failed', failure: 'error' });
        }
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt die Seite nicht im Laden hängen.
        if (current()) dispatch({ type: 'failed', failure: 'error' });
      } finally {
        if (request === requestRef.current) inFlightRef.current = false;
      }
    },
    [api, reportExpired],
  );

  // Neu laden aus einer Handlung (Knopf, „Erneut versuchen", Seite wieder sichtbar).
  const reload = useCallback(() => {
    if (inFlightRef.current) return;
    dispatch({ type: 'reload' });
    void fetchOpen(true);
    void fetchDoneCount();
  }, [fetchOpen, fetchDoneCount]);

  // Erstes Laden: der Anfangszustand ist schon „lädt".
  useEffect(() => {
    void fetchOpen(false);
    void fetchDoneCount();
  }, [fetchOpen, fetchDoneCount]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reload();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [reload]);

  // Zurück-/Vor-Taste: die Adresse bestimmt, ob und welches Blatt offen ist.
  useEffect(() => {
    const onPopState = () => {
      pushedRef.current = false;
      const id = readOrderIdFromUrl();
      if (id === null) setSelected(null);
      else setSelected((prev) => (prev?.id === id ? prev : { id, orderNumber: null }));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openOrder = (id: string, orderNumber: string, trigger: HTMLElement) => {
    triggerRef.current = trigger;
    window.history.pushState({ order: id }, '', urlWithOrder(id));
    pushedRef.current = true;
    setSelected({ id, orderNumber });
  };

  const closeSheet = () => {
    setSelected(null);
    if (pushedRef.current) {
      pushedRef.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, '', urlWithoutOrder());
    }
  };

  // Nach dem Schließen den Fokus an die Zeile zurückgeben, die das Blatt geöffnet hat.
  const sheetOpen = selected !== null;
  const wasOpenRef = useRef(sheetOpen);
  useEffect(() => {
    if (wasOpenRef.current && !sheetOpen) {
      const trigger = triggerRef.current;
      if (trigger !== null && trigger.isConnected) trigger.focus();
      triggerRef.current = null;
    }
    wasOpenRef.current = sheetOpen;
  }, [sheetOpen]);

  // Nach dem Schließen einer Ebene: Fokus dorthin, wo er hingehört (Auslöser oder „Neu laden").
  useEffect(() => {
    if (layer !== null) return;
    const target = focusAfterRef.current;
    focusAfterRef.current = null;
    if (target !== null && target.isConnected) target.focus();
  }, [layer]);

  const covered = sheetOpen || layer !== null;
  useEffect(() => {
    onCoverChange?.(covered);
  }, [covered, onCoverChange]);

  const openLayer = (next: Layer) => {
    setStale(null);
    setLayer(next);
  };

  const openConfirm = (target: OrderTarget, trigger: HTMLElement) =>
    openLayer({
      kind: 'confirm',
      target,
      trigger,
      busy: false,
      failure: null,
      idempotencyKey: crypto.randomUUID(),
    });

  const openEnd = (endKind: EndKind, target: OrderTarget, trigger: HTMLElement) =>
    openLayer({
      kind: 'end',
      endKind,
      target,
      trigger,
      busy: false,
      failure: null,
      idempotencyKey: crypto.randomUUID(),
    });

  const closeLayer = () => {
    if (busyRef.current) return;
    focusAfterRef.current = layer?.trigger ?? null;
    setLayer(null);
  };

  // Nach Erfolg oder Konflikt: alle Ebenen zu, Liste neu, Fokus auf „Neu laden" — die Zeile, die den
  // Befehl ausgelöst hat, verschwindet mit dem neuen Stand.
  const finish = () => {
    focusAfterRef.current = reloadButtonRef.current;
    if (selected !== null) {
      triggerRef.current = null;
      closeSheet();
    }
    setLayer(null);
    reload();
  };

  const runCommand = async (
    call: () => Promise<OrderCommandResult>,
    target: OrderTarget,
    successText: string,
  ) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLayer((current) => (current === null ? null : { ...current, busy: true, failure: null }));
    let result: OrderCommandResult;
    try {
      result = await call();
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt die Ebene mit Fehler offen.
      result = { status: 'error' };
    } finally {
      busyRef.current = false;
    }
    if (!mountedRef.current) return;
    const status = result.status;
    if (status === 'ok') {
      toastIdRef.current += 1;
      setToast({ id: toastIdRef.current, text: successText });
      finish();
    } else if (status === 'conflict' || status === 'not_found') {
      setStale(target.orderNumber);
      finish();
    } else if (status === 'session_expired') {
      setLayer(null);
      reportExpired();
    } else {
      const failure: CommandFailure =
        status === 'network' || status === 'timeout' ? status : 'error';
      setLayer((current) => (current === null ? null : { ...current, busy: false, failure }));
    }
  };

  const confirmAdvance = () => {
    if (layer?.kind !== 'confirm') return;
    const { target } = layer;
    const action = ADVANCE_ACTION[target.orderType];
    void runCommand(
      () => api.advanceOrder(target.id, { to: action.to, idempotency_key: layer.idempotencyKey }),
      target,
      `Bestellung ${target.orderNumber} als ${action.past} beendet.`,
    );
  };

  const confirmEnd = (choice: EndChoice) => {
    if (layer?.kind !== 'end') return;
    const { target } = layer;
    const note = choice.note === undefined ? {} : { note: choice.note };
    if (choice.kind === 'cancel') {
      void runCommand(
        () =>
          api.cancelOrder(target.id, {
            reason: choice.reason,
            ...note,
            idempotency_key: layer.idempotencyKey,
          }),
        target,
        `Bestellung ${target.orderNumber} storniert. Der Küche Bescheid sagen.`,
      );
    } else {
      void runCommand(
        () =>
          api.advanceOrder(target.id, {
            to: 'ended_unpaid',
            reason: choice.reason,
            ...note,
            idempotency_key: layer.idempotencyKey,
          }),
        target,
        `Bestellung ${target.orderNumber} beendet: ${REASON_LABEL[choice.reason]}.`,
      );
    }
  };

  const sheetLayer: SheetLayer =
    layer === null ? 'top' : layer.kind === 'end' ? 'hidden' : 'covered';

  // Fehlerfläche erscheint statt der Liste: Fokus auf ihre Überschrift, damit sie angesagt wird.
  const failure = state.kind === 'failed' ? state.failure : null;
  useEffect(() => {
    if (failure !== null) errorHeadingRef.current?.focus();
  }, [failure]);

  return (
    <>
      <div className="overview__content" inert={covered}>
        <div className="overview__bar">
          {state.kind === 'ready' ? (
            <button
              ref={reloadButtonRef}
              type="button"
              className="btn overview__reload"
              aria-busy={state.reloading}
              onClick={reload}
            >
              Neu laden
            </button>
          ) : null}
        </div>
        {state.kind === 'loading' ? (
          <div className="overview__state">
            <p role="status">Bestellungen werden geladen…</p>
          </div>
        ) : null}
        {state.kind === 'failed' ? (
          <section className="overview__state" aria-labelledby={errorTitleId}>
            <h2 id={errorTitleId} ref={errorHeadingRef} tabIndex={-1}>
              {FAILURE_TEXT[state.failure].title}
            </h2>
            <p>{FAILURE_TEXT[state.failure].detail}</p>
            <div className="empty__acts">
              <button type="button" className="btn btn--primary" onClick={reload}>
                Erneut versuchen
              </button>
            </div>
          </section>
        ) : null}
        {state.kind === 'ready' ? (
          <>
            <NowBar orders={state.list.orders} timezone={timezone} onOpen={openOrder} />
            {stale !== null ? <StaleNote orderNumber={stale} /> : null}
            <ListNotes truncated={state.list.truncated} incomplete={state.list.incomplete} />
            <p className="visually-hidden" role="status">
              {state.announcement !== null ? (
                <span key={state.announceId}>{state.announcement}</span>
              ) : null}
            </p>
            <OrderColumns
              orders={state.list.orders}
              timezone={timezone}
              businessDay={businessDay}
              onOpen={openOrder}
              onAdvance={openConfirm}
            />
            <DoneFoot done={doneCount} open={state.list.orders.length} />
          </>
        ) : null}
      </div>
      {selected !== null ? (
        <OrderDetailSheet
          key={selected.id}
          api={api}
          orderId={selected.id}
          orderNumber={selected.orderNumber}
          timezone={timezone}
          onClose={closeSheet}
          onSessionExpired={onSessionExpired}
          layer={sheetLayer}
          onAdvance={openConfirm}
          onEnd={openEnd}
        />
      ) : null}
      {layer?.kind === 'end' ? (
        <CancelSheet
          kind={layer.endKind}
          target={layer.target}
          busy={layer.busy}
          failure={layer.failure}
          onBack={closeLayer}
          onConfirm={confirmEnd}
        />
      ) : null}
      {layer?.kind === 'confirm' ? (
        <ConfirmAdvanceDialog
          target={layer.target}
          busy={layer.busy}
          failure={layer.failure}
          onConfirm={confirmAdvance}
          onCancel={closeLayer}
        />
      ) : null}
      <div className="toast-region" role="status">
        {toast !== null ? (
          <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />
        ) : null}
      </div>
    </>
  );
}

// Fuß wie im Prototyp: ohne erledigte Bestellung kein Verweis. „alle X von heute“ zählt offene und
// erledigte; bei gekürzten Listen ist das eine Näherung, bis die Seite „Heute“ selbst zählt.
function DoneFoot({ done, open }: { readonly done: number | null; readonly open: number }) {
  if (done === null || done === 0) return null;
  return (
    <footer className="foot">
      <ComingSoon
        className="foot__all"
        icon={<CalendarIcon />}
        label={`Erledigt heute: ${done} · alle ${done + open} von heute ansehen`}
      />
    </footer>
  );
}

// Der Server kannte die Bestellung anders (schon beendet, geändert oder weg): kein Fehler der Annahme,
// deshalb ein Hinweis statt einer Fehlerfläche. Nur die Nummer, keine Personendaten.
function StaleNote({ orderNumber }: { readonly orderNumber: string }) {
  return (
    <div className="notes">
      <div className="note note--warning" role="alert">
        <NoteIcon />
        <div>
          <b>Bestellung {orderNumber} ließ sich nicht beenden.</b>
          <span>
            Sie wurde inzwischen geändert oder ist nicht mehr offen. Die Liste ist neu geladen.
          </span>
        </div>
      </div>
    </div>
  );
}

function ListNotes({
  truncated,
  incomplete,
}: {
  readonly truncated: boolean;
  readonly incomplete: readonly IncompleteOrderListItem[];
}) {
  if (!truncated && incomplete.length === 0) return null;
  return (
    <div className="notes">
      {truncated ? (
        <div className="note note--warning">
          <NoteIcon />
          <div>
            <b>Liste gekürzt.</b>
            <span>Ältere offene Bestellungen sind ausgeblendet.</span>
          </div>
        </div>
      ) : null}
      {incomplete.map((item) => (
        <IncompleteNote key={item.id} item={item} />
      ))}
    </div>
  );
}

// Unvollständig gespeicherte Bestellung: nur Nummer, keine Personendaten (die hat der Server dafür
// gar nicht mitgeschickt).
function IncompleteNote({ item }: { readonly item: IncompleteOrderListItem }) {
  return (
    <div className="note note--warning">
      <NoteIcon />
      <div>
        <b>Bitte ansehen: Bestellung {item.order_number}</b>
        <span>Sie ist unvollständig gespeichert und steht deshalb nicht in der Liste.</span>
      </div>
    </div>
  );
}
