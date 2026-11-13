import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { NoteIcon, OfflineIcon } from '../icons';
import { formatClock } from '../orders/format';
import type { MenuState } from './menu-page';

interface MenuStateNotesProps {
  readonly menuState: MenuState;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // „Erneut versuchen“ nach einem Ladefehler mit Verbindung.
  readonly onRetry: () => void;
}

// Was über der Karte steht, solange sie lädt, nicht kam oder ohne Verbindung nur der letzte Stand ist.
export function MenuStateNotes({ menuState, connection, timezone, onRetry }: MenuStateNotesProps) {
  return (
    <>
      {isOffline(connection) && menuState.kind === 'ready' ? (
        <div className="note note--error" role="status">
          <OfflineIcon />
          <div>
            <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
            <span>
              Angezeigt ist der Stand von {formatClock(menuState.loadedAt.toISOString(), timezone)}.{' '}
              {connection === 'offline'
                ? 'Ändern geht erst wieder mit Verbindung.'
                : 'Ändern geht erst wieder, wenn der Server antwortet.'}
            </span>
          </div>
        </div>
      ) : null}
      {menuState.kind === 'loading' ? (
        <section className="panel">
          <p className="panel__hint" role="status">
            Einen Moment…
          </p>
        </section>
      ) : null}
      {menuState.kind === 'failed' ? (
        isOffline(connection) ? (
          <div className="note note--error" role="status">
            <NoteIcon />
            <div>
              <span>
                Die Karte lädt ohne Verbindung nicht. Sie kommt, sobald wieder Verbindung da ist.
              </span>
            </div>
          </div>
        ) : (
          <section className="panel">
            <p role="status">Die Karte lädt gerade nicht.</p>
            <div>
              <button type="button" className="btn btn--primary" onClick={onRetry}>
                Erneut versuchen
              </button>
            </div>
          </section>
        )
      ) : null}
    </>
  );
}
