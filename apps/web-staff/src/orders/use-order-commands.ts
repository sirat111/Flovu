import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type {
  AmendOrderBody,
  ChangeOrderNoteBody,
  CompleteDeliveryAddressBody,
  OpenOrderListItem,
  OrderDetail,
  ReprintNotice,
  RescheduleOrderBody,
} from '@fluvo/schemas';
import type {
  AmendOrderOutcome,
  ChangeOrderNoteOutcome,
  CompleteDeliveryAddressOutcome,
  GetOrderDetailResult,
  OrderAmendApi,
  OrderCommandResult,
  OrdersApi,
  RescheduleOrderOutcome,
} from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { commandBlockedReason } from '../connectivity/outage-notice';
import { useInOperatorAccess, useWriteLock } from '../operator/write-lock';
import type { EndChoice } from './CancelSheet';
import {
  alreadyEnded,
  commandFailureOf,
  isUnclearFailure,
  newLayer,
  type AddressSaveOutcome,
  type AddressSheetDetail,
  type AcknowledgeFailure,
  type BlockedSaid,
  type CommandFailure,
  type CommandLock,
  type CommandOrigin,
  type EndKind,
  type Layer,
  type EndSheetDetail,
  type NoteSaveOutcome,
  type NoteSheetDetail,
  type OrderTarget,
  type StaleCommand,
  type StaleNotice,
  type TimeSaveOutcome,
} from './end-actions';
import { formatAddressLine } from './format';
import { advanceRequest, doneOrAlready, endRequest, type LayerRequest } from './layer-requests';
import { laterInAckLane, needsAcknowledgement } from './needs-ack';
import { useCommandFocus, type ListPhase } from './use-command-focus';
import { useCommandLock } from './use-command-lock';

// Befehle der Übersicht: Beenden und Stornieren über eine Ebene (Rückfrage, Grund-Blatt), Quittieren
// ohne Rückfrage, weil es nur ein Merkmal setzt (ADR 0010). Der Server entscheidet jeden Übergang: ein
// Konflikt oder eine verschwundene Bestellung führen zu einem Hinweis und neuem Laden; `changed:false`
// wird ehrlich als „war bereits …" gemeldet. Jeder Fehlerweg ist sichtbar; eine abgelaufene Sitzung
// geht nach oben. Solange ein Befehl läuft, sind alle anderen Befehlsknöpfe gesperrt; seine Antwort
// schließt nur, was zu seiner Bestellung gehört, gemessen an dem Blatt, das bei der Antwort offen ist —
// deshalb liest alles nach einem `await` nur aus Refs. Nach jedem Befehl wird neu geladen. Weil die
// Handler aus Refs lesen, bleiben sie über Eingabe- und Zustandswechsel dieselben Funktionen; Effekte
// und Kinder, die sie als Abhängigkeit halten, können sich darauf verlassen.
//
// Offline und gestört (ADR 0013, ADR 0045) wird kein neuer Befehl gesendet und keine Ebene geöffnet: ein
// Tipp sagt nur den Grund, in der Liste als Toast, in einem offenen Dialog über dessen Ansage-Region. Der
// Hinweis zum letzten Befehl bleibt dabei stehen. Eine offene Ebene bleibt offen und sagt den Grund an,
// sobald die Sperre kommt; nach der Rückkehr geht nichts von selbst los. Was schon unterwegs ist, endet wie
// sonst auch.

interface CommandSpec {
  readonly call: () => Promise<OrderCommandResult>;
  readonly orderId: string;
  readonly origin: CommandOrigin;
  readonly orderNumber: string;
  readonly doneText: string | LayerRequest['doneText'];
  readonly alreadyText: string;
  readonly staleCommand: StaleCommand;
  readonly onFailure: (failure: CommandFailure) => void;
}

export interface OrderCommandsOptions {
  readonly api: OrdersApi;
  readonly openSheetId: string | null;
  readonly orders: readonly OpenOrderListItem[];
  readonly listPhase: ListPhase;
  readonly closeSheetAfterCommand: () => void;
  readonly reloadAfterCommand: () => void;
  readonly onExpired: () => void;
  readonly contentRef: RefObject<HTMLElement | null>;
  readonly reloadButtonRef: RefObject<HTMLElement | null>;
  // Verbindungszustand der App; ohne Angabe online.
  readonly connection?: ConnectionStatus;
  // Ändern und Notiz ändern; ohne sie gibt es beides nicht.
  readonly amendApi?: OrderAmendApi;
  // Kann die Übersicht die Wahl aus dem Pflicht-Hinweis protokollieren? Ohne bleibt es beim Nachtrag wie bisher.
  readonly reprintNotices?: boolean;
  // Ein Befehl einer Ebene endete unklar: Was vom Detail gemerkt ist, gilt nicht mehr, bis es neu gelesen ist.
  readonly onCommandUnclear?: () => void;
  // Kommt nach dem Schließen einer Ebene der Pflicht-Hinweis dieser Bestellung wieder? Dann setzt er den Fokus.
  readonly reopensNotice?: (orderId: string) => boolean;
}

const NOTHING_LEFT = { kind: 'done' } as const satisfies AddressSaveOutcome &
  NoteSaveOutcome &
  TimeSaveOutcome;
const KEY_REUSED = { kind: 'failed', failure: 'key_reused' } as const satisfies AddressSaveOutcome &
  NoteSaveOutcome &
  TimeSaveOutcome;

// „Schließen“ im Detailblatt: bleibender Fokus-Ort, wenn der auslösende Knopf mit dem neuen Stand wegfällt.
function detailCloseButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-detail-close]');
}

// Fokus nach dem Schließen einer Ebene: ihr Auslöser; ohne ihn (Zurück-Taste) „Schließen“ im Detailblatt, sonst „Neu
// laden“ — die Zeile ist in diesem Moment noch inert. Kommt der Pflicht-Hinweis womöglich gleich wieder (Zurück aus dem
// Storno, das er öffnete), wartet das Ziel (`defer`): Geht er auf, fokussiert er seine Frage; sonst gilt das Ziel.
function focusAfterClosing(
  shown: Layer | null,
  options: OrderCommandsOptions,
  refs: {
    readonly focusAfterRef: RefObject<HTMLElement | null>;
    readonly deferFocusRef: RefObject<boolean>;
  },
): void {
  const trigger = shown?.trigger ?? null;
  const defer =
    shown !== null &&
    shown.kind !== 'reprint' &&
    detailCloseButton() !== null &&
    options.reopensNotice?.(shown.target.id) === true;
  const target =
    trigger?.isConnected === true
      ? trigger
      : (detailCloseButton() ?? options.reloadButtonRef.current);
  refs.focusAfterRef.current = target;
  refs.deferFocusRef.current = defer;
}

// Schließt die Ebene und sagt, was geschah.
function useCloseSaying(showToast: (text: string) => void, closeLayer: () => void) {
  return useCallback(
    (text: string) => {
      showToast(text);
      closeLayer();
    },
    [showToast, closeLayer],
  );
}

// Trägt die geltende Adresse schon genau diese Eingabe? Dann war ein Konflikt in Wahrheit die eigene,
// nur nicht bestätigte Anfrage. Ohne Stockwerk bleibt ein vorhandenes stehen, es widerspricht also nichts.
function alreadySaved(body: CompleteDeliveryAddressBody, order: OrderDetail): boolean {
  const address = order.customer?.address ?? null;
  return (
    address !== null &&
    address.street === body.street &&
    address.house_number === body.house_number &&
    (body.floor === undefined || address.floor === body.floor)
  );
}

type AddressLayer = Extract<Layer, { kind: 'address' }>;

// Die Adresse, wie der Server sie hält; nur zum Lesen im Pflicht-Hinweis, nie in einer Ansage.
function storedAddressLine(order: OrderDetail): string | null {
  return formatAddressLine(order.customer?.address ?? null);
}

// Offener Pflicht-Hinweis im Detail (ADR 0022 Punkt 9): Er legt sich über das Blatt, sobald es ihn meldet und keine
// andere Ebene offen ist — nach Neuladen, abgelaufener Sitzung oder Zurück. `replacing`: Er löst die eben schließende
// Ebene ab (Nachtrag gespeichert); seine Adresse kommt dann nur vom Server, aus dem Detail der Antwort oder dem neu
// gelesenen Detail, nie aus der eigenen Eingabe. Ohne Weg, die Wahl zu protokollieren, bleibt es beim Blatt.
// `updateReprint`: Ein neu gelesenes Detail bringt Stand und Adresse des offenen Hinweises; ein älterer Stand ändert
// nichts. Läuft ein Befehl, öffnet er nicht (`later`): Dessen Antwort schließt womöglich Blatt oder Ebene. Endet der
// Befehl, ist `openReprint` ein neuer Handler, und wer ihn anbot, bietet ihn wieder an. Im Betreiber-Zugriff
// (ADR 0075) öffnet er nur mit der Befugnis für Bons.
function useReprintOpener(
  {
    layerRef,
    setLayer,
    optionsRef,
    focusAfterRef,
  }: {
    readonly layerRef: RefObject<Layer | null>;
    readonly setLayer: Dispatch<SetStateAction<Layer | null>>;
    readonly optionsRef: RefObject<OrderCommandsOptions>;
    readonly focusAfterRef: RefObject<HTMLElement | null>;
  },
  isBusy: () => boolean,
  locked: boolean,
) {
  const writeLocked = useWriteLock('receipt') !== null;
  const open = useCallback(
    (
      target: OrderTarget,
      notice: ReprintNotice,
      address: string | null,
      replacing = false,
      intro?: string,
    ): boolean | 'later' => {
      if (optionsRef.current.reprintNotices !== true || writeLocked) return false;
      // `locked` nur, damit der Handler mit dem Ende des Befehls wechselt.
      if (!replacing && (isBusy() || locked)) return 'later';
      if (!replacing && layerRef.current !== null) return false;
      const trigger = detailCloseButton() ?? optionsRef.current.reloadButtonRef.current;
      if (trigger === null) return false;
      // Er setzt den Fokus selbst; ein wartendes Ziel einer eben geschlossenen Ebene entfällt.
      if (!replacing) focusAfterRef.current = null;
      setLayer({
        kind: 'reprint',
        notice,
        address,
        ...(intro === undefined ? {} : { intro }),
        ...newLayer(target, trigger),
      });
      return true;
    },
    [layerRef, setLayer, optionsRef, focusAfterRef, isBusy, locked, writeLocked],
  );
  const update = useCallback(
    (orderId: string, notice: ReprintNotice, address: string | null) =>
      setLayer((shown) =>
        shown?.kind === 'reprint' &&
        shown.target.id === orderId &&
        (notice.notice_seq > shown.notice.notice_seq ||
          (notice.notice_seq === shown.notice.notice_seq &&
            address !== null &&
            address !== shown.address))
          ? { ...shown, notice, address }
          : shown,
      ),
    [setLayer],
  );
  return useMemo(() => ({ openReprint: open, updateReprint: update }), [open, update]);
}

// Ansage des Sperrgrunds in Ebene oder Blatt. Beim Zeichnen statt im Effekt: Toast und Ansage wechseln im selben Bild
// wie die Knöpfe. Ein schon beim Öffnen geltender Grund steht sichtbar da und wird nicht angesagt.
function useBlockedSaid(
  blockedReason: string | null,
  layerOpen: boolean,
  openSheetId: string | null,
  dropStaleBlocked: (reason: string | null) => void,
) {
  const [blockedSaid, setBlockedSaid] = useState<BlockedSaid | null>(null);
  const sayBlocked = useCallback((text: string, where: BlockedSaid['where']) => {
    setBlockedSaid((last) => ({ text, where, id: (last?.id ?? 0) + 1 }));
  }, []);
  const [seenReason, setSeenReason] = useState(blockedReason);
  if (seenReason !== blockedReason) {
    setSeenReason(blockedReason);
    dropStaleBlocked(blockedReason);
    const where = layerOpen ? 'layer' : openSheetId !== null ? 'sheet' : null;
    if (blockedReason !== null && where !== null) sayBlocked(blockedReason, where);
    else setBlockedSaid(null);
  }
  // Ein neu geöffnetes Blatt wiederholt nicht, was das vorige angesagt hat.
  const [seenSheetId, setSeenSheetId] = useState(openSheetId);
  if (seenSheetId !== openSheetId) {
    setSeenSheetId(openSheetId);
    setBlockedSaid(null);
  }
  return { blockedSaid, sayBlocked };
}

type OpeningMode = 'say' | 'silent';
// Ob eine Ebene aufging: sonst lief gerade ein Befehl, oder die Verbindung sperrt Befehle.
export type LayerOpening = 'opened' | 'busy' | 'blocked';

// Noch nicht quittiert: Gedruckt würde erst danach. Der Pflicht-Hinweis wartet so lange, das Blatt sagt es
// (`useDetailReprint`).
function dueNotice(
  detail: AddressSheetDetail,
  notice: ReprintNotice | undefined,
): ReprintNotice | undefined {
  return needsAcknowledgement(detail) ? undefined : notice;
}

// Dasselbe aus einem gelesenen Detail, dazu die Adresse, wie der Server sie hält.
function dueNoticeOf(order: OrderDetail): [ReprintNotice | undefined, string | null] {
  return [dueNotice(order, order.reprint_notice), storedAddressLine(order)];
}

// „Ändern“ öffnet im Betreiber-Zugriff keine Befugnis; es bleibt einzeln gesperrt, ein Tipp sagt den Grund.
function useAmendOpener(
  openLayer: (make: () => Layer) => LayerOpening,
  sayBlocked: (text: string, where: BlockedSaid['where']) => void,
) {
  const lock = useWriteLock();
  return useCallback(
    (target: OrderTarget, trigger: HTMLElement, detail: OrderDetail): LayerOpening => {
      if (lock !== null) {
        sayBlocked(lock, 'sheet');
        return 'blocked';
      }
      return openLayer(() => ({ kind: 'amend', detail, ...newLayer(target, trigger) }));
    },
    [openLayer, sayBlocked, lock],
  );
}

export function useOrderCommands(options: OrderCommandsOptions) {
  const {
    lock: running,
    messages,
    isBusy,
    acquire,
    release,
    showBusy,
    showToast,
    showBlocked,
    dropStaleBlocked,
  } = useCommandLock();
  // Im Betreiber-Zugriff ohne diese Befugnis sperrt die Sitzung jeden Befehl, unabhängig von der Verbindung (ADR 0075).
  const inAccess = useInOperatorAccess();
  const blockedReason =
    useWriteLock('orders') ?? commandBlockedReason(options.connection ?? 'online', !inAccess);
  const lock: CommandLock =
    blockedReason === null ? running : { ...running, locked: true, blockedReason };
  const [layer, setLayer] = useState<Layer | null>(null);
  // Bestellung, deren Befehl auf einen anderen Stand des Servers traf.
  const [stale, setStale] = useState<StaleNotice | null>(null);
  const [ackFailure, setAckFailure] = useState<AcknowledgeFailure | null>(null);
  const [sheetReloadKey, setSheetReloadKey] = useState(0);
  const focus = useCommandFocus(layer, options);
  const { focusAfterRef, deferFocusRef, focusAfter, laneFocusRef, requestFocus } = focus;

  const { blockedSaid, sayBlocked } = useBlockedSaid(
    blockedReason,
    layer !== null,
    options.openSheetId,
    dropStaleBlocked,
  );

  // Die Handler lesen Eingaben und Ebene hier, nicht aus dem Rendern, in dem sie entstanden.
  const optionsRef = useRef(options);
  const blockedReasonRef = useRef(blockedReason);
  const layerRef = useRef(layer);
  // Im Layout-Effekt: schon vor dem nächsten Tipp aktuell, auch nach einem Commit außerhalb eines Tipps.
  useLayoutEffect(() => {
    optionsRef.current = options;
    blockedReasonRef.current = blockedReason;
    layerRef.current = layer;
  });
  const openerRefs = { layerRef, setLayer, optionsRef, focusAfterRef };
  const reprintLayer = useReprintOpener(openerRefs, isBusy, running.locked);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Liest die Sperre im Moment des Tipps; true, wenn sie den Befehl verhindert hat.
  const sayIfBlocked = useCallback((): boolean => {
    const reason = blockedReasonRef.current;
    if (reason === null) return false;
    if (layerRef.current !== null) sayBlocked(reason, 'layer');
    else if (optionsRef.current.openSheetId !== null) sayBlocked(reason, 'sheet');
    else showBlocked(reason);
    return true;
  }, [sayBlocked, showBlocked]);

  // Ein neuer Tipp nach einem unklaren Ausgang schickt denselben Schlüssel für dieselbe Bestellung.
  const ackKeyRef = useRef<{ readonly orderId: string; readonly key: string } | null>(null);
  // Ob das offene Blatt einen Fehler beim Quittieren seiner Bestellung gerade selbst zeigen kann.
  const sheetShowsAckRef = useRef(false);
  const onAcknowledgeSlotChange = useCallback((canShow: boolean) => {
    sheetShowsAckRef.current = canShow;
  }, []);

  // Nach Erfolg oder Konflikt: Ebene und Blatt dieser Bestellung zu, Liste neu. Ein Blatt, das
  // inzwischen für eine andere Bestellung offen ist, bleibt offen und behält den Fokus. Sonst Fokus auf
  // „Neu laden" — die auslösende Zeile verschwindet mit dem neuen Stand —, nach einer Zeile in
  // „Quittieren" auf den nächsten Knopf der Spalte.
  const finish = useCallback(
    (orderId: string, origin: CommandOrigin, laneFocus: readonly string[] | null) => {
      const current = optionsRef.current;
      const open = current.openSheetId;
      if (open === orderId) {
        current.closeSheetAfterCommand();
        focusAfter(current.reloadButtonRef.current);
      } else if (open === null) {
        if (origin === 'row') laneFocusRef.current = laneFocus;
        else focusAfter(current.reloadButtonRef.current);
      }
      setLayer((shown) => (shown?.target.id === orderId ? null : shown));
      requestFocus();
      current.reloadAfterCommand();
    },
    [focusAfter, laneFocusRef, requestFocus],
  );

  // Gemeinsamer Ablauf aller Befehle; der Aufrufer sagt nur, wie ein Fehler angezeigt wird. Ergebnis:
  // ob der Befehl abgeschlossen ist (Erfolg oder veralteter Stand), also kein neuer Versuch mehr folgt.
  const runCommand = useCallback(
    async (spec: CommandSpec, laneFocus: readonly string[] | null = null): Promise<boolean> => {
      if (!acquire({ orderId: spec.orderId, command: spec.staleCommand })) return false;
      setLayer((shown) => (shown === null ? null : { ...shown, busy: true, failure: null }));
      let result: OrderCommandResult;
      try {
        result = await spec.call();
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt der Fehler sichtbar.
        result = { status: 'error' };
      } finally {
        release();
      }
      if (!mountedRef.current) return false;
      if (result.status === 'ok') {
        showToast(
          doneOrAlready(spec.doneText, result, spec.alreadyText),
          result.printOutcome === 'already_out',
        );
        finish(spec.orderId, spec.origin, laneFocus);
        return true;
      }
      if (result.status === 'conflict' || result.status === 'not_found') {
        setStale({ command: spec.staleCommand, orderNumber: spec.orderNumber });
        finish(spec.orderId, spec.origin, laneFocus);
        return true;
      }
      if (result.status === 'session_expired') {
        setLayer(null);
        optionsRef.current.onExpired();
        return false;
      }
      spec.onFailure(commandFailureOf(result.status));
      return false;
    },
    [acquire, release, showToast, finish],
  );

  const acknowledge = useCallback(
    async (id: string, orderNumber: string, origin: CommandOrigin) => {
      if (isBusy()) {
        showBusy();
        return;
      }
      if (sayIfBlocked()) return;
      setStale(null);
      setAckFailure(null);
      const previous = ackKeyRef.current;
      const key = previous?.orderId === id ? previous.key : crypto.randomUUID();
      ackKeyRef.current = { orderId: id, key };
      const { api, orders: listed } = optionsRef.current;
      const laneFocus = origin === 'row' ? laterInAckLane(listed, id) : null;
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
            const open = optionsRef.current.openSheetId;
            // Ein Blatt dieser Bestellung, das noch laedt oder einen Fehler zeigt, sagt den Hinweis
            // nicht an; dann gilt er als nicht angesagt und steht nach dem Schliessen als Alarm ueber
            // der Liste.
            const announced = open !== null && (open !== id || sheetShowsAckRef.current);
            setAckFailure({ orderId: id, orderNumber, failure, sheetId: announced ? open : null });
            // Vielleicht ist es doch angekommen: der neue Stand klaert es, der Hinweis folgt ihm.
            if (isUnclearFailure(failure)) {
              if (open === null) laneFocusRef.current = laneFocus;
              if (open === id) setSheetReloadKey((n) => n + 1);
              optionsRef.current.reloadAfterCommand();
            } else {
              // Sicher abgelehnt: der alte Schluessel ist verbraucht, ein neuer Tipp ist ein neuer Befehl.
              ackKeyRef.current = null;
            }
          },
        },
        laneFocus,
      );
      if (settled) ackKeyRef.current = null;
    },
    [isBusy, showBusy, sayIfBlocked, runCommand, laneFocusRef],
  );

  const acknowledgeRow = useCallback(
    (id: string, orderNumber: string) => void acknowledge(id, orderNumber, 'row'),
    [acknowledge],
  );
  const acknowledgeBar = useCallback(
    (id: string, orderNumber: string) => void acknowledge(id, orderNumber, 'bar'),
    [acknowledge],
  );
  const acknowledgeSheet = useCallback(
    (id: string, orderNumber: string) => void acknowledge(id, orderNumber, 'sheet'),
    [acknowledge],
  );

  // Öffnen räumt Hinweis und Quittier-Fehler. Während eines Befehls öffnet nichts: „Bitte warten". Die Rückgabe sagt
  // einem Dialog, der die Ebene ablösen will (Pflicht-Hinweis), ob sie aufging.
  // `silent`: Der Aufrufer sagt „Bitte warten“ selbst (der Pflicht-Hinweis in seiner Region); ein Toast der Seite käme
  // unter ihm doppelt.
  const openLayer = useCallback(
    (make: () => Layer, mode: OpeningMode = 'say'): LayerOpening => {
      if (isBusy()) {
        if (mode === 'say') showBusy();
        return 'busy';
      }
      if (sayIfBlocked()) return 'blocked';
      setStale(null);
      setAckFailure(null);
      setLayer(make());
      return 'opened';
    },
    [isBusy, showBusy, sayIfBlocked],
  );
  const openConfirm = useCallback(
    (target: OrderTarget, trigger: HTMLElement) =>
      openLayer(() => ({ kind: 'confirm', ...newLayer(target, trigger) })),
    [openLayer],
  );
  const openEnd = useCallback(
    (
      endKind: EndKind,
      target: OrderTarget,
      trigger: HTMLElement,
      detail: EndSheetDetail | null = null,
      mode: OpeningMode = 'say',
    ) => openLayer(() => ({ kind: 'end', endKind, detail, ...newLayer(target, trigger) }), mode),
    [openLayer],
  );

  const openAddress = useCallback(
    (target: OrderTarget, trigger: HTMLElement, detail: AddressSheetDetail) =>
      openLayer(() => ({ kind: 'address', detail, ...newLayer(target, trigger) })),
    [openLayer],
  );

  const openAmend = useAmendOpener(openLayer, sayBlocked);

  const openNote = useCallback(
    (target: OrderTarget, trigger: HTMLElement, detail: NoteSheetDetail) =>
      openLayer(() => ({ kind: 'note', detail, ...newLayer(target, trigger) })),
    [openLayer],
  );

  const openTime = useCallback(
    (target: OrderTarget, trigger: HTMLElement) =>
      openLayer(() => ({ kind: 'time', ...newLayer(target, trigger) })),
    [openLayer],
  );

  const closeLayer = useCallback(() => {
    if (isBusy()) {
      showBusy();
      return;
    }
    focusAfterClosing(layerRef.current, optionsRef.current, { focusAfterRef, deferFocusRef });
    setLayer(null);
    requestFocus();
  }, [isBusy, showBusy, focusAfterRef, deferFocusRef, requestFocus]);

  // Die Ebene bleibt bei einem Fehler offen, mit „Erneut versuchen" (gleicher Schluessel); ist der
  // Ausgang unklar, zeigt die neu geladene Liste dahinter den echten Stand.
  const runLayerCommand = useCallback(
    (target: OrderTarget, request: LayerRequest) => {
      if (sayIfBlocked()) return;
      const { api } = optionsRef.current;
      void runCommand({
        call: () => request.call(api),
        orderId: target.id,
        origin: 'layer',
        orderNumber: target.orderNumber,
        doneText: request.doneText,
        alreadyText: alreadyEnded(target),
        staleCommand: 'end',
        onFailure: (failure) => {
          // Der Schlüssel gehört schon einer anderen Aktion: Derselbe scheiterte wieder, der nächste Tipp
          // bekommt einen neuen. Die Meldung bleibt bis dahin stehen.
          const freshKey = failure === 'key_reused' ? { idempotencyKey: crypto.randomUUID() } : {};
          setLayer((shown) =>
            shown === null ? null : { ...shown, ...freshKey, busy: false, failure },
          );
          // Unklar: Der Befehl kann angekommen sein. Liste und Detail lesen neu, damit ein schon erledigter
          // Pflicht-Hinweis nicht nach „Zurück“ wiederkommt.
          if (isUnclearFailure(failure)) {
            optionsRef.current.onCommandUnclear?.();
            optionsRef.current.reloadAfterCommand();
            setSheetReloadKey((n) => n + 1);
          }
        },
      });
    },
    [runCommand, sayIfBlocked],
  );

  // Gespeichert: Nachtrag zu, Detail lädt neu, Fokus auf „Schließen“ (Prototyp) — oder der Pflicht-Hinweis der Antwort.
  const finishAddress = useCallback(
    (shown: AddressLayer, notice?: ReprintNotice, address: string | null = null) => {
      const done = `Adresse von Bestellung ${shown.target.orderNumber} nachgetragen.`;
      focusAfter(detailCloseButton() ?? optionsRef.current.reloadButtonRef.current);
      setLayer(null);
      const opened =
        notice !== undefined && reprintLayer.openReprint(shown.target, notice, address, true, done);
      // Öffnet der Pflicht-Hinweis, sagt er es selbst; ein Toast darunter ginge verloren. Das Ziel gilt dann nicht mehr:
      // Er löst die Ebene ab, ohne dass keine offen wäre.
      if (opened) focusAfter(null);
      else {
        showToast(done);
        requestFocus();
      }
      setSheetReloadKey((n) => n + 1);
      optionsRef.current.reloadAfterCommand();
    },
    [showToast, focusAfter, requestFocus, reprintLayer],
  );

  // Der Schlüssel gehört schon einer anderen Bestellung oder einem anderen Befehl: Das Blatt bleibt offen
  // und sagt es an, gilt für Adresse, Notiz und Zeit gleich.
  const failKeyReused = useCallback(() => {
    setLayer((open) => (open === null ? null : { ...open, busy: false, failure: 'key_reused' }));
    return KEY_REUSED;
  }, []);

  const saveAddress = useCallback(
    async (body: CompleteDeliveryAddressBody): Promise<AddressSaveOutcome> => {
      const shown = layerRef.current;
      if (shown?.kind !== 'address') return NOTHING_LEFT;
      if (isBusy()) {
        showBusy();
        return NOTHING_LEFT;
      }
      if (sayIfBlocked()) return NOTHING_LEFT;
      const { target } = shown;
      if (!acquire({ orderId: target.id, command: 'address' })) return NOTHING_LEFT;
      setLayer((open) => (open === null ? null : { ...open, busy: true, failure: null }));
      const { api } = optionsRef.current;
      let result: CompleteDeliveryAddressOutcome;
      // Bei einem Konflikt zählt, was jetzt gilt; der Befehl bleibt bis dahin gesperrt.
      let current: GetOrderDetailResult | null = null;
      try {
        result = await api.completeDeliveryAddress(target.id, body);
        // Ein fremd vergebener Schlüssel sagt nichts über den Stand der Bestellung: kein Abruf.
        const stale =
          result.status === 'conflict' &&
          result.error !== 'not_open' &&
          result.error !== 'idempotency_key_reused';
        if (stale) current = await api.getOrderDetail(target.id);
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt der Fehler sichtbar.
        result = { status: 'error' };
      } finally {
        release();
      }
      if (!mountedRef.current) return NOTHING_LEFT;
      const stopBusy = () => setLayer((open) => (open === null ? null : { ...open, busy: false }));
      switch (result.status) {
        case 'ok':
          finishAddress(shown, dueNotice(shown.detail, result.reprintNotice));
          return NOTHING_LEFT;
        case 'not_found':
          setStale({ command: 'address', orderNumber: target.orderNumber });
          finish(target.id, 'layer', null);
          return NOTHING_LEFT;
        case 'session_expired':
          setLayer(null);
          optionsRef.current.onExpired();
          return NOTHING_LEFT;
        case 'rejected':
          stopBusy();
          return { kind: 'fields', paths: result.paths };
        case 'conflict': {
          if (result.error === 'idempotency_key_reused') return failKeyReused();
          if (result.error === 'not_open') {
            setStale({ command: 'address', orderNumber: target.orderNumber });
            finish(target.id, 'layer', null);
            return NOTHING_LEFT;
          }
          if (current?.status === 'session_expired') {
            setLayer(null);
            optionsRef.current.onExpired();
            return NOTHING_LEFT;
          }
          if (current?.status === 'ok' && alreadySaved(body, current.order)) {
            finishAddress(shown, ...dueNoticeOf(current.order));
            return NOTHING_LEFT;
          }
          stopBusy();
          setSheetReloadKey((n) => n + 1);
          optionsRef.current.reloadAfterCommand();
          // Nur ein lesbarer Konflikt und eine geschlossene Lücke erlauben „steht schon da“.
          return result.error !== null &&
            current?.status === 'ok' &&
            !current.order.delivery_address_pending
            ? { kind: 'conflict', current: current.order.customer?.address ?? null }
            : { kind: 'unclear_conflict' };
        }
        case 'network':
        case 'timeout':
        case 'forbidden':
        case 'error': {
          const failure = commandFailureOf(result.status);
          setLayer((open) => (open === null ? null : { ...open, busy: false, failure }));
          if (isUnclearFailure(failure)) {
            setSheetReloadKey((n) => n + 1);
            optionsRef.current.reloadAfterCommand();
          }
          return { kind: 'failed', failure };
        }
      }
    },
    [isBusy, showBusy, sayIfBlocked, acquire, release, finish, finishAddress, failKeyReused],
  );

  // Die Ansicht „Ändern“ führt ihren Zettel selbst; hier hängen nur Sperre und Neuladen. `null`: Es ging nichts
  // hinaus (es läuft schon ein Befehl, die Verbindung fehlt, die Ansicht ist zu). Nach einer abgelaufenen
  // Sitzung schließt die Ansicht, ihr Zettel ist flüchtig (ADR 0042).
  const sendAmend = useCallback(
    async (body: AmendOrderBody): Promise<AmendOrderOutcome | null> => {
      const shown = layerRef.current;
      const { amendApi } = optionsRef.current;
      if (shown?.kind !== 'amend' || amendApi === undefined) return null;
      if (isBusy()) {
        showBusy();
        return null;
      }
      if (sayIfBlocked()) return null;
      const { target } = shown;
      if (!acquire({ orderId: target.id, command: 'amend' })) return null;
      let outcome: AmendOrderOutcome;
      try {
        outcome = await amendApi.amendOrder(target.id, body);
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ist der Ausgang offen.
        outcome = { status: 'unclear' };
      } finally {
        release();
      }
      if (!mountedRef.current) return null;
      if (outcome.status === 'session_expired') {
        setLayer(null);
        optionsRef.current.onExpired();
        return outcome;
      }
      // Auch bei einem unklaren Ausgang und wenn die Bestellung inzwischen anders steht: Detail und Liste zeigen
      // so den echten Stand. Eine Ablehnung am Zettel ändert daran nichts.
      if (
        outcome.status !== 'rejected' ||
        outcome.error === 'not_amendable' ||
        outcome.error === 'revision_changed' ||
        outcome.error === 'not_found'
      ) {
        setSheetReloadKey((n) => n + 1);
        optionsRef.current.reloadAfterCommand();
      }
      return outcome;
    },
    [isBusy, showBusy, sayIfBlocked, acquire, release],
  );

  // „Ändern“ gespeichert oder Pflicht-Hinweis gewählt: Detailblatt mit neuem Stand, die Meldung sagt, was geschah.
  const closeLayerSaying = useCloseSaying(showToast, closeLayer);

  const saveNote = useCallback(
    async (body: ChangeOrderNoteBody): Promise<NoteSaveOutcome> => {
      const shown = layerRef.current;
      const { amendApi } = optionsRef.current;
      if (shown?.kind !== 'note' || amendApi === undefined) return NOTHING_LEFT;
      if (isBusy()) {
        showBusy();
        return NOTHING_LEFT;
      }
      if (sayIfBlocked()) return NOTHING_LEFT;
      const { target } = shown;
      if (!acquire({ orderId: target.id, command: 'note' })) return NOTHING_LEFT;
      setLayer((open) => (open === null ? null : { ...open, busy: true, failure: null }));
      let result: ChangeOrderNoteOutcome;
      try {
        result = await amendApi.changeOrderNote(target.id, body);
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt der Fehler sichtbar.
        result = { status: 'error' };
      } finally {
        release();
      }
      if (!mountedRef.current) return NOTHING_LEFT;
      const stopBusy = () => setLayer((open) => (open === null ? null : { ...open, busy: false }));
      switch (result.status) {
        case 'ok':
          showToast(`Notiz von Bestellung ${target.orderNumber} geändert.`);
          focusAfter(detailCloseButton() ?? optionsRef.current.reloadButtonRef.current);
          setLayer(null);
          requestFocus();
          setSheetReloadKey((n) => n + 1);
          optionsRef.current.reloadAfterCommand();
          return NOTHING_LEFT;
        case 'not_found':
          setStale({ command: 'note', orderNumber: target.orderNumber });
          finish(target.id, 'layer', null);
          return NOTHING_LEFT;
        case 'session_expired':
          setLayer(null);
          optionsRef.current.onExpired();
          return NOTHING_LEFT;
        case 'rejected':
          stopBusy();
          return { kind: 'fields' };
        case 'conflict':
          if (result.error === 'idempotency_key_reused') return failKeyReused();
          if (result.error === 'not_amendable') {
            setStale({ command: 'note', orderNumber: target.orderNumber });
            finish(target.id, 'layer', null);
            return NOTHING_LEFT;
          }
          stopBusy();
          setSheetReloadKey((n) => n + 1);
          return { kind: 'mismatch' };
        case 'network':
        case 'timeout':
        case 'forbidden':
        case 'error': {
          const failure = commandFailureOf(result.status);
          setLayer((open) => (open === null ? null : { ...open, busy: false, failure }));
          if (isUnclearFailure(failure)) {
            setSheetReloadKey((n) => n + 1);
            optionsRef.current.reloadAfterCommand();
          }
          return { kind: 'failed', failure };
        }
      }
    },
    [
      isBusy,
      showBusy,
      sayIfBlocked,
      acquire,
      release,
      finish,
      showToast,
      focusAfter,
      requestFocus,
      failKeyReused,
    ],
  );

  // Umstellen: nur die Zeit ändert sich. Das Blatt schließt, Liste und Detail zeigen die neue Fälligkeit.
  const saveTime = useCallback(
    async (body: RescheduleOrderBody): Promise<TimeSaveOutcome> => {
      const shown = layerRef.current;
      const { amendApi } = optionsRef.current;
      if (shown?.kind !== 'time' || amendApi === undefined) return NOTHING_LEFT;
      if (isBusy()) {
        showBusy();
        return NOTHING_LEFT;
      }
      if (sayIfBlocked()) return NOTHING_LEFT;
      const { target, trigger } = shown;
      if (!acquire({ orderId: target.id, command: 'time' })) return NOTHING_LEFT;
      setLayer((open) => (open === null ? null : { ...open, busy: true, failure: null }));
      let result: RescheduleOrderOutcome;
      try {
        result = await amendApi.rescheduleOrder(target.id, body);
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt der Fehler sichtbar.
        result = { status: 'error' };
      } finally {
        release();
      }
      if (!mountedRef.current) return NOTHING_LEFT;
      const stopBusy = () => setLayer((open) => (open === null ? null : { ...open, busy: false }));
      const stale = () => {
        setStale({ command: 'time', orderNumber: target.orderNumber });
        finish(target.id, 'layer', null);
        return NOTHING_LEFT;
      };
      switch (result.status) {
        case 'ok':
          showToast(`Zeit von Bestellung ${target.orderNumber} geändert.`);
          focusAfter(
            trigger.isConnected
              ? trigger
              : (detailCloseButton() ?? optionsRef.current.reloadButtonRef.current),
          );
          setLayer(null);
          requestFocus();
          setSheetReloadKey((n) => n + 1);
          optionsRef.current.reloadAfterCommand();
          return NOTHING_LEFT;
        case 'not_found':
          return stale();
        case 'session_expired':
          setLayer(null);
          optionsRef.current.onExpired();
          return NOTHING_LEFT;
        case 'rejected':
          stopBusy();
          return { kind: 'rejected', error: 'invalid' };
        case 'conflict':
          if (result.error === 'closed' || result.error === 'time_past') {
            stopBusy();
            return { kind: 'rejected', error: result.error };
          }
          if (result.error === 'idempotency_key_reused') return failKeyReused();
          // Beendet, von einem anderen Tag oder ein unlesbarer Konflikt: Der neue Stand klärt es.
          if (result.error === 'replay_mismatch') {
            stopBusy();
            setSheetReloadKey((n) => n + 1);
            return { kind: 'rejected', error: 'invalid' };
          }
          return stale();
        case 'network':
        case 'timeout':
        case 'forbidden':
        case 'error': {
          const failure = commandFailureOf(result.status);
          setLayer((open) => (open === null ? null : { ...open, busy: false, failure }));
          if (isUnclearFailure(failure)) {
            setSheetReloadKey((n) => n + 1);
            optionsRef.current.reloadAfterCommand();
          }
          return { kind: 'failed', failure };
        }
      }
    },
    [
      isBusy,
      showBusy,
      sayIfBlocked,
      acquire,
      release,
      finish,
      showToast,
      focusAfter,
      requestFocus,
      failKeyReused,
    ],
  );

  const confirmAdvance = useCallback(() => {
    const shown = layerRef.current;
    if (shown?.kind !== 'confirm') return;
    runLayerCommand(shown.target, advanceRequest(shown.target, shown.idempotencyKey));
  }, [runLayerCommand]);

  const confirmEnd = useCallback(
    (choice: EndChoice) => {
      const shown = layerRef.current;
      if (shown?.kind !== 'end') return;
      runLayerCommand(shown.target, endRequest(choice, shown.target, shown.idempotencyKey));
    },
    [runLayerCommand],
  );

  return {
    layer,
    stale,
    ackFailure,
    sheetReloadKey,
    lock,
    ...messages,
    blockedSaid,
    sayIfBlocked,
    onAcknowledgeSlotChange,
    openConfirm,
    openEnd,
    openAddress,
    saveAddress,
    openAmend,
    sendAmend,
    closeLayerSaying,
    ...reprintLayer,
    openNote,
    saveNote,
    openTime,
    saveTime,
    closeLayer,
    confirmAdvance,
    confirmEnd,
    acknowledgeRow,
    acknowledgeBar,
    acknowledgeSheet,
  };
}
