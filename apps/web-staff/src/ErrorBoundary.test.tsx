import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';
import { setSubmissionSignal } from './new-order/submission-signal';

// Letztes Sicherheitsnetz (ADR 0037, Review): ein Renderfehler oder eine unbehandelte Promise-Ablehnung
// führt zu „Etwas ist schiefgelaufen" mit Neu-Laden, nicht zu einer weißen Seite.

function Boom(): never {
  throw new Error('render exploded (erfunden)');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('rendert die Kinder, solange nichts schiefgeht', () => {
    render(
      <ErrorBoundary>
        <p>alles gut</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('alles gut')).toBeDefined();
  });

  it('zeigt bei einem Renderfehler den Hinweis mit „Neu laden“ und fokussiert die Überschrift', async () => {
    // React meldet den gefangenen Fehler zusätzlich auf console.error — hier stummgeschaltet.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    const heading = screen.getByRole('heading', { name: /Etwas ist schiefgelaufen/i });
    expect(screen.getByRole('button', { name: /Neu laden/i })).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('zeigt bei einer unbehandelten Promise-Ablehnung den Hinweis', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <p>läuft</p>
      </ErrorBoundary>,
    );
    act(() => {
      window.dispatchEvent(new Event('unhandledrejection'));
    });
    expect(await screen.findByRole('heading', { name: /Etwas ist schiefgelaufen/i })).toBeDefined();
    await waitFor(() => expect(screen.queryByText('läuft')).toBeNull());
  });
});

describe('ErrorBoundary: offene Anlage', () => {
  afterEach(() => {
    setSubmissionSignal('none');
  });

  it('sagt beim Absturz, dass eine Bestellung gerade unterwegs war', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setSubmissionSignal('pending');
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(
      screen.getByText(
        'Eine Bestellung war gerade unterwegs. Erst in der Übersicht prüfen, ob sie schon da ist — nur wenn nicht, neu aufnehmen.',
      ),
    ).toBeDefined();
  });

  it('sagt es nicht, wenn nichts unterwegs war', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.queryByText(/Bestellung war gerade unterwegs/)).toBeNull();
  });

  it('fängt unbehandelte Ablehnungen nur, wenn sie es soll', () => {
    render(
      <ErrorBoundary catchRejections={false}>
        <p>alles gut</p>
      </ErrorBoundary>,
    );
    act(() => {
      window.dispatchEvent(new Event('unhandledrejection'));
    });

    expect(screen.getByText('alles gut')).toBeDefined();
  });
});

describe('ErrorBoundary: offene Eingabe und Rückweg', () => {
  afterEach(() => {
    setSubmissionSignal('none');
  });

  it('nennt eine offene, nicht gesendete Eingabe', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setSubmissionSignal('open');
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/Eine Eingabe war offen/)).toBeDefined();
    expect(screen.queryByText(/Bestellung war gerade unterwegs/)).toBeNull();
  });

  it('bietet mit Rückweg „Zurück zur Annahme“; das hängt die Kinder neu ein, „Neu laden“ bleibt', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let explode = true;
    function Flaky() {
      if (explode) throw new Error('einmal kaputt (erfunden)');
      return <p>wieder da</p>;
    }
    render(
      <ErrorBoundary canReturn>
        <Flaky />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('button', { name: /Neu laden/ })).toBeDefined();

    explode = false;
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zur Annahme' }));

    expect(screen.getByText('wieder da')).toBeDefined();
  });

  it('bietet ohne Rückweg nur „Neu laden“', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.queryByRole('button', { name: 'Zurück zur Annahme' })).toBeNull();
  });
});
