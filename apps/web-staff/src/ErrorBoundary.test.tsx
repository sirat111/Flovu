import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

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
