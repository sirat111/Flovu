import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { flushSync } from 'react-dom';
import type { BusinessDayClosingResponse, ClosingOpenOrder } from '@fluvo/schemas';
import type { CloseDayResult, OwnerClosingApi } from '../api/owner-closing';
import type { OrdersApi } from '../api/orders';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { commandBlockedReason } from '../connectivity/outage-notice';
import { useOutageChanges } from '../connectivity/page-reload';
import { AlertIcon, BackIcon, NoteIcon, OfflineIcon, TickIcon } from '../icons';
import { withoutReload } from '../link-click';
import {
  BlockedLine,
  useBlockedReasonId,
  useWriteLock,
  PageAccessReason,
} from '../operator/write-lock';
import { CancelSheet, type EndChoice } from '../orders/CancelSheet';
import { ConfirmAdvanceDialog } from '../orders/ConfirmAdvanceDialog';
import {
  alreadyEnded,
  commandFailureOf,
  STALE_TEXT,
  type BlockedSaid,
  type CommandFailure,
  type EndKind,
  type OrderTarget,
} from '../orders/end-actions';
import { ORDER_TYPE_LABEL, formatBusinessDay, formatClock } from '../orders/format';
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
import { CloseDaySheet, EndChoiceSheet, type EndChoiceKind } from './ClosingSheets';
import { closingDetail, incompleteTitle } from './incomplete-text';
import {
  IncompleteNote,
  IncompleteNotesRegion,
  incompleteStatusNotes,
} from './IncompleteOrdersNotes';
import { UnclosedEarlierNote } from './UnclosedEarlierNote';
import { LoadOutageNote } from './LoadOutageNote';

const LOAD_SUBJECT = { name: 'Der Tagesabschluss', plural: false, pronoun: 'Er' } as const;

// Seite Tagesabschluss des Inhabers (Prototyp inhaber-tagesabschluss, FA-16 Schritt b, ADR 0033): ein Tor ohne Geld.
// Die eine große Sache ist der Stand des Tages: noch offen, alles beendet oder abgeschlossen. Offene Bestellungen
// beendet der Inhaber hier über die Wege der Annahme (Rückfrage „als … beenden?“, Grund-Blatt), nichts schließt
// automatisch. Abschließen fragt vorher; der Server entscheidet, jede Ablehnung steht als klare Meldung da und der Tag
// wird neu geladen. Ohne Verbindung bleibt der letzte Stand stehen, Befehle sind gesperrt und sagen warum. Nach jedem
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
  | { readonly kind: 'close'; readonly busy: boolean };

interface Notice {
  readonly tone: 'error' | 'info';
  readonly title: string;
  readonly detail?: string;
}

interface Said {
  readonly id: number;
  readonly text: string;
}

const OFFLINE_CLOSE = 'Abschließen geht erst wieder mit Verbindung.';
const DEGRADED_CLOSE = 'Abschließen geht erst wieder, wenn der Server antwortet.';

function targetOf(order: ClosingOpenOrder): OrderTarget {
  return { id: order.id, orderNumber: order.order_number, orderType: order.order_type };
}

function openWord(count: number): string {
  return count === 1 ? 'Noch 1 Bestellung offen' : `Noch ${count} Bestellungen offen`;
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

function closeNoticeOf(result: CloseDayResult, dayLabel: string): Notice | null {
  switch (result.status) {
    case 'closed':
      return result.changed
        ? null
        : { tone: 'info', title: `${dayLabel} war schon abgeschlossen.` };
    case 'not_closable':
      return {
        tone: 'error',
        title: `${openWord(result.openCount)}. Erst beenden, dann abschließen.`,
      };
    case 'forbidden':
      return { tone: 'error', title: 'Das darfst du nicht. Nichts wurde geändert.' };
    case 'rejected':
      return {
        tone: 'error',
        title: 'Etwas ist schiefgelaufen. Nichts wurde geändert. Bitte erneut versuchen.',
      };
    case 'unclear':
      return {
        tone: 'error',
        title: 'Unklar, ob der Tag abgeschlossen ist. Der Stand wird neu geladen.',
      };
    case 'session_expired':
      return null;
  }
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
  const ids = useId();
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
  // Im Betreiber-Zugriff (ADR 0075) sind Abschließen und Beenden gesperrt; der Grund steht an derselben Stelle wie der
  // für eine fehlende Verbindung.
  const writeLock = useWriteLock();
  const blockedReason = writeLock ?? commandBlockedReason(connection);

  const say = useCallback((text: string) => pushSaid(setSaid, text), []);
  const { set: setStanding, note: standingNote } = useStandingNote(headingRef);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  const reload = useCallback(async () => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const { closingApi: api, day: shown, now: clock } = latest.current;
    const result = await api.getClosing(shown);
    if (!mountedRef.current || seq !== loadSeqRef.current) return;
    if (result.status === 'ok') {
      setLoad({ kind: 'ready', closing: result.closing, loadedAt: clock() });
    } else if (result.status === 'session_expired') {
      latest.current.onSessionExpired();
    } else if (result.status === 'not_found') {
      setLoad({ kind: 'not_found' });
    } else {
      setLoad((current) => (current.kind === 'ready' ? current : { kind: 'failed' }));
    }
    // Scheitert das Laden nach einem Befehl, steht der Fokus trotzdem an einem bleibenden Ort.
    if (result.status !== 'ok' && focusAfterLoadRef.current !== null) {
      focusAfterLoadRef.current = null;
      (stateHeadingRef.current ?? headingRef.current)?.focus();
    }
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
      setLayer((current) =>
        current !== null && current.kind !== 'choose' && current.kind !== 'close'
          ? { ...current, busy: true }
          : current,
      );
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
            current !== null && current.kind !== 'choose' && current.kind !== 'close'
              ? { ...current, busy: false, failure }
              : current,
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

  const openCount =
    closing === null ? 0 : Math.max(closing.counts.open, closing.open_orders.length);
  const closeWhy = closeWhyOf(closing, openCount, writeLock ?? (offline ? outageClose : null));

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

  const stateId = `${ids}-state`;
  const openId = `${ids}-open`;
  const whyId = `${ids}-why`;
  const endWhyId = `${ids}-end-why`;
  const closeBy = useBlockedReasonId(closeWhy, whyId);
  const endBy = useBlockedReasonId(blockedReason, endWhyId);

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
                {`Angezeigt ist der Stand von ${formatClock(load.kind === 'ready' ? load.loadedAt.toISOString() : '', timezone)}. ${outageClose}`}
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
        {notice === null ? null : (
          <div
            className={notice.tone === 'error' ? 'note note--error' : 'note note--info'}
            role={notice.tone === 'error' ? 'alert' : 'status'}
          >
            <NoteIcon />
            <div>
              <b>{notice.title}</b>
              {notice.detail === undefined ? null : <span>{notice.detail}</span>}
            </div>
          </div>
        )}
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
          <section className="state state--closed" aria-labelledby={stateId}>
            <svg className="done__wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false">
              <path
                d="M60 92 Q82 70 104 92 T148 92"
                fill="none"
                strokeWidth="6"
                strokeLinecap="round"
              />
              <circle cx="60" cy="92" r="6" />
              <circle cx="104" cy="92" r="6" />
              <circle cx="148" cy="92" r="6" />
            </svg>
            <h2 id={stateId} ref={stateHeadingRef} tabIndex={-1}>
              {`${dayLabel} ist abgeschlossen`}
            </h2>
            <p>
              {`Um ${formatClock(closing.closed.closed_at, timezone)}${closing.closed.closed_by_name === null ? '' : ` von ${closing.closed.closed_by_name}`}. Die Zahlen stehen fest, kein Storno mehr.`}
            </p>
          </section>
        ) : (
          <section
            className={openCount > 0 ? 'state' : 'state state--ready'}
            aria-labelledby={stateId}
          >
            <h2 id={stateId} ref={stateHeadingRef} tabIndex={-1}>
              {openCount > 0 ? <AlertIcon /> : <TickIcon />}
              {openCount > 0 ? openWord(openCount) : 'Alles beendet'}
            </h2>
            <BlockedLine why={closeWhy} id={whyId} />
            <button
              ref={closeButtonRef}
              type="button"
              className="btn btn--primary btn--big"
              aria-disabled={closeWhy === null ? undefined : true}
              aria-describedby={closeBy}
              aria-haspopup="dialog"
              onClick={onCloseTap}
            >
              <TickIcon />
              {`${dayLabel} abschließen`}
            </button>
          </section>
        )}
        {/* Auch an einem abgeschlossenen Tag: Eine danach angelegte Bestellung steht hier und wird hier beendet. */}
        {closing !== null && closing.open_orders.length > 0 ? (
          <section className="panel" aria-labelledby={openId}>
            <h2 id={openId}>Noch offen</h2>
            {closing.open_orders_truncated ? (
              <p className="panel__hint">
                Es sind mehr offen, als hier stehen. Erst diese beenden.
              </p>
            ) : null}
            <BlockedLine why={blockedReason} id={endWhyId} />
            <ul className="open">
              {closing.open_orders.map((order) => (
                <li key={order.id}>
                  <span className="open__no">{order.order_number}</span>
                  <span className="open__who">
                    <b>{order.contact_name ?? 'Gast ohne Namen'}</b>
                    <span>
                      {`${ORDER_TYPE_LABEL[order.order_type]} · ${formatClock(order.received_at, timezone)}`}
                      {markedIds.has(order.id) ? (
                        <>
                          {' · '}
                          <span className="open__mark">unvollständig gespeichert</span>
                        </>
                      ) : null}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn--primary"
                    data-end-order=""
                    aria-haspopup="dialog"
                    aria-disabled={blockedReason === null ? undefined : true}
                    aria-describedby={endBy}
                    onClick={(event) => onEndTap(order, event)}
                  >
                    Beenden
                    <span className="visually-hidden">{`: Bestellung ${order.order_number}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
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
        <ConfirmAdvanceDialog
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
        <CancelSheet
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
