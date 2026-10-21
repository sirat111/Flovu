import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react';
import type { IncompleteOrderListItem, OpenOrdersResponse } from '@fluvo/schemas';
import type { OrderCommandResult, OrdersApi } from '../api/orders';
import { ComingSoon } from '../ComingSoon';
import { CalendarIcon, NoteIcon } from '../icons';
import { CancelSheet, type EndChoice } from './CancelSheet';
import { ConfirmAdvanceDialog } from './ConfirmAdvanceDialog';
import {
  ADVANCE_ACTION,
  BUSY_TEXT,
  COMMAND_FAILURE_TEXT,
  isUnclearFailure,
  type CommandFailure,
  type CommandLock,
  type EndKind,
  type OrderTarget,
} from './end-actions';
import { needsAcknowledgement } from './needs-ack';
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
// darunter ist inert, die Hülle erfährt es über `onCoverChange`. Quittieren setzt nur ein Merkmal
// (ADR 0010) und ist deshalb ein Tipp ohne Rückfrage. Der Server entscheidet jeden Übergang: ein
// Konflikt oder eine verschwundene Bestellung führen zu einem Hinweis und neuem Laden; `changed:false`
// wird ehrlich als „war bereits …" gemeldet. Jeder Fehlerweg ist sichtbar; eine abgelaufene Sitzung
// geht nach oben. Solange ein Befehl läuft, sind alle anderen Befehlsknöpfe gesperrt; seine Antwort
// schließt nur, was zu seiner Bestellung gehört, und nach jedem Befehl wird neu geladen. Zeitzone und heutiger Geschäftstag kommen aus der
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

// Welcher Befehl auf einen veralteten Stand traf; der Hinweis nennt nur, was wirklich versucht wurde.
type StaleCommand = 'end' | 'acknowledge';

interface StaleNotice {
  readonly command: StaleCommand;
  readonly orderNumber: string;
}

interface AcknowledgeFailure {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly failure: CommandFailure;
  // Blatt, das beim Fehler offen war: dort wurde er angesagt, ein zweiter Alarm danach waere doppelt.
  readonly sheetId: string | null;
}

// Wo der Befehl ausgelöst wurde; danach richtet sich, wohin der Fokus geht.
type CommandOrigin = 'row' | 'bar' | 'sheet' | 'layer';

interface PendingCommand {
  readonly orderId: string;
  readonly command: StaleCommand;
}

interface CommandSpec {
  readonly call: () => Promise<OrderCommandResult>;
  readonly orderId: string;
  readonly origin: CommandOrigin;
  readonly orderNumber: string;
  readonly doneText: string;
  readonly alreadyText: string;
  readonly staleCommand: StaleCommand;
  readonly onFailure: (failure: CommandFailure) => void;
}

interface ToastMessage {
  readonly id: number;
  readonly text: string;
  // „Bitte warten" gilt nur, solange der Befehl läuft.
  readonly wait: boolean;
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
  // Ein laufender Befehl sperrt jeden weiteren (Doppeltipp); der Ref sofort, der Zustand für die Knöpfe.
  const busyRef = useRef(false);
  const [pending, setPending] = useState<PendingCommand | null>(null);
  // Die Antwort eines Befehls vergleicht mit dem Blatt, das JETZT offen ist, nicht mit dem beim Tipp.
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  // Nach Quittieren in einer Zeile: die Zeilen danach in „Quittieren", Kandidaten für den Fokus.
  const laneFocusRef = useRef<readonly string[] | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const focusAfterRef = useRef<HTMLElement | null>(null);
  const reloadButtonRef = useRef<HTMLButtonElement>(null);
  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  // Bestellung, deren Befehl auf einen anderen Stand des Servers traf.
  const [stale, setStale] = useState<StaleNotice | null>(null);
  const [ackFailure, setAckFailure] = useState<AcknowledgeFailure | null>(null);
  // Ein neuer Tipp nach einem unklaren Ausgang schickt denselben Schlüssel für dieselbe Bestellung.
  const ackKeyRef = useRef<{ readonly orderId: string; readonly key: string } | null>(null);
  // Fokus nach einem Befehl auch dann setzen, wenn keine Ebene offen war (Quittieren).
  const [focusRequest, setFocusRequest] = useState(0);
  const [sheetReload, setSheetReload] = useState(0);
  // Ob das offene Blatt einen Fehler beim Quittieren seiner Bestellung gerade selbst zeigen kann.
  const sheetShowsAckRef = useRef(false);
  const onAcknowledgeSlotChange = useCallback((canShow: boolean) => {
    sheetShowsAckRef.current = canShow;
  }, []);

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

  // `announce`: die Hinweise der neuen Liste ansagen. Nach einem Befehl spricht schon der Toast oder der
  // Hinweis; eine zweite Ansage darüber würde Vorleser übertönen. `overtake`: ein laufender Abruf kann
  // vor dem Befehl gestartet sein und den alten Stand bringen; deshalb ein neuer, der ihn verwirft.
  const startReload = useCallback(
    (announce: boolean, overtake = false) => {
      if (inFlightRef.current && !overtake) return;
      dispatch({ type: 'reload' });
      void fetchOpen(announce);
      void fetchDoneCount();
    },
    [fetchOpen, fetchDoneCount],
  );

  // Neu laden aus einer Handlung (Knopf, „Erneut versuchen", Seite wieder sichtbar).
  const reload = useCallback(() => startReload(true), [startReload]);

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
  }, [layer, focusRequest]);

  const covered = sheetOpen || layer !== null;
  useEffect(() => {
    onCoverChange?.(covered);
  }, [covered, onCoverChange]);

  const openLayer = (next: Layer) => {
    setStale(null);
    setAckFailure(null);
    setLayer(next);
  };

  // Ein gesperrter Knopf verpufft nicht still: er sagt, warum nichts geschieht.
  const showBusy = () => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text: BUSY_TEXT, wait: true });
  };

  const openConfirm = (target: OrderTarget, trigger: HTMLElement) => {
    if (busyRef.current) {
      showBusy();
      return;
    }
    openLayer({
      kind: 'confirm',
      target,
      trigger,
      busy: false,
      failure: null,
      idempotencyKey: crypto.randomUUID(),
    });
  };

  const openEnd = (endKind: EndKind, target: OrderTarget, trigger: HTMLElement) => {
    if (busyRef.current) {
      showBusy();
      return;
    }
    openLayer({
      kind: 'end',
      endKind,
      target,
      trigger,
      busy: false,
      failure: null,
      idempotencyKey: crypto.randomUUID(),
    });
  };

  const closeLayer = () => {
    if (busyRef.current) return;
    focusAfterRef.current = layer?.trigger ?? null;
    setLayer(null);
    setFocusRequest((n) => n + 1);
  };

  // Nach Erfolg oder Konflikt: Ebene und Blatt dieser Bestellung zu, Liste neu. Ein Blatt, das
  // inzwischen für eine andere Bestellung offen ist, bleibt offen und behält den Fokus. Sonst Fokus auf
  // „Neu laden" — die auslösende Zeile verschwindet mit dem neuen Stand —, nach einer Zeile in
  // „Quittieren" auf den nächsten Knopf der Spalte.
  const finish = (orderId: string, origin: CommandOrigin, laneFocus: readonly string[] | null) => {
    const open = selectedRef.current;
    if (open?.id === orderId) {
      triggerRef.current = null;
      closeSheet();
      focusAfterRef.current = reloadButtonRef.current;
    } else if (open === null) {
      if (origin === 'row') laneFocusRef.current = laneFocus;
      else focusAfterRef.current = reloadButtonRef.current;
    }
    setLayer((current) => (current?.target.id === orderId ? null : current));
    setFocusRequest((n) => n + 1);
    startReload(false, true);
  };

  // Gemeinsamer Ablauf aller Befehle; der Aufrufer sagt nur, wie ein Fehler angezeigt wird. Ergebnis:
  // ob der Befehl abgeschlossen ist (Erfolg oder veralteter Stand), also kein neuer Versuch mehr folgt.
  const runCommand = async (
    spec: CommandSpec,
    laneFocus: readonly string[] | null = null,
  ): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setPending({ orderId: spec.orderId, command: spec.staleCommand });
    setLayer((current) => (current === null ? null : { ...current, busy: true, failure: null }));
    let result: OrderCommandResult;
    try {
      result = await spec.call();
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt der Fehler sichtbar.
      result = { status: 'error' };
    } finally {
      busyRef.current = false;
      setPending(null);
      setToast((current) => (current?.wait === true ? null : current));
    }
    if (!mountedRef.current) return false;
    if (result.status === 'ok') {
      toastIdRef.current += 1;
      setToast({
        id: toastIdRef.current,
        text: result.changed ? spec.doneText : spec.alreadyText,
        wait: false,
      });
      finish(spec.orderId, spec.origin, laneFocus);
      return true;
    }
    const status = result.status;
    if (status === 'conflict' || status === 'not_found') {
      setStale({ command: spec.staleCommand, orderNumber: spec.orderNumber });
      finish(spec.orderId, spec.origin, laneFocus);
      return true;
    }
    if (status === 'session_expired') {
      setLayer(null);
      reportExpired();
      return false;
    }
    spec.onFailure(
      status === 'network' ||
        status === 'timeout' ||
        status === 'forbidden' ||
        status === 'bad_request'
        ? status
        : 'error',
    );
    return false;
  };

  // Die Ebene bleibt offen, mit „Erneut versuchen" (gleicher Schluessel); ist der Ausgang unklar, zeigt
  // die neu geladene Liste dahinter den echten Stand.
  const failLayer = (failure: CommandFailure) => {
    setLayer((current) => (current === null ? null : { ...current, busy: false, failure }));
    if (isUnclearFailure(failure)) startReload(false, true);
  };

  const laterInAckLane = (id: string): readonly string[] => {
    if (state.kind !== 'ready') return [];
    const ids = state.list.orders.filter(needsAcknowledgement).map((o) => o.id);
    return ids.slice(ids.indexOf(id) + 1);
  };

  const acknowledge = async (id: string, orderNumber: string, origin: CommandOrigin) => {
    if (busyRef.current) {
      showBusy();
      return;
    }
    setStale(null);
    setAckFailure(null);
    const previous = ackKeyRef.current;
    const key = previous?.orderId === id ? previous.key : crypto.randomUUID();
    ackKeyRef.current = { orderId: id, key };
    const laneFocus = origin === 'row' ? laterInAckLane(id) : null;
    const settled = await runCommand(
      {
        call: () => api.acknowledgeOrder(id, { idempotency_key: key }),
        orderId: id,
        origin,
        orderNumber,
        doneText: `Bestellung ${orderNumber} quittiert.`,
        alreadyText: `Bestellung ${orderNumber} war bereits quittiert.`,
        staleCommand: 'acknowledge',
        onFailure: (failure) => {
          const open = selectedRef.current;
          // Ein Blatt dieser Bestellung, das noch laedt oder einen Fehler zeigt, sagt den Hinweis nicht
          // an; dann gilt er als nicht angesagt und steht nach dem Schliessen als Alarm ueber der Liste.
          const announced = open !== null && (open.id !== id || sheetShowsAckRef.current);
          setAckFailure({
            orderId: id,
            orderNumber,
            failure,
            sheetId: announced ? open.id : null,
          });
          // Vielleicht ist es doch angekommen: der neue Stand klaert es, der Hinweis folgt ihm.
          if (isUnclearFailure(failure)) {
            if (open === null) laneFocusRef.current = laneFocus;
            if (open?.id === id) setSheetReload((n) => n + 1);
            startReload(false, true);
          } else {
            // Sicher abgelehnt: der alte Schluessel ist verbraucht, ein neuer Tipp ist ein neuer Befehl.
            ackKeyRef.current = null;
          }
        },
      },
      laneFocus,
    );
    if (settled) ackKeyRef.current = null;
  };

  const onAcknowledgeRow = (id: string, orderNumber: string) => {
    void acknowledge(id, orderNumber, 'row');
  };
  const onAcknowledgeBar = (id: string, orderNumber: string) => {
    void acknowledge(id, orderNumber, 'bar');
  };
  const onAcknowledgeSheet = (id: string, orderNumber: string) => {
    void acknowledge(id, orderNumber, 'sheet');
  };

  // Verschwindet nach einem Befehl die Zeile, in der der Fokus lag, geht er auf den nächsten
  // Quittieren-Knopf der Spalte, sonst auf ihre Überschrift. Liegt er woanders (Blatt, Leiste),
  // bleibt er dort.
  useEffect(() => {
    const later = laneFocusRef.current;
    if (later === null || state.kind === 'loading') return;
    if (state.kind === 'ready' && state.reloading) return;
    laneFocusRef.current = null;
    const root = contentRef.current;
    if (state.kind !== 'ready' || root === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    const next =
      later
        .map((id) => root.querySelector<HTMLElement>(`[data-ack-id="${id}"]`))
        .find((el) => el !== null) ?? root.querySelector<HTMLElement>('.lane--ack h2');
    next?.focus();
  }, [state]);

  const lock: CommandLock = {
    locked: pending !== null,
    acknowledgingId: pending?.command === 'acknowledge' ? pending.orderId : null,
  };

  const confirmAdvance = () => {
    if (layer?.kind !== 'confirm') return;
    const { target } = layer;
    const action = ADVANCE_ACTION[target.orderType];
    void runCommand({
      call: () =>
        api.advanceOrder(target.id, { to: action.to, idempotency_key: layer.idempotencyKey }),
      orderId: target.id,
      origin: 'layer',
      orderNumber: target.orderNumber,
      doneText: `Bestellung ${target.orderNumber} als ${action.past} beendet.`,
      alreadyText: alreadyEnded(target),
      staleCommand: 'end',
      onFailure: failLayer,
    });
  };

  const confirmEnd = (choice: EndChoice) => {
    if (layer?.kind !== 'end') return;
    const { target } = layer;
    const note = choice.note === undefined ? {} : { note: choice.note };
    if (choice.kind === 'cancel') {
      void runCommand({
        call: () =>
          api.cancelOrder(target.id, {
            reason: choice.reason,
            ...note,
            idempotency_key: layer.idempotencyKey,
          }),
        orderId: target.id,
        origin: 'layer',
        orderNumber: target.orderNumber,
        doneText: `Bestellung ${target.orderNumber} storniert. Der Küche Bescheid sagen.`,
        alreadyText: alreadyEnded(target),
        staleCommand: 'end',
        onFailure: failLayer,
      });
    } else {
      void runCommand({
        call: () =>
          api.advanceOrder(target.id, {
            to: 'ended_unpaid',
            reason: choice.reason,
            ...note,
            idempotency_key: layer.idempotencyKey,
          }),
        orderId: target.id,
        origin: 'layer',
        orderNumber: target.orderNumber,
        doneText: `Bestellung ${target.orderNumber} beendet: ${REASON_LABEL[choice.reason]}.`,
        alreadyText: alreadyEnded(target),
        staleCommand: 'end',
        onFailure: failLayer,
      });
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
      <div ref={contentRef} className="overview__content" inert={covered}>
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
            <NowBar
              orders={state.list.orders}
              timezone={timezone}
              onOpen={openOrder}
              onAcknowledge={onAcknowledgeBar}
              lock={lock}
            />
            {stale !== null ? <StaleNote notice={stale} /> : null}
            {/* Nur solange die Liste die Bestellung noch als unquittiert führt; bei offenem Blatt
                steht der Fehler im Blatt, ein zweiter Alarm dahinter würde doppelt angesagt. Wurde er
                schon im Blatt angesagt, bleibt er nach dem Schließen still stehen. */}
            {ackFailure !== null &&
            !sheetOpen &&
            state.list.orders.some(
              (o) => o.id === ackFailure.orderId && needsAcknowledgement(o),
            ) ? (
              <AcknowledgeFailureNote failure={ackFailure} alert={ackFailure.sheetId === null} />
            ) : null}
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
              onAcknowledge={onAcknowledgeRow}
              lock={lock}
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
          onAcknowledge={onAcknowledgeSheet}
          acknowledgeFailure={ackFailure?.orderId === selected.id ? ackFailure.failure : null}
          notice={
            ackFailure !== null &&
            ackFailure.sheetId === selected.id &&
            ackFailure.orderId !== selected.id ? (
              <AcknowledgeFailureNote failure={ackFailure} alert />
            ) : null
          }
          reloadKey={sheetReload}
          onAcknowledgeSlotChange={onAcknowledgeSlotChange}
          lock={lock}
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

function alreadyEnded(target: OrderTarget): string {
  return `Bestellung ${target.orderNumber} war bereits beendet.`;
}

const STALE_TEXT: Record<StaleCommand, { readonly title: string; readonly detail: string }> = {
  end: {
    title: 'ließ sich nicht beenden.',
    detail: 'Sie wurde inzwischen geändert oder ist nicht mehr offen. Die Liste ist neu geladen.',
  },
  acknowledge: {
    title: 'wurde inzwischen geändert.',
    detail: 'Sie ist nicht mehr offen oder steht anders im System. Die Liste ist neu geladen.',
  },
};

// Der Server kannte die Bestellung anders (schon beendet, geändert oder weg): kein Fehler der Annahme,
// deshalb ein Hinweis statt einer Fehlerfläche. Nur die Nummer, keine Personendaten.
function StaleNote({ notice }: { readonly notice: StaleNotice }) {
  const text = STALE_TEXT[notice.command];
  return (
    <div className="notes">
      <div className="note note--warning" role="alert">
        <NoteIcon />
        <div>
          <b>
            Bestellung {notice.orderNumber} {text.title}
          </b>
          <span>{text.detail}</span>
        </div>
      </div>
    </div>
  );
}

// Quittieren ohne Ebene: der Fehler steht als Hinweis über den Spalten; die Bestellung bleibt in
// „Quittieren", ein neuer Tipp ist der neue Versuch (außer bei `forbidden`). Ist offen, ob der Befehl
// ankam, behauptet die Überschrift nicht, die Bestellung sei nicht quittiert.
function AcknowledgeFailureNote({
  failure,
  alert,
}: {
  readonly failure: AcknowledgeFailure;
  readonly alert: boolean;
}) {
  return (
    <div className="notes">
      <div className="note note--error" role={alert ? 'alert' : undefined}>
        <NoteIcon />
        <div>
          <b>
            {isUnclearFailure(failure.failure)
              ? `Bestellung ${failure.orderNumber}: Quittieren unklar.`
              : `Bestellung ${failure.orderNumber} ist nicht quittiert.`}
          </b>
          <span>{COMMAND_FAILURE_TEXT[failure.failure]}</span>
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
