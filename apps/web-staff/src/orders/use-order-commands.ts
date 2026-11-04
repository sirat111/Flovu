import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { OpenOrderListItem } from '@fluvo/schemas';
import type { OrderCommandResult, OrdersApi } from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { commandBlockedReason } from '../connectivity/outage-notice';
import type { EndChoice } from './CancelSheet';
import {
  alreadyEnded,
  commandFailureOf,
  isUnclearFailure,
  newLayer,
  type AcknowledgeFailure,
  type BlockedSaid,
  type CommandFailure,
  type CommandLock,
  type CommandOrigin,
  type EndKind,
  type Layer,
  type EndSheetDetail,
  type OrderTarget,
  type StaleCommand,
  type StaleNotice,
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

  const closeLayer = useCallback(() => {
    if (isBusy()) {
      showBusy();
      return;
    }
    focusAfterRef.current = layerRef.current?.trigger ?? null;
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
          setLayer((shown) => (shown === null ? null : { ...shown, busy: false, failure }));
          if (isUnclearFailure(failure)) optionsRef.current.reloadAfterCommand();
        },
      });
    },
    [runCommand, sayIfBlocked],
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
    closeLayer,
    confirmAdvance,
    confirmEnd,
    acknowledgeRow,
    acknowledgeBar,
    acknowledgeSheet,
  };
}
