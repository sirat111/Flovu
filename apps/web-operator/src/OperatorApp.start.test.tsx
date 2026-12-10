import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OperatorApp } from './OperatorApp';
import {
  deferred,
  rawReply,
  type Reply,
  SESSION_PATH,
  stubOperatorServer,
} from '../test/operator-server-double';
import {
  findRetryButton,
  findSignInForm,
  findSignOutButton,
  retryButton,
  signInForm,
  signInThroughForm,
  signOutButton,
} from '../test/operator-screens';

const UNREACHABLE_TEXT = 'Server nicht erreichbar.';
const EXPIRED_TITLE = 'Bitte neu anmelden.';

// Antworten, die weder eine Sitzung bestätigen noch klar ablehnen.
const UNCLEAR_START: readonly [string, Reply][] = [
  ['a network error', 'network-error'],
  ['500', 500],
  ['503', 503],
  ['200 with a body that confirms no session', rawReply(200, '{"signed_in":false}')],
  ['200 without JSON', rawReply(200, 'kein JSON')],
  ['an unexpected failure', 'crash'],
];

// Start der Betreiber-App (ADR 0071 Punkt 2): Sie fragt einmal `GET /api/operator/session`. 401 heißt Anmelde-Seite,
// eine gültige Sitzung die Hülle. Die App fragt nie selbsttätig nach, damit eine offene Seite die Sitzung nicht
// wach hält.

describe('start of the operator app', () => {
  it('shows the sign-in page when the session query answers 401', async () => {
    const server = stubOperatorServer({ session: 401 });
    render(<OperatorApp />);

    await findSignInForm();
    expect(screen.getByRole('heading', { level: 1, name: 'Betreiber-Bereich' })).toBeTruthy();
    expect(signOutButton()).toBeNull();
    expect(server.to('GET', SESSION_PATH)).toHaveLength(1);
  });

  it('does not show the expired-session hint on a plain first visit', async () => {
    stubOperatorServer({ session: 401 });
    render(<OperatorApp />);

    await findSignInForm();
    expect(screen.queryByText('Bitte neu anmelden.')).toBeNull();
  });

  it.each([200, 204])('shows the shell when the session query answers %i', async (status) => {
    stubOperatorServer({ session: status });
    render(<OperatorApp />);

    await findSignOutButton();
    expect(screen.getByRole('heading', { level: 1, name: 'Betreiber-Bereich' })).toBeTruthy();
    expect(signInForm()).toBeNull();
  });

  it('shows neither the sign-in page nor the shell while the session query is open', async () => {
    const pending = deferred();
    const server = stubOperatorServer({ session: pending });
    render(<OperatorApp />);

    await waitFor(() => expect(server.to('GET', SESSION_PATH)).toHaveLength(1));
    expect(signInForm()).toBeNull();
    expect(signOutButton()).toBeNull();

    pending.resolve(401);
    await findSignInForm();
  });

  it('shows a page with a main heading and a waiting text while the session query is open', async () => {
    const pending = deferred();
    const server = stubOperatorServer({ session: pending });
    render(<OperatorApp />);

    await waitFor(() => expect(server.to('GET', SESSION_PATH)).toHaveLength(1));
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { level: 1, name: 'Betreiber-Bereich' })).toBeTruthy();
    expect(within(main).getByText('Wird geprüft …')).toBeTruthy();
    expect(document.title).not.toContain('Anmelden');

    pending.resolve(401);
    await findSignInForm();
  });

  it.each(UNCLEAR_START)(
    'says the server is unreachable instead of showing a form after %s',
    async (_name, reply) => {
      stubOperatorServer({ session: reply });
      render(<OperatorApp />);

      // Ohne bestätigte Sitzung gilt niemand als angemeldet, und ohne klare Absage ist auch kein Formular gemeint.
      const retry = await findRetryButton();
      const main = screen.getByRole('main');
      expect(
        within(main).getByRole('heading', { level: 1, name: 'Betreiber-Bereich' }),
      ).toBeTruthy();
      expect(within(main).getByText(UNREACHABLE_TEXT)).toBeTruthy();
      expect(main.contains(retry)).toBe(true);
      expect(signInForm()).toBeNull();
      expect(signOutButton()).toBeNull();
    },
  );

  it('asks the server again on retry and shows the sign-in page once it answers 401', async () => {
    const server = stubOperatorServer({ session: 'network-error' });
    render(<OperatorApp />);
    const retry = await findRetryButton();

    server.session = 401;
    fireEvent.click(retry);

    await findSignInForm();
    expect(retryButton()).toBeNull();
    expect(server.to('GET', SESSION_PATH)).toHaveLength(2);
  });

  it('asks the server again on retry and shows the shell once it confirms the session', async () => {
    const server = stubOperatorServer({ session: 500 });
    render(<OperatorApp />);
    const retry = await findRetryButton();

    server.session = 200;
    fireEvent.click(retry);

    await findSignOutButton();
    expect(server.to('GET', SESSION_PATH)).toHaveLength(2);
  });

  it('stays on the unreachable page when the retry fails again', async () => {
    const server = stubOperatorServer({ session: 'network-error' });
    render(<OperatorApp />);
    fireEvent.click(await findRetryButton());

    await waitFor(() => expect(server.to('GET', SESSION_PATH)).toHaveLength(2));
    await findRetryButton();
    expect(screen.getByText(UNREACHABLE_TEXT)).toBeTruthy();
    expect(signInForm()).toBeNull();
  });

  it('gives up the start query when the page goes away and reports nothing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const server = stubOperatorServer({ session: deferred() });
    const { unmount } = render(<OperatorApp />);
    await waitFor(() => expect(server.to('GET', SESSION_PATH)).toHaveLength(1));

    unmount();

    expect(server.to('GET', SESSION_PATH)[0]?.signal?.aborted).toBe(true);
    await act(async () => {
      await Promise.resolve();
    });
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('time limit of a request', () => {
  // Die Uhr der Zeitgrenze wird am Signal ersetzt: Der Test löst die Zeitüberschreitung selbst aus, statt zu warten.
  function controlTimeout(): { readonly fire: () => void; readonly limits: () => number[] } {
    const timers: AbortController[] = [];
    const limits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      const controller = new AbortController();
      timers.push(controller);
      limits.push(ms);
      return controller.signal;
    });
    return {
      fire: () => {
        for (const controller of timers) {
          controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
        }
      },
      limits: () => [...limits],
    };
  }

  it('puts a limit of a few seconds on the start query', async () => {
    const timeout = controlTimeout();
    const server = stubOperatorServer({ session: deferred() });
    render(<OperatorApp />);

    await waitFor(() => expect(server.to('GET', SESSION_PATH)).toHaveLength(1));
    expect(timeout.limits()).toHaveLength(1);
    expect(timeout.limits()[0]).toBeGreaterThanOrEqual(5_000);
    expect(timeout.limits()[0]).toBeLessThanOrEqual(30_000);
  });

  it('treats a start query that runs out of time like a network error', async () => {
    const timeout = controlTimeout();
    const server = stubOperatorServer({ session: deferred() });
    render(<OperatorApp />);
    await waitFor(() => expect(server.to('GET', SESSION_PATH)).toHaveLength(1));

    act(() => timeout.fire());

    await findRetryButton();
    expect(screen.getByText(UNREACHABLE_TEXT)).toBeTruthy();
    expect(signInForm()).toBeNull();
  });
});

describe('later expiry of the session', () => {
  // Die App fragt nur nach, wenn die Person zur Seite zurückkehrt, nie nach der Uhr. Beide Wege zurück werden
  // ausgelöst; welchen die App nutzt, ist ihre Sache.
  function returnToPage(): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    fireEvent(document, new Event('visibilitychange'));
    fireEvent.focus(window);
  }

  // Die Hülle hängt ihre Zuhörer erst in einem Effekt nach dem Zeichnen an; der Abmelde-Knopf steht schon vorher
  // im Baum. Eine einzelne Rückkehr direkt danach kann deshalb ins Leere gehen — wie lange, hängt an der Last.
  // Wiederholt wird, bis die App den Server tatsächlich erneut fragt.
  async function returnUntilAsked(server: ReturnType<typeof stubOperatorServer>): Promise<void> {
    const before = server.to('GET', SESSION_PATH).length;
    await waitFor(() => {
      returnToPage();
      expect(server.to('GET', SESSION_PATH).length).toBeGreaterThan(before);
    });
  }

  it('leads to the sign-in page with the expired-session hint once the session query answers 401', async () => {
    const server = stubOperatorServer({ session: 200 });
    render(<OperatorApp />);
    await findSignOutButton();

    server.session = 401;
    await returnUntilAsked(server);

    await findSignInForm();
    expect(screen.getAllByText('Bitte neu anmelden.').length).toBeGreaterThan(0);
    expect(
      screen.getAllByText('Deine Sitzung ist abgelaufen oder wurde beendet.').length,
    ).toBeGreaterThan(0);
    expect(signOutButton()).toBeNull();
  });

  it.each([
    ['a network error', 'network-error'],
    ['500', 500],
    ['200 with a body that confirms no session', rawReply(200, '{"signed_in":false}')],
    ['200 without JSON', rawReply(200, 'kein JSON')],
    ['an unexpected failure', 'crash'],
  ] satisfies [string, Reply][])(
    'keeps the shell when the session query on return brings %s',
    async (_name, reply) => {
      const server = stubOperatorServer({ session: 200 });
      render(<OperatorApp />);
      await findSignOutButton();

      server.session = reply;

      await waitFor(() => {
        returnToPage();
        expect(server.to('GET', SESSION_PATH).length).toBeGreaterThan(1);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(signOutButton()).not.toBeNull();
      expect(signInForm()).toBeNull();
      expect(retryButton()).toBeNull();
    },
  );

  it('gives up the query on return when the page goes away', async () => {
    const server = stubOperatorServer({ session: 200 });
    const { unmount } = render(<OperatorApp />);
    await findSignOutButton();

    server.session = deferred();
    // Wiederholt, bis die Hülle zuhört: Ihre Zuhörer hängen erst nach dem Zeichnen.
    await waitFor(() => {
      returnToPage();
      expect(server.to('GET', SESSION_PATH).length).toBeGreaterThan(1);
    });
    unmount();

    expect(server.to('GET', SESSION_PATH).at(-1)?.signal?.aborted).toBe(true);
  });

  it('shows the expired-session hint without a live role of its own', async () => {
    const server = stubOperatorServer({ session: 200 });
    render(<OperatorApp />);
    await findSignOutButton();

    server.session = 401;
    await waitFor(() => {
      returnToPage();
      expect(signInForm()).not.toBeNull();
    });

    // Angesagt wird der Hinweis über die dauerhafte Region; eine eigene Rolle ließe ihn doppelt vorlesen.
    const hint = screen.getByText(EXPIRED_TITLE, { selector: 'b' });
    expect(hint.closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();
  });

  it('removes the expired-session hint on the first submit', async () => {
    const server = stubOperatorServer({ session: 200, signIn: 401 });
    render(<OperatorApp />);
    await findSignOutButton();

    server.session = 401;
    await waitFor(() => {
      returnToPage();
      expect(signInForm()).not.toBeNull();
    });
    expect(screen.queryByText(EXPIRED_TITLE, { selector: 'b' })).not.toBeNull();

    await signInThroughForm();

    await waitFor(() => expect(screen.queryByText(EXPIRED_TITLE, { selector: 'b' })).toBeNull());
  });

  it('shows the expired-session hint in a status region', async () => {
    const server = stubOperatorServer({ session: 200 });
    render(<OperatorApp />);
    await findSignOutButton();

    server.session = 401;
    await returnUntilAsked(server);

    await waitFor(() => {
      const statuses = [...document.querySelectorAll('[role="status"], [aria-live="polite"]')];
      expect(statuses.map((s) => s.textContent ?? '').join(' ')).toContain('Bitte neu anmelden.');
    });
  });
});

describe('no polling', () => {
  // Fake-Uhr ohne waitFor: Testing Library erkennt die Fake-Uhr von Vitest nicht. Stattdessen werden Zusagen und
  // Uhr innerhalb von `act` weitergeschoben.
  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
    }
  }

  const NINE_HOURS_MS = 9 * 60 * 60 * 1000;
  const FAKED = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] as const;

  it('sends no further request from the shell while the clock runs and nobody acts', async () => {
    vi.useFakeTimers({ toFake: [...FAKED] });
    const server = stubOperatorServer({ session: 200 });
    render(<OperatorApp />);
    await settle();
    expect(signOutButton()).not.toBeNull();
    const before = server.requests.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(NINE_HOURS_MS);
    });

    expect(server.requests.length).toBe(before);
  });

  it('sends no further request from the sign-in page while the clock runs and nobody acts', async () => {
    vi.useFakeTimers({ toFake: [...FAKED] });
    const server = stubOperatorServer({ session: 401 });
    render(<OperatorApp />);
    await settle();
    expect(signInForm()).not.toBeNull();
    const before = server.requests.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(NINE_HOURS_MS);
    });

    expect(server.requests.length).toBe(before);
  });
});
