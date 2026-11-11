import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { OwnerOrderView } from '@fluvo/schemas';
import type { OwnerOrderApi } from '../api/owner-order';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import { BackIcon, NoteIcon, OfflineIcon } from '../icons';
import { withoutReload } from '../link-click';
import { DetailContent } from '../orders/detail-content';
import { formatBusinessDay, formatClock } from '../orders/format';
import { HistoryList } from '../today/HistoryList';
import { pathForOwnerView } from '../view-url';
import { ownerOrderWho } from './owner-log-text';
import './owner.css';

// Lese-Ansicht einer Bestellung aus dem Protokoll (Prototyp inhaber-protokoll): Nummer, Stand, Positionen, Summe vom
// Server und Kunde wie im Detailblatt der Annahme, darunter der Verlauf mit Grund. Die Person steht mit Namen nur bei
// den Schritten, die auch im Protokoll stehen; sonst die Rolle oder die Art (ADR 0052). Nur lesen: Ändern und
// Stornieren bleiben in der Annahme. Neu geladen wird beim Öffnen und nach jeder Rückkehr der Verbindung; ein Fehler
// lässt einen gezeigten Stand stehen.

export interface OwnerOrderProps {
  readonly api: OwnerOrderApi;
  readonly orderId: string;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „Stand von“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  readonly onSessionExpired: () => void;
  // Woher die Bestellung geöffnet wurde; dorthin führt der Weg zurück.
  readonly backTo: 'log' | 'overview';
  readonly onBack: () => void;
}

type OrderState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'ready'; readonly view: OwnerOrderView; readonly loadedAt: Date };

const BACK_LABEL: Readonly<Record<OwnerOrderProps['backTo'], string>> = {
  log: 'Protokoll',
  overview: 'Übersicht',
};

export function OwnerOrder({
  api,
  orderId,
  connection,
  timezone,
  now = () => new Date(),
  onSessionExpired,
  backTo,
  onBack,
}: OwnerOrderProps) {
  const ids = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<OrderState>({ kind: 'loading' });
  const [retrying, setRetrying] = useState(false);
  const retryFocusRef = useRef(false);
  const loadSeqRef = useRef(0);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });
  const { backCount } = useOutageChanges(connection);

  // Der neueste Abruf gewinnt; scheitert er, bleibt ein gezeigter Stand stehen.
  const load = useCallback(() => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    return api.readOrder(orderId).then((result) => {
      if (seq !== loadSeqRef.current) return;
      if (result.status === 'session_expired') {
        onSessionExpiredRef.current();
        return;
      }
      if (result.status === 'ok') {
        setState({ kind: 'ready', view: result.view, loadedAt: nowRef.current() });
      } else if (result.status === 'not_found') {
        setState({ kind: 'not_found' });
      } else {
        setState((current) => (current.kind === 'ready' ? current : { kind: 'failed' }));
      }
    });
  }, [api, orderId]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Bei jeder Rückkehr nach online neu laden: Der Stand kann veraltet sein.
  const seenBackCount = useRef(backCount);
  useEffect(() => {
    if (seenBackCount.current === backCount) return;
    seenBackCount.current = backCount;
    void load();
  }, [backCount, load]);

  // Nach „Erneut versuchen“ verschwindet der Knopf; der Fokus geht auf die Überschrift, nicht auf die Seite.
  useEffect(() => {
    if (state.kind === 'loading' || state.kind === 'failed' || !retryFocusRef.current) return;
    retryFocusRef.current = false;
    headingRef.current?.focus();
  }, [state]);

  const retry = () => {
    if (retrying) return;
    retryFocusRef.current = true;
    setRetrying(true);
    void load().finally(() => setRetrying(false));
  };

  const offline = isOffline(connection);
  const orderHeadingId = `${ids}-order`;
  const historyId = `${ids}-history`;
  const ready = state.kind === 'ready' ? state : null;
  const view = ready?.view ?? null;

  return (
    <div className="owner-page owner-order">
      <main className="page">
        <div className="page__title">
          <a
            className="btn page__back"
            href={pathForOwnerView(backTo)}
            onClick={withoutReload(onBack)}
          >
            <BackIcon />
            {BACK_LABEL[backTo]}
          </a>
          <h1 ref={headingRef} tabIndex={-1}>
            {view === null ? 'Bestellung' : `Bestellung ${view.order.order_number}`}
          </h1>
          {view === null ? null : (
            <p className="page__sub">{formatBusinessDay(view.order.business_date)} · nur lesen</p>
          )}
        </div>
        {offline && ready !== null ? (
          <div className="note note--error" role="status">
            <OfflineIcon />
            <div>
              <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
              <span>
                Angezeigt ist der Stand von {formatClock(ready.loadedAt.toISOString(), timezone)}.
              </span>
            </div>
          </div>
        ) : null}
        {state.kind === 'loading' ? (
          <p className="panel__hint" role="status">
            Einen Moment…
          </p>
        ) : null}
        {state.kind === 'not_found' ? (
          <p className="panel__hint" role="status">
            Diese Bestellung gibt es hier nicht.
          </p>
        ) : null}
        {state.kind === 'failed' ? (
          offline ? (
            <div className="note note--error" role="status">
              <NoteIcon />
              <div>
                <span>
                  Die Bestellung lädt ohne Verbindung nicht. Sie kommt, sobald wieder Verbindung da
                  ist.
                </span>
              </div>
            </div>
          ) : (
            <>
              <p role="status">Die Bestellung lädt gerade nicht.</p>
              <div>
                <button
                  type="button"
                  className="btn btn--primary"
                  aria-disabled={retrying ? true : undefined}
                  onClick={retry}
                >
                  {retrying ? 'Lädt…' : 'Erneut versuchen'}
                </button>
              </div>
            </>
          )
        ) : null}
        {view === null ? null : (
          <>
            <section className="panel" aria-labelledby={orderHeadingId}>
              <h2 id={orderHeadingId} className="visually-hidden">
                Bestellung
              </h2>
              <DetailContent order={view.order} timezone={timezone} />
            </section>
            <section className="panel" aria-labelledby={historyId}>
              <div className="panel__head">
                <h2 id={historyId}>Verlauf</h2>
              </div>
              <HistoryList
                history={{
                  entries: view.history.entries.map((entry) => entry.step),
                  omitted: view.history.omitted,
                }}
                timezone={timezone}
                actors={view.history.entries.map((entry) => ownerOrderWho(entry.actor))}
              />
            </section>
          </>
        )}
      </main>
    </div>
  );
}
