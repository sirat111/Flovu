import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import type { SessionInfo } from '@fluvo/schemas';
import type { OwnerMenuApi } from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { BrandButton, NoteIcon } from '../icons';
import { formatBusinessDay, formatClock } from '../orders/format';
import type { OwnerShellProps } from './OwnerShell';

// Rahmen des Inhaberbereichs (ADR 0050 Punkt 4, 5). Er liegt im Hauptpaket, damit das Logo auch dann da ist,
// wenn der nachgeladene Inhalt offline nicht kommt: Wer angemeldet ist, muss sich immer abmelden können. Das
// Logo beendet die Sitzung; scheitert das, bleibt die Fläche stehen und sagt es (nie still weiter angemeldet).

export type LoadOwnerShell = () => Promise<{ readonly default: ComponentType<OwnerShellProps> }>;

export const loadOwnerShellChunk: LoadOwnerShell = async () => {
  const { OwnerShell } = await import('./OwnerShell');
  return { default: OwnerShell };
};

export type OwnerLeave = 'idle' | 'pending' | 'failed';

class ChunkBoundary extends Component<
  { readonly fallback: ReactNode; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    // Nur der Fehlertyp, nie die Meldung (Regel 8).
    console.error('owner-area-load-error', error instanceof Error ? error.name : 'unknown');
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function LoadFailed({ onRetry }: { readonly onRetry: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <main className="empty">
      <h1 ref={headingRef} tabIndex={-1}>
        Der Inhaberbereich lädt gerade nicht.
      </h1>
      <p>Ohne Verbindung geht es erst wieder mit Internet.</p>
      <div className="empty__acts">
        <button type="button" className="btn btn--primary btn--big" onClick={onRetry}>
          Erneut versuchen
        </button>
      </div>
    </main>
  );
}

export function OwnerArea({
  session,
  leave,
  load,
  api,
  connection,
  onLeave,
  onSessionExpired,
}: {
  readonly session: SessionInfo;
  readonly leave: OwnerLeave;
  readonly load: LoadOwnerShell;
  readonly api: OwnerMenuApi;
  readonly connection: ConnectionStatus;
  readonly onLeave: () => void;
  readonly onSessionExpired: () => void;
}) {
  const name = session.user.display_name;
  // `lazy` merkt sich ein Scheitern für immer; ein neuer Versuch braucht deshalb eine neue Hülle um den Import.
  const [content, setContent] = useState(() => ({ Shell: lazy(load), attempt: 0 }));
  const { Shell, attempt } = content;
  const retry = () => setContent({ Shell: lazy(load), attempt: attempt + 1 });
  // Ein Blatt des Inhalts ist offen: Kopf und Hinweise dahinter sind inert (Dialog-Muster).
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    document.title = 'Inhaber · fluvo';
    return () => {
      document.title = 'fluvo';
    };
  }, []);

  return (
    <div className="app-shell">
      <header className="top" inert={covered}>
        <BrandButton area="Inhaber" busy={leave === 'pending'} onClick={onLeave} />
        <p className="top__meta">
          <b>{session.restaurant.name}</b> · Inhaber {name} ·{' '}
          {formatBusinessDay(session.business_day)} ·{' '}
          {formatClock(session.server_time, session.timezone)}
        </p>
      </header>
      {leave === 'failed' ? (
        <div className="notes" inert={covered}>
          <div className="note note--error" role="alert">
            <NoteIcon />
            <div>
              <b>Abmelden hat nicht geklappt.</b>
              <span>{`${name} ist noch angemeldet.`}</span>
            </div>
            <div className="note__acts">
              <button type="button" className="btn" onClick={onLeave}>
                Erneut versuchen
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <ChunkBoundary key={attempt} fallback={<LoadFailed onRetry={retry} />}>
        <Suspense
          fallback={
            <main className="empty">
              <p role="status">Einen Moment…</p>
            </main>
          }
        >
          <Shell
            api={api}
            connection={connection}
            timezone={session.timezone}
            onSessionExpired={onSessionExpired}
            onSheetChange={setCovered}
          />
        </Suspense>
      </ChunkBoundary>
    </div>
  );
}
