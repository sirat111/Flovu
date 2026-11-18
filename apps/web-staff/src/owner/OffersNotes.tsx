import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { AlertIcon, NoteIcon, OfflineIcon } from '../icons';
import { formatClock } from '../orders/format';
import { ActButton, EVERY_TAP } from './ActButton';
import { WarningNote } from './OfferList';
import { unreadableNote } from './offers-text';
import type { OffersLoadState } from './use-offers-load';
import { LOAD_FAILED, LOADING } from './use-offers-retry';

// Hinweise oben auf der Seite „Angebote“ und was statt der Liste steht, solange sie nicht geladen ist. Ohne Verbindung
// und bei gestörtem Server sagen die Texte jeweils, was los ist; „Erneut versuchen“ gibt es nur mit Verbindung.

export interface RetryControl {
  readonly retrying: boolean;
  // Gesperrt mit Grund: während des eigenen Versuchs und während eines Schaltens.
  readonly why: string | null;
  readonly onRetry: () => void;
  readonly onBlocked: (why: string) => void;
}

function RetryButton({
  control,
  primary,
}: {
  readonly control: RetryControl;
  readonly primary: boolean;
}) {
  return (
    <ActButton
      label={control.retrying ? LOADING : 'Erneut versuchen'}
      {...(primary ? { kind: 'primary' as const } : {})}
      why={control.why}
      busy={control.retrying}
      focusKey="retry"
      counts={EVERY_TAP}
      onBlocked={control.onBlocked}
      onPress={control.onRetry}
    />
  );
}

// Der Stand ohne Verbindung, ein gescheitertes Neuladen, ein Angebot, das es nicht mehr gibt, und die nicht lesbaren
// Angebote als ein Hinweis mit Zahl.
export function OffersNotes({
  load,
  connection,
  timezone,
  unreadable,
  pageFailure,
  retry,
}: {
  readonly load: OffersLoadState;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  readonly unreadable: number;
  readonly pageFailure: string | null;
  readonly retry: RetryControl;
}) {
  const ready = load.kind === 'ready' ? load : null;
  const offline = isOffline(connection);
  const stand =
    ready === null
      ? ''
      : `Angezeigt ist der Stand von ${formatClock(ready.loadedAt.toISOString(), timezone)}.`;
  const notes = [
    ready !== null && offline ? (
      <div key="offline" className="note note--error" role="status">
        <OfflineIcon />
        <div>
          <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
          <span>
            {stand}{' '}
            {connection === 'offline'
              ? 'Ändern geht erst wieder mit Verbindung.'
              : 'Ändern geht erst wieder, wenn der Server antwortet.'}
          </span>
        </div>
      </div>
    ) : null,
    ready?.reloadFailed === true && !offline ? (
      <div key="stale" className="note note--warning">
        <NoteIcon />
        <div>
          <b>Neu laden hat nicht geklappt</b>
          <span>{stand}</span>
        </div>
        <div className="note__acts">
          <RetryButton control={retry} primary={false} />
        </div>
      </div>
    ) : null,
    pageFailure === null ? null : (
      <div key="failure" className="note note--error">
        <AlertIcon />
        <div>
          <span>{pageFailure}</span>
        </div>
      </div>
    ),
    unreadable === 0 ? null : <WarningNote key="unreadable" note={unreadableNote(unreadable)} />,
  ].filter((note) => note !== null);
  return notes.length === 0 ? null : <div className="notes">{notes}</div>;
}

export function LoadPanel({
  load,
  connection,
  retry,
}: {
  readonly load: OffersLoadState;
  readonly connection: ConnectionStatus;
  readonly retry: RetryControl;
}) {
  if (load.kind === 'loading') {
    return (
      <section className="panel">
        <p className="panel__hint" role="status">
          Einen Moment…
        </p>
      </section>
    );
  }
  if (load.kind !== 'failed') return null;
  if (isOffline(connection)) {
    return (
      <div className="note note--error" role="status">
        <NoteIcon />
        <div>
          <span>
            {connection === 'offline'
              ? 'Die Angebote laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.'
              : 'Die Angebote laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.'}
          </span>
        </div>
      </div>
    );
  }
  return (
    <section className="panel">
      <p role="status">{LOAD_FAILED}</p>
      <p className="panel__hint">
        Annahme und KI rechnen trotzdem mit den gespeicherten Angeboten.
      </p>
      <div>
        <RetryButton control={retry} primary />
      </div>
    </section>
  );
}
