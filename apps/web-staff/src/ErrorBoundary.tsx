import { Component, useEffect, useRef, type ReactNode } from 'react';

// Letztes Sicherheitsnetz (ADR 0037, Review): ein Renderfehler oder eine unbehandelte Promise-Ablehnung
// darf nicht zu einer weißen Seite führen. Beides zeigt „Etwas ist schiefgelaufen" mit Neu-Laden.
// Geloggt wird höchstens `console.error` OHNE Token/PIN/Name und ohne externen Dienst (Q52 offen).

interface ErrorBoundaryProps {
  readonly children: ReactNode;
}

interface ErrorBoundaryState {
  readonly crashed: boolean;
}

function CrashFallback() {
  // Fokus auf die Überschrift, damit Vorleser die Lage ansagen (Review).
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <div className="app-shell">
      <main className="empty">
        <h1 ref={headingRef} tabIndex={-1}>
          Etwas ist schiefgelaufen.
        </h1>
        <p>Bitte die App neu laden. Angemeldet bleibt, wer angemeldet war.</p>
        <div className="empty__acts">
          <button
            type="button"
            className="btn btn--primary btn--big"
            onClick={() => window.location.reload()}
          >
            Neu laden
          </button>
        </div>
      </main>
    </div>
  );
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { crashed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { crashed: true };
  }

  override componentDidCatch(error: unknown): void {
    // Nur der Fehlertyp, nie die Meldung/der Stack — darin könnten Eingaben stehen (Regel 8).
    console.error('ui-render-error', error instanceof Error ? error.name : 'unknown');
  }

  private readonly onUnhandledRejection = (): void => {
    // Reason bewusst NICHT geloggt (könnte Eingaben tragen); nur das Ereignis.
    console.error('ui-unhandled-rejection');
    this.setState({ crashed: true });
  };

  override componentDidMount(): void {
    window.addEventListener('unhandledrejection', this.onUnhandledRejection);
  }

  override componentWillUnmount(): void {
    window.removeEventListener('unhandledrejection', this.onUnhandledRejection);
  }

  override render(): ReactNode {
    return this.state.crashed ? <CrashFallback /> : this.props.children;
  }
}
