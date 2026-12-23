import type { Dispatch, RefObject } from 'react';
import type { Action, ConnectVariant } from '../app-state';
import { SnapshotNotDeletedNote } from '../connectivity/ConnectionNotes';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { enteringOutageNoticeOf, type OutageNotice } from '../connectivity/outage-notice';
import { OUTAGE_NOTE_ATTRIBUTE, OutageNote } from '../connectivity/OutageNote';
import { Brand } from '../icons';
import { CONNECT_TEXT } from './connect-text';

// Beschreibung der Überschrift auf Start-Fehler und „Anmeldung läuft“ (je nur einer zu sehen).
const START_ERROR_DETAIL_ID = 'start-error-detail';
const ENTERING_DETAIL_ID = 'entering-detail';
const ENTERING_CONTEXT_ID = 'entering-context';

export function LoadingScreen({
  connection,
  noticeOf,
  statusRef,
}: {
  readonly connection: ConnectionStatus;
  readonly noticeOf: (connection: ConnectionStatus) => OutageNotice | null;
  readonly statusRef: RefObject<HTMLParagraphElement | null>;
}) {
  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand />
      </header>
      <main className="empty">
        {/* Ohne Verbindung den Hinweis schon zeigen, statt bis zum Zeitlimit zu warten. */}
        {isOffline(connection) ? <OutageNote connection={connection} noticeOf={noticeOf} /> : null}
        <p role="status" ref={statusRef} tabIndex={-1}>
          Einen Moment…
        </p>
      </main>
    </div>
  );
}

export function StartErrorScreen({
  variant,
  notice,
  snapshotNotDeleted,
  headingRef,
  dispatch,
}: {
  readonly variant: ConnectVariant;
  // Hinweis zur Störung vor der Anmeldung; `null` ohne Störung.
  readonly notice: OutageNotice | null;
  readonly snapshotNotDeleted: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly dispatch: Dispatch<Action>;
}) {
  // Wird aus dem Hinweis ein Fehler (oder umgekehrt), ist es eine neue Überschrift mit neuem Fokus.
  const noticeShown = notice === null ? 'plain' : 'notice';
  // Bei einer Störung der Hinweis mit dem Weg auf Papier; nach der Rückkehr startet die App selbst neu.
  const text = notice ?? CONNECT_TEXT[variant];
  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand />
      </header>
      {snapshotNotDeleted ? <SnapshotNotDeletedNote /> : null}
      <main className="empty">
        <h1
          key={noticeShown}
          ref={headingRef}
          tabIndex={-1}
          aria-describedby={text.detail === null ? undefined : START_ERROR_DETAIL_ID}
          {...(notice === null ? {} : { [OUTAGE_NOTE_ATTRIBUTE]: '' })}
        >
          {text.title}
        </h1>
        {text.detail === null ? null : <p id={START_ERROR_DETAIL_ID}>{text.detail}</p>}
        {notice === null || notice.retryUseful ? (
          <div className="empty__acts">
            <button
              type="button"
              className="btn btn--primary btn--big"
              onClick={() => dispatch({ type: 'restart' })}
            >
              Erneut versuchen
            </button>
          </div>
        ) : null}
      </main>
    </div>
  );
}

// Nach erfolgreichem Login, solange der Kopf lädt, und während eine Person ohne Inhaberrolle abgemeldet wird.
// Ein Bildschirm für beide: wird aus „Anmeldung läuft“ die Abmeldung, bleibt der Ladehinweis derselbe Knoten,
// und weder Fokus noch Ansage springen.
export function EnteringScreen({
  brandArea,
  error,
  connection,
  notice,
  statusRef,
  dispatch,
}: {
  // `null` während der Abmeldung ohne Inhaberrolle: die Marke nennt dann keinen Bereich.
  readonly brandArea: 'Annahme' | null;
  readonly error: ConnectVariant | null;
  readonly connection: ConnectionStatus;
  // Hinweis zur Störung vor der Anmeldung; `null` ohne Störung.
  readonly notice: OutageNotice | null;
  // Zeigt mal auf den Lade-Status (<p>), mal auf die Fehler-Überschrift (<h1>) — darum ein Callback-Ref.
  readonly statusRef: (element: HTMLElement | null) => void;
  readonly dispatch: Dispatch<Action>;
}) {
  const enteringNotice = enteringOutageNoticeOf(connection);
  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand area={brandArea} />
      </header>
      <main className="empty">
        {error === null ? (
          <p role="status" ref={statusRef} tabIndex={-1}>
            Anmeldung läuft…
          </p>
        ) : (
          <>
            <h1
              key={notice === null ? 'plain' : 'notice'}
              ref={statusRef}
              tabIndex={-1}
              aria-describedby={
                enteringNotice === null || enteringNotice.detail === null
                  ? ENTERING_CONTEXT_ID
                  : `${ENTERING_CONTEXT_ID} ${ENTERING_DETAIL_ID}`
              }
              {...(enteringNotice === null ? {} : { [OUTAGE_NOTE_ATTRIBUTE]: '' })}
            >
              {(enteringNotice ?? CONNECT_TEXT[error]).title}
            </h1>
            <p id={ENTERING_CONTEXT_ID}>
              Die Anmeldung hat geklappt, aber der Start lädt gerade nicht.
            </p>
            {enteringNotice === null || enteringNotice.detail === null ? null : (
              <p id={ENTERING_DETAIL_ID}>{enteringNotice.detail}</p>
            )}
            {enteringNotice === null || enteringNotice.retryUseful ? (
              <div className="empty__acts">
                <button
                  type="button"
                  className="btn btn--primary btn--big"
                  onClick={() => dispatch({ type: 'retry_entering' })}
                >
                  Erneut versuchen
                </button>
              </div>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
