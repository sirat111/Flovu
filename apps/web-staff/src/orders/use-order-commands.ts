import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type {
  AmendOrderBody,
  ChangeOrderNoteBody,
  CompleteDeliveryAddressBody,
  OpenOrderListItem,
  OrderDetail,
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
import { advanceRequest, endRequest, type LayerRequest } from './layer-requests';
import { laterInAckLane } from './needs-ack';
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
  readonly doneText: string;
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
}

const NOTHING_LEFT = { kind: 'done' } as const satisfies AddressSaveOutcome &
  NoteSaveOutcome &
  TimeSaveOutcome;

// „Schließen“ im Detailblatt: bleibender Fokus-Ort, wenn der auslösende Knopf mit dem neuen Stand wegfällt.
function detailCloseButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-detail-close]');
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

export function useOrderCommands(options: OrderCommandsOptions) {
  const {
    lock: running,
    toast,
    isBusy,
    acquire,
    release,
    showBusy,
    showToast,
    showBlocked,
    dropStaleBlocked,
    dismissToast,
  } = useCommandLock();
  const blockedReason = commandBlockedReason(options.connection ?? 'online');
  const lock: CommandLock =
    blockedReason === null ? running : { ...running, locked: true, blockedReason };
  const [layer, setLayer] = useState<Layer | null>(null);
  // Bestellung, deren Befehl auf einen anderen Stand des Servers traf.
  const [stale, setStale] = useState<StaleNotice | null>(null);
  const [ackFailure, setAckFailure] = useState<AcknowledgeFailure | null>(null);
  const [sheetReloadKey, setSheetReloadKey] = useState(0);
  const { focusAfterRef, laneFocusRef, requestFocus } = useCommandFocus(layer, options);

  const [blockedSaid, setBlockedSaid] = useState<BlockedSaid | null>(null);
  const sayBlocked = useCallback((text: string, where: BlockedSaid['where']) => {
    setBlockedSaid((last) => ({ text, where, id: (last?.id ?? 0) + 1 }));
  }, []);
  // Beim Zeichnen statt im Effekt: Toast und Ansage wechseln im selben Bild wie die Knöpfe. Ein schon beim
  // Öffnen geltender Grund steht sichtbar da und wird nicht angesagt.
  const [seenReason, setSeenReason] = useState(blockedReason);
  if (seenReason !== blockedReason) {
    setSeenReason(blockedReason);
    dropStaleBlocked(blockedReason);
    const where = layer !== null ? 'layer' : options.openSheetId !== null ? 'sheet' : null;
    if (blockedReason !== null && where !== null) sayBlocked(blockedReason, where);
    else setBlockedSaid(null);
  }
  // Ein neu geöffnetes Blatt wiederholt nicht, was das vorige angesagt hat.
  const [seenSheetId, setSeenSheetId] = useState(options.openSheetId);
  if (seenSheetId !== options.openSheetId) {
    setSeenSheetId(options.openSheetId);
    setBlockedSaid(null);
  }

  // Die Handler lesen Eingaben und Ebene hier, nicht aus dem Rendern, in dem sie entstanden.
  const optionsRef = useRef(options);
  const layerRef = useRef(layer);
  // Im Layout-Effekt: schon vor dem nächsten Tipp aktuell, auch nach einem Commit außerhalb eines Tipps.
  useLayoutEffect(() => {
    optionsRef.current = options;
    layerRef.current = layer;
  });
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Liest die Verbindung im Moment des Tipps; true, wenn sie den Befehl verhindert hat.
  const sayIfBlocked = useCallback((): boolean => {
    const reason = commandBlockedReason(optionsRef.current.connection ?? 'online');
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
        focusAfterRef.current = current.reloadButtonRef.current;
      } else if (open === null) {
        if (origin === 'row') laneFocusRef.current = laneFocus;
        else focusAfterRef.current = current.reloadButtonRef.current;
      }
      setLayer((shown) => (shown?.target.id === orderId ? null : shown));
      requestFocus();
      current.reloadAfterCommand();
    },
    [focusAfterRef, laneFocusRef, requestFocus],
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
        showToast(result.changed ? spec.doneText : spec.alreadyText);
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

  // Öffnen räumt Hinweis und Quittier-Fehler. Während eines Befehls öffnet nichts: „Bitte warten".
  const openLayer = useCallback(
    (make: () => Layer) => {
      if (isBusy()) {
        showBusy();
        return;
      }
      if (sayIfBlocked()) return;
      setStale(null);
      setAckFailure(null);
      setLayer(make());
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
    ) => openLayer(() => ({ kind: 'end', endKind, detail, ...newLayer(target, trigger) })),
    [openLayer],
  );

  const openAddress = useCallback(
    (target: OrderTarget, trigger: HTMLElement, detail: AddressSheetDetail) =>
      openLayer(() => ({ kind: 'address', detail, ...newLayer(target, trigger) })),
    [openLayer],
  );

  const openAmend = useCallback(
    (target: OrderTarget, trigger: HTMLElement, detail: OrderDetail) =>
      openLayer(() => ({ kind: 'amend', detail, ...newLayer(target, trigger) })),
    [openLayer],
  );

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
    const trigger = layerRef.current?.trigger ?? null;
    // Ohne Detailblatt (Zurück-Taste) bleibt „Neu laden“; die Zeile ist in diesem Moment noch inert.
    focusAfterRef.current =
      trigger?.isConnected === true
        ? trigger
        : (detailCloseButton() ?? optionsRef.current.reloadButtonRef.current);
    setLayer(null);
    requestFocus();
  }, [isBusy, showBusy, focusAfterRef, requestFocus]);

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
          if (isUnclearFailure(failure)) optionsRef.current.reloadAfterCommand();
        },
      });
    },
    [runCommand, sayIfBlocked],
  );

  // Gespeichert: nur das Nachtrag-Blatt schließt, das Detailblatt lädt neu und zeigt die Adresse. Der Knopf,
  // der das Blatt öffnete, verschwindet damit; der Fokus geht auf „Schließen“ (Prototyp).
  const finishAddress = useCallback(
    (orderNumber: string) => {
      showToast(`Adresse von Bestellung ${orderNumber} nachgetragen.`);
      focusAfterRef.current = detailCloseButton() ?? optionsRef.current.reloadButtonRef.current;
      setLayer(null);
      requestFocus();
      setSheetReloadKey((n) => n + 1);
      optionsRef.current.reloadAfterCommand();
    },
    [showToast, focusAfterRef, requestFocus],
  );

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
      const keyReused = (): AddressSaveOutcome => {
        setLayer((open) =>
          open === null ? null : { ...open, busy: false, failure: 'key_reused' },
        );
        return { kind: 'failed', failure: 'key_reused' };
      };
      switch (result.status) {
        case 'ok':
          finishAddress(target.orderNumber);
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
          if (result.error === 'idempotency_key_reused') return keyReused();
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
            finishAddress(target.orderNumber);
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
    [isBusy, showBusy, sayIfBlocked, acquire, release, finish, finishAddress],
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

  // Fertig mit der Ansicht „Ändern“, gespeichert: Das Detailblatt steht wieder da, mit dem neuen Stand.
  const finishAmend = useCallback(
    (orderNumber: string) => {
      showToast(`Bestellung ${orderNumber} geändert.`);
      closeLayer();
    },
    [showToast, closeLayer],
  );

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
          focusAfterRef.current = detailCloseButton() ?? optionsRef.current.reloadButtonRef.current;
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
          if (result.error === 'idempotency_key_reused') {
            setLayer((open) =>
              open === null ? null : { ...open, busy: false, failure: 'key_reused' },
            );
            return { kind: 'failed', failure: 'key_reused' };
          }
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
      focusAfterRef,
      requestFocus,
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
          focusAfterRef.current = trigger.isConnected
            ? trigger
            : (detailCloseButton() ?? optionsRef.current.reloadButtonRef.current);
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
          if (result.error === 'idempotency_key_reused') {
            setLayer((open) =>
              open === null ? null : { ...open, busy: false, failure: 'key_reused' },
            );
            return { kind: 'failed', failure: 'key_reused' };
          }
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
      focusAfterRef,
      requestFocus,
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
    toast,
    dismissToast,
    blockedSaid,
    sayIfBlocked,
    onAcknowledgeSlotChange,
    openConfirm,
    openEnd,
    openAddress,
    saveAddress,
    openAmend,
    sendAmend,
    finishAmend,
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
