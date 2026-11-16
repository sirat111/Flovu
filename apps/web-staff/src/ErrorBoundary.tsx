import { Component, Fragment, useEffect, useRef, type ReactNode } from 'react';
import { reportClientError } from './error-report/client-error-report';
import { submissionSignal } from './new-order/submission-signal';

// Letztes Sicherheitsnetz (ADR 0037, Review): ein Renderfehler oder eine unbehandelte Promise-Ablehnung
// darf nicht zu einer weißen Seite führen. Beides zeigt „Etwas ist schiefgelaufen" mit Neu-Laden.
// Geloggt wird höchstens `console.error` OHNE Token/PIN/Name; gemeldet wird an den eigenen Meldeweg nur der
// Fehlertyp aus fester Liste (ADR 0060), an keinen externen Dienst.
//
// Zwei Grenzen: eine innere in der App unter dem Entwurfsspeicher (fängt Ansichten und unbehandelte
// Ablehnungen; Speicher und Neulade-Warnung bleiben, „Zurück zur Annahme“ hängt die Ansichten neu ein)
// und die äußere um die ganze App (nur Renderfehler, nur „Neu laden“). War beim Absturz eine Anlage
// unterwegs oder eine Eingabe offen, sagt der Hinweis es — sonst würde eine Bestellung womöglich doppelt
// aufgenommen oder still verloren.

const PENDING_SUBMISSION_TEXT =
  'Eine Bestellung war gerade unterwegs. Erst in der Übersicht prüfen, ob sie schon da ist — nur wenn nicht, neu aufnehmen.';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
  // Unbehandelte Promise-Ablehnungen fangen; nur eine Grenze soll es tun (die innerste).
  readonly catchRejections?: boolean;
  // Die Kinder dürfen neu eingehängt werden („Zurück zur Annahme“), weil ihr Zustand darüber liegt.
  readonly canReturn?: boolean;
}

interface ErrorBoundaryState {
  readonly crashed: boolean;
  // Schlüssel der Kinder: ein neuer Wert hängt sie nach „Zurück zur Annahme“ frisch ein.
  readonly generation: number;
}

function CrashFallback({ onReturn }: { readonly onReturn: (() => void) | null }) {
  // Fokus auf die Überschrift, damit Vorleser die Lage ansagen (Review).
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  const signal = submissionSignal();
  return (
    <div className="app-shell">
      <main className="empty">
        <h1 ref={headingRef} tabIndex={-1}>
          Etwas ist schiefgelaufen.
        </h1>
        {signal === 'pending' ? (
          <p className="note note--warning">{PENDING_SUBMISSION_TEXT}</p>
        ) : signal === 'open' ? (
          <p className="note note--warning">
            {onReturn === null
              ? 'Eine Eingabe war offen. Beim Neuladen geht sie verloren.'
              : 'Eine Eingabe war offen. „Zurück zur Annahme“ führt zu ihr zurück.'}
          </p>
        ) : null}
        <p>Bitte die App neu laden. Angemeldet bleibt, wer angemeldet war.</p>
        <div className="empty__acts">
          {onReturn === null ? null : (
            <button type="button" className="btn btn--primary btn--big" onClick={onReturn}>
              Zurück zur Annahme
            </button>
          )}
          <button
            type="button"
            className={onReturn === null ? 'btn btn--primary btn--big' : 'btn btn--big'}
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
  override state: ErrorBoundaryState = { crashed: false, generation: 0 };

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { crashed: true };
  }

  override componentDidCatch(error: unknown): void {
    // Nur der Fehlertyp, nie die Meldung/der Stack — darin könnten Eingaben stehen (Regel 8).
    console.error('ui-render-error', error instanceof Error ? error.name : 'unknown');
    reportClientError('client.unexpected', { error, route: 'app' });
  }

  private readonly onUnhandledRejection = (event: PromiseRejectionEvent): void => {
    // Reason bewusst NICHT geloggt (könnte Eingaben tragen); nur das Ereignis. Gemeldet wird nur der
    // Fehlertyp aus fester Liste.
    console.error('ui-unhandled-rejection');
    reportClientError('client.unexpected', { error: event.reason, route: 'app' });
    this.setState({ crashed: true });
  };

  private readonly onReturn = (): void => {
    this.setState((state) => ({ crashed: false, generation: state.generation + 1 }));
  };

  override componentDidMount(): void {
    if (this.props.catchRejections === false) return;
    window.addEventListener('unhandledrejection', this.onUnhandledRejection);
  }

  override componentWillUnmount(): void {
    window.removeEventListener('unhandledrejection', this.onUnhandledRejection);
  }

  override render(): ReactNode {
    if (this.state.crashed) {
      return <CrashFallback onReturn={this.props.canReturn === true ? this.onReturn : null} />;
    }
    return <Fragment key={this.state.generation}>{this.props.children}</Fragment>;
  }
}
