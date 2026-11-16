import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../ErrorBoundary';
import { installClientErrorReporter, type ClientErrorReporter } from './client-error-report';

// Die Fehlergrenze meldet einen Renderfehler über den Meldeweg (ADR 0060 Abschnitt 4) als
// `client.unexpected` mit der Route `app` — ein Renderfehler hängt an keinem API-Aufruf.

function Boom(): never {
  throw new TypeError('Kontrollwert-Erika-Mustermann-030-23125-999');
}

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
  vi.restoreAllMocks();
});

describe('ErrorBoundary meldet Renderfehler', () => {
  it('meldet einen Renderfehler einmal als `client.unexpected` mit der Route `app`', () => {
    // React meldet den gefangenen Fehler zusätzlich auf console.error — hier stummgeschaltet.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('heading', { name: /Etwas ist schiefgelaufen/i })).toBeDefined();
    const unexpected = report.mock.calls.filter(([kind]) => kind === 'client.unexpected');
    expect(unexpected).toHaveLength(1);
    expect(unexpected[0]?.[1]?.route ?? 'app').toBe('app');
  });

  it('meldet nichts, solange nichts schiefgeht', () => {
    render(
      <ErrorBoundary>
        <p>alles gut</p>
      </ErrorBoundary>,
    );

    expect(screen.getByText('alles gut')).toBeDefined();
    expect(report).not.toHaveBeenCalled();
  });
});
