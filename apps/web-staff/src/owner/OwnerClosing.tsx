import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import type { BusinessDayClosingResponse, ClosingOpenOrder, ReopenReason } from '@fluvo/schemas';
import type { OwnerClosingApi } from '../api/owner-closing';
import type { OrdersApi } from '../api/orders';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { commandBlockedReason } from '../connectivity/outage-notice';
import { useOutageChanges } from '../connectivity/page-reload';
import { BackIcon, OfflineIcon } from '../icons';
import { withoutReload } from '../link-click';
import { useWriteLock, PageAccessReason } from '../operator/write-lock';
import type { EndChoice } from '../orders/CancelSheet';
import {
  alreadyEnded,
  commandFailureOf,
  STALE_TEXT,
  type BlockedSaid,
  type CommandFailure,
  type EndKind,
  type OrderTarget,
} from '../orders/end-actions';
import { formatBusinessDay, formatClock } from '../orders/format';
import {
  advanceRequest,
  doneOrAlready,
  endRequest,
  type LayerRequest,
} from '../orders/layer-requests';
import { useStandingNote } from '../orders/StandingNote';
import { Toast } from '../orders/Toast';
import { pushSaid } from './said';
import { pathForOwnerClosing, pathForOwnerView } from '../view-url';
import { ClosingFigures } from './ClosingFigures';
import { ClosingOpenOrders } from './ClosingOpenOrders';
import {
  CloseDaySheet,
  EndChoiceSheet,
  EndConfirmDialog,
  EndReasonSheet,
  type EndChoiceKind,
} from './ClosingSheets';
import { ClosedDayState, OpenDayState } from './ClosingState';
import { ClosingNotice } from './ClosingNotice';
import { closeNoticeOf, dayOpenIn, reopenNoticeOf, type Notice } from './closing-notices';
import { closingDetail, incompleteTitle } from './incomplete-text';
import {
  IncompleteNote,
  IncompleteNotesRegion,
  incompleteStatusNotes,
} from './IncompleteOrdersNotes';
import { UnclosedEarlierNote } from './UnclosedEarlierNote';
import { LoadOutageNote } from './LoadOutageNote';
import { ReopenDaySheet } from './ReopenDaySheet';
import { stillOpenUntil } from './still-open';

const LOAD_SUBJECT = { name: 'Der Tagesabschluss', plural: false, pronoun: 'Er' } as const;

// Seite Tagesabschluss des Inhabers (Prototyp inhaber-tagesabschluss, FA-16 Schritt b, ADR 0033): ein Tor ohne Geld.
// Die eine große Sache ist der Stand des Tages: noch offen, alles beendet oder abgeschlossen. Offene Bestellungen
// beendet der Inhaber hier über die Wege der Annahme (Rückfrage „als … beenden?“, Grund-Blatt), nichts schließt
// automatisch. Abschließen und Wieder-Öffnen (ADR 0082) fragen vorher; der Server entscheidet, jede Ablehnung steht als
// klare Meldung da und der Tag wird neu geladen. Ohne Verbindung bleibt der letzte Stand stehen, Befehle sind gesperrt und sagen warum. Nach jedem
// Befehl wird neu geladen; der neueste Abruf gewinnt.

export interface OwnerClosingProps {
  readonly closingApi: OwnerClosingApi;
  readonly ordersApi: OrdersApi;
  // `null`: der laufende Geschäftstag.
  readonly day: string | null;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „Stand von“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  readonly onShowDay: (day: string | null) => void;
  readonly onShowOverview: () => void;
  readonly onSessionExpired: () => void;
  readonly onSheetChange: (open: boolean) => void;
}

type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'not_found' }
  | {
      readonly kind: 'ready';
      readonly closing: BusinessDayClosingResponse;
      readonly loadedAt: Date;
    };

interface CommandLayer {
  readonly target: OrderTarget;
  readonly busy: boolean;
  readonly failure: CommandFailure | null;
  // Je Ebene ein Schlüssel: ein neuer Versuch nach einem Verbindungsfehler wirkt nicht doppelt.
  readonly key: string;
}

type Layer =
  | { readonly kind: 'choose'; readonly order: ClosingOpenOrder }
  | (CommandLayer & { readonly kind: 'confirm' })
  | (CommandLayer & { readonly kind: 'end'; readonly endKind: EndKind })
  | { readonly kind: 'close'; readonly busy: boolean }
  // Geöffnet wird der Abschluss, der beim Tippen dastand, auch wenn die Seite darunter neu lädt.
  | {
      readonly kind: 'reopen';
      readonly busy: boolean;
      readonly closingId: string;
      readonly businessDate: string;
    };

// Die Ebenen, die eine Bestellung beenden.
type EndLayer = Extract<Layer, CommandLayer>;

function isEndLayer(layer: Layer | null): layer is EndLayer {
  return layer?.kind === 'confirm' || layer?.kind === 'end';
}

interface Said {
  readonly id: number;
  readonly text: string;
}

const OFFLINE_CLOSE = 'Abschließen geht erst wieder mit Verbindung.';
const DEGRADED_CLOSE = 'Abschließen geht erst wieder, wenn der Server antwortet.';
const OFFLINE_REOPEN = 'Öffnen geht erst wieder mit Verbindung.';
const DEGRADED_REOPEN = 'Öffnen geht erst wieder, wenn der Server antwortet.';

function targetOf(order: ClosingOpenOrder): OrderTarget {
  return { id: order.id, orderNumber: order.order_number, orderType: order.order_type };
}

// Warum der Tag nicht abgeschlossen werden kann; `null`: Es geht. Der Betreiber-Zugriff (ADR 0075) und eine fehlende
// Verbindung sperren vor allem anderen, ein abgeschlossener Tag braucht keinen Grund.
function closeWhyOf(
  closing: BusinessDayClosingResponse | null,
  openCount: number,
  lock: string | null,
): string | null {
  if (closing === null || closing.closed !== null) return null;
  if (lock !== null) return lock;
  if (openCount === 0) return null;
  return openCount === 1
    ? 'Erst die offene Bestellung unten beenden.'
    : `Erst die ${openCount} offenen Bestellungen unten beenden.`;
}

export function OwnerClosing({
  closingApi,
  ordersApi,
  day,
  connection,
  timezone,
  now = () => new Date(),
  onShowDay,
  onShowOverview,
  onSessionExpired,
  onSheetChange,
}: OwnerClosingProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stateHeadingRef = useRef<HTMLHeadingElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [layer, setLayer] = useState<Layer | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [toast, setToast] = useState<Said | null>(null);
  const [blockedSaid, setBlockedSaid] = useState<BlockedSaid | null>(null);
  // Wohin der Fokus nach dem nächsten Laden geht: zur nächsten offenen Bestellung oder auf den Stand.
  const focusAfterLoadRef = useRef<'next' | 'state' | null>(null);
  // Auslöser der offenen Ebene; „Zurück“ führt dorthin.
  const triggerRef = useRef<HTMLElement | null>(null);
  const busyRef = useRef(false);
  const loadSeqRef = useRef(0);
  // Der gezeigte Stand ist überholt, weil der Tag gerade geöffnet wurde: Lädt der neue nicht, bleibt der alte nicht stehen.
  const outdatedRef = useRef(false);
  const mountedRef = useRef(true);
  const latest = useRef({ closingApi, ordersApi, day, now, connection, onSessionExpired });
  useLayoutEffect(() => {
    latest.current = { closingApi, ordersApi, day, now, connection, onSessionExpired };
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const { backCount } = useOutageChanges(connection);
  const offline = isOffline(connection);
  const outageClose = connection === 'degraded' ? DEGRADED_CLOSE : OFFLINE_CLOSE;
  const outageReopen = connection === 'degraded' ? DEGRADED_REOPEN : OFFLINE_REOPEN;
  // Im Betreiber-Zugriff (ADR 0075) sind Abschließen und Beenden gesperrt; der Grund steht an derselben Stelle wie der
  // für eine fehlende Verbindung.
  const writeLock = useWriteLock();
  const blockedReason = writeLock ?? commandBlockedReason(connection);

  const say = useCallback((text: string) => pushSaid(setSaid, text), []);
  const { set: setStanding, note: standingNote } = useStandingNote(headingRef);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen, solange er nicht überholt ist. Liefert den neuen
  // Stand, `null`: nicht geladen.
  const reload = useCallback(async (): Promise<BusinessDayClosingResponse | null> => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const { closingApi: api, day: shown, now: clock } = latest.current;
    const result = await api.getClosing(shown);
    if (!mountedRef.current || seq !== loadSeqRef.current) return null;
    const outdated = outdatedRef.current;
    if (result.status === 'ok') {
      outdatedRef.current = false;
      setLoad({ kind: 'ready', closing: result.closing, loadedAt: clock() });
    } else if (result.status === 'session_expired') {
      latest.current.onSessionExpired();
    } else if (result.status === 'not_found') {
      setLoad({ kind: 'not_found' });
    } else {
      setLoad((current) => (current.kind === 'ready' && !outdated ? current : { kind: 'failed' }));
    }
    // Scheitert das Laden nach einem Befehl, steht der Fokus trotzdem an einem bleibenden Ort.
    if (result.status !== 'ok' && focusAfterLoadRef.current !== null) {
      focusAfterLoadRef.current = null;
      ((outdated ? null : stateHeadingRef.current) ?? headingRef.current)?.focus();
    }
    return result.status === 'ok' ? result.closing : null;
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Beim Öffnen und bei jeder Rückkehr nach online: Der Stand kann veraltet sein.
  useEffect(() => {
    void reload();
  }, [backCount, reload]);

  useEffect(() => {
    onSheetChange(layer !== null);
  }, [layer, onSheetChange]);
  useEffect(() => () => onSheetChange(false), [onSheetChange]);

  useEffect(() => {
    const target = focusAfterLoadRef.current;
    if (load.kind !== 'ready' || target === null) return;
    focusAfterLoadRef.current = null;
    const next =
      target === 'next'
        ? (mainRef.current?.querySelector<HTMLElement>('[data-end-order]') ??
          closeButtonRef.current)
        : null;
    (next ?? stateHeadingRef.current)?.focus();
  }, [load]);

  const closing = load.kind === 'ready' ? load.closing : null;
  const shownDay = closing?.business_date ?? day;
  const dayLabel = shownDay === null ? 'Heute' : formatBusinessDay(shownDay);

  // „Zurück“: Ebene zu, Fokus auf den Auslöser. `flushSync`, damit die Seite nicht mehr inert ist, wenn er kommt.
  const closeLayer = useCallback(() => {
    const trigger = triggerRef.current;
    triggerRef.current = null;
    flushSync(() => {
      setLayer(null);
      setBlockedSaid(null);
    });
    if (trigger?.isConnected === true) trigger.focus();
    else stateHeadingRef.current?.focus();
  }, []);

  // Nach einem Befehl: Ebene zu; den Fokus setzt das folgende Laden (siehe oben).
  const endLayer = useCallback((focus: 'next' | 'state') => {
    triggerRef.current = null;
    focusAfterLoadRef.current = focus;
    setLayer(null);
    setBlockedSaid(null);
  }, []);

  const runEnd = useCallback(
    async (request: LayerRequest, target: OrderTarget) => {
      if (busyRef.current) return;
      if (commandBlockedReason(latest.current.connection) !== null) return;
      busyRef.current = true;
      setLayer((current) => (isEndLayer(current) ? { ...current, busy: true } : current));
      const result = await request.call(latest.current.ordersApi);
      busyRef.current = false;
      if (!mountedRef.current) return;
      switch (result.status) {
        case 'ok': {
          const text = doneOrAlready(request.doneText, result, alreadyEnded(target));
          endLayer('next');
          setNotice(null);
          // Verlangt eine Handlung (der Küche Bescheid sagen): eigene Zeile, bis sie geschlossen wird; sie sagt sich an.
          const stays = result.printOutcome === 'already_out';
          pushSaid(stays ? setStanding : setToast, text);
          if (!stays) say(text);
          break;
        }
        case 'conflict':
        case 'not_found':
          endLayer('state');
          setNotice({
            tone: 'error',
            title: `Bestellung ${target.orderNumber} ${STALE_TEXT.end.title}`,
            detail: STALE_TEXT.end.detail,
          });
          break;
        case 'session_expired':
          latest.current.onSessionExpired();
          return;
        default: {
          const failure = commandFailureOf(result.status);
          setLayer((current) =>
            isEndLayer(current) ? { ...current, busy: false, failure } : current,
          );
        }
      }
      void reload();
    },
    [endLayer, reload, say, setStanding],
  );

  const runClose = useCallback(async () => {
    const shown = load.kind === 'ready' ? load.closing.business_date : null;
    if (busyRef.current || shown === null) return;
    // Wie beim Beenden: ohne gesicherte Verbindung geht nichts hinaus, auch wenn ein Tipp die Sperre überholt.
    if (commandBlockedReason(latest.current.connection) !== null) return;
    busyRef.current = true;
    setLayer({ kind: 'close', busy: true });
    const result = await latest.current.closingApi.closeDay(shown);
    busyRef.current = false;
    if (!mountedRef.current) return;
    if (result.status === 'session_expired') {
      latest.current.onSessionExpired();
      return;
    }
    const label = formatBusinessDay(shown);
    setNotice(closeNoticeOf(result, label));
    endLayer('state');
    if (result.status === 'closed' && result.changed) say(`${label} ist abgeschlossen.`);
    void reload();
  }, [endLayer, load, reload, say]);

  // Erst der neu geladene Stand, dann die Meldung: Sie sagt nie etwas anderes als die Seite darunter.
  const runReopen = useCallback(
    async (asked: Extract<Layer, { readonly kind: 'reopen' }>, reason: ReopenReason) => {
      if (busyRef.current || commandBlockedReason(latest.current.connection) !== null) return;
      busyRef.current = true;
      setLayer({ ...asked, busy: true });
      const result = await latest.current.closingApi.reopenDay(asked.closingId, reason);
      busyRef.current = false;
      if (!mountedRef.current) return;
      if (result.status === 'session_expired') {
        latest.current.onSessionExpired();
        return;
      }
      outdatedRef.current = result.status === 'reopened';
      endLayer('state');
      const loaded = await reload();
      if (!mountedRef.current) return;
      const label = formatBusinessDay(asked.businessDate);
      setNotice(reopenNoticeOf(result, label, dayOpenIn(loaded, asked.businessDate)));
    },
    [endLayer, reload],
  );

  const openCount =
    closing === null ? 0 : Math.max(closing.counts.open, closing.open_orders.length);
  const closeWhy = closeWhyOf(closing, openCount, writeLock ?? (offline ? outageClose : null));
  const reopenWhy = writeLock ?? (offline ? outageReopen : null);

  // Der Grund eines gesperrten Knopfs: angesagt und sichtbar als Meldung, die Vorleser nicht noch einmal lesen.
  const sayBlocked = (why: string) => {
    say(why);
    pushSaid(setToast, why);
  };

  const onCloseTap = (event: MouseEvent<HTMLButtonElement>) => {
    if (closeWhy !== null) return sayBlocked(closeWhy);
    triggerRef.current = event.currentTarget;
    setNotice(null);
    setLayer({ kind: 'close', busy: false });
  };

  const onReopenTap = (event: MouseEvent<HTMLButtonElement>) => {
    if (reopenWhy !== null) return sayBlocked(reopenWhy);
    if (closing === null || closing.closed === null) return;
    triggerRef.current = event.currentTarget;
    setNotice(null);
    setLayer({
      kind: 'reopen',
      busy: false,
      closingId: closing.closed.closing_id,
      businessDate: closing.business_date,
    });
  };

  const onEndTap = (order: ClosingOpenOrder, event: MouseEvent<HTMLButtonElement>) => {
    if (blockedReason !== null) return sayBlocked(blockedReason);
    triggerRef.current = event.currentTarget;
    setLayer({ kind: 'choose', order });
  };

  const onChoose = (order: ClosingOpenOrder, kind: EndChoiceKind) => {
    const base = {
      target: targetOf(order),
      busy: false,
      failure: null,
      key: crypto.randomUUID(),
    };
    setLayer(
      kind === 'done' ? { ...base, kind: 'confirm' } : { ...base, kind: 'end', endKind: kind },
    );
  };

  const sayBlockedInLayer = () => {
    if (blockedReason === null) return;
    setBlockedSaid((last) => ({ text: blockedReason, where: 'layer', id: (last?.id ?? 0) + 1 }));
    pushSaid(setToast, blockedReason);
  };

  // Unvollständig gespeicherte Bestellungen (ADR 0041, Ergänzung 2026-11-10): Eine offene steht gekennzeichnet in der
  // Liste und wird dort beendet; jede andere (schon beendet, oder offen, aber nicht in der Liste) steht oben als
  // eigener Hinweis. Nur Nummern.
  const incomplete = closing?.incomplete ?? null;
  const incompleteOrders = incomplete?.orders ?? [];
  const listedIds = new Set(closing?.open_orders.map((order) => order.id) ?? []);
  const markedIds = new Set(
    incompleteOrders.filter((item) => item.open && listedIds.has(item.id)).map((item) => item.id),
  );
  const unlisted = incompleteOrders.filter((item) => !markedIds.has(item.id));

  return (
    <div className="owner-page owner-closing">
      <main className="page" ref={mainRef} inert={layer !== null}>
        <div className="page__title">
          <a
            className="btn page__back"
            href={pathForOwnerView('overview')}
            onClick={withoutReload(onShowOverview)}
          >
            <BackIcon />
            Übersicht
          </a>
          <h1 ref={headingRef} tabIndex={-1}>
            {shownDay === null ? 'Tagesabschluss' : `Tagesabschluss ${dayLabel}`}
          </h1>
          {closing === null ? null : (
            <p className="page__sub">{closing.is_today ? 'Laufender Geschäftstag' : 'Vortag'}</p>
          )}
        </div>
        <PageAccessReason detail="Den Tagesabschluss kannst du ansehen, aber nicht ändern." />
        {standingNote}
        {offline && closing !== null ? (
          <div className="note note--error" role="status">
            <OfflineIcon />
            <div>
              <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
              <span>
                {`Angezeigt ist der Stand von ${formatClock(load.kind === 'ready' ? load.loadedAt.toISOString() : '', timezone)}. ${closing.closed === null ? outageClose : outageReopen}`}
              </span>
            </div>
          </div>
        ) : null}
        {closing?.is_today === true && closing.unclosed_earlier !== null ? (
          <UnclosedEarlierNote unclosed={closing.unclosed_earlier} onShowDay={onShowDay} />
        ) : null}
        {incomplete === null ? null : (
          <IncompleteNotesRegion>
            {[
              ...incompleteStatusNotes(incomplete, null),
              ...unlisted.map((item) => (
                <IncompleteNote
                  key={item.id}
                  title={incompleteTitle([item.order_number])}
                  detail={closingDetail(item, closing?.open_orders_truncated ?? false)}
                  tone={item.open ? 'warning' : 'info'}
                />
              )),
            ]}
          </IncompleteNotesRegion>
        )}
        <ClosingNotice notice={notice} />
        {load.kind === 'loading' ? (
          <p className="panel__hint" role="status">
            Einen Moment…
          </p>
        ) : null}
        {load.kind === 'failed' ? (
          offline ? (
            <LoadOutageNote subject={LOAD_SUBJECT} connection={connection} />
          ) : (
            <section className="panel">
              <p role="status">Der Tagesabschluss lädt gerade nicht.</p>
              <div>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    focusAfterLoadRef.current = 'state';
                    void reload();
                  }}
                >
                  Erneut versuchen
                </button>
              </div>
            </section>
          )
        ) : null}
        {load.kind === 'not_found' ? (
          <section className="panel">
            <p>Diesen Geschäftstag gibt es noch nicht.</p>
          </section>
        ) : null}
        {closing === null ? null : closing.closed !== null ? (
          <ClosedDayState
            closed={closing.closed}
            isToday={closing.is_today}
            dayLabel={dayLabel}
            timezone={timezone}
            why={reopenWhy}
            headingRef={stateHeadingRef}
            onReopenTap={onReopenTap}
          />
        ) : (
          <OpenDayState
            openCount={openCount}
            dayLabel={dayLabel}
            why={closeWhy}
            headingRef={stateHeadingRef}
            closeButtonRef={closeButtonRef}
            onCloseTap={onCloseTap}
          />
        )}
        {/* Auch an einem abgeschlossenen Tag: Eine danach angelegte Bestellung steht hier und wird hier beendet. */}
        {closing !== null && closing.open_orders.length > 0 ? (
          <ClosingOpenOrders
            orders={closing.open_orders}
            truncated={closing.open_orders_truncated}
            markedIds={markedIds}
            timezone={timezone}
            why={blockedReason}
            onEndTap={onEndTap}
          />
        ) : null}
        {closing === null ? null : <ClosingFigures closing={closing} />}
        {(closing !== null && !closing.is_today) || load.kind === 'not_found' ? (
          <div>
            <a
              className="btn"
              href={pathForOwnerClosing(null)}
              onClick={withoutReload(() => onShowDay(null))}
            >
              Zurück zu heute
            </a>
          </div>
        ) : null}
      </main>
      {layer?.kind === 'choose' ? (
        <EndChoiceSheet
          order={layer.order}
          timezone={timezone}
          onChoose={(kind) => onChoose(layer.order, kind)}
          onBack={closeLayer}
        />
      ) : null}
      {layer?.kind === 'confirm' ? (
        <EndConfirmDialog
          target={layer.target}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={blockedReason}
          blockedSaid={blockedSaid}
          onConfirm={() => {
            if (blockedReason !== null) {
              sayBlockedInLayer();
              return;
            }
            void runEnd(advanceRequest(layer.target, layer.key), layer.target);
          }}
          onCancel={closeLayer}
        />
      ) : null}
      {layer?.kind === 'end' ? (
        <EndReasonSheet
          kind={layer.endKind}
          target={layer.target}
          detail={null}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={blockedReason}
          blockedSaid={blockedSaid}
          onBlockedTap={sayBlockedInLayer}
          onBack={closeLayer}
          onConfirm={(choice: EndChoice) =>
            void runEnd(endRequest(choice, layer.target, layer.key), layer.target)
          }
        />
      ) : null}
      {layer?.kind === 'close' ? (
        <CloseDaySheet
          dayLabel={dayLabel}
          isToday={closing?.is_today === true}
          openUntil={
            load.kind === 'ready'
              ? stillOpenUntil(load.closing.open_until, load.loadedAt, now(), timezone)
              : null
          }
          busy={layer.busy}
          blockedReason={offline ? outageClose : null}
          onConfirm={() => {
            if (closeWhy !== null) {
              setBlockedSaid(null);
              sayBlocked(closeWhy);
              return;
            }
            void runClose();
          }}
          onBack={() => {
            if (!layer.busy) closeLayer();
          }}
        />
      ) : null}
      {layer?.kind === 'reopen' ? (
        <ReopenDaySheet
          dayLabel={formatBusinessDay(layer.businessDate)}
          busy={layer.busy}
          blockedReason={reopenWhy}
          onBlocked={sayBlocked}
          onConfirm={(reason) => void runReopen(layer, reason)}
          onBack={() => {
            if (!layer.busy) closeLayer();
          }}
        />
      ) : null}
      <p className="visually-hidden" role="status">
        {said === null ? null : <span key={said.id}>{said.text}</span>}
      </p>
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />
        </div>
      )}
    </div>
  );
}
