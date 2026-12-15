import { fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OperatorApp } from './OperatorApp';
import { SESSION_PATH, SIGN_OUT_PATH, stubOperatorServer } from '../test/operator-server-double';
import {
  alertText,
  findSignInForm,
  findSignOutButton,
  signInThroughForm,
  TEST_CODE,
  TEST_PASSWORD,
} from '../test/operator-screens';

// Nichts von Passwort, Code oder Sitzung landet im Browser-Speicher, in der Adresse oder in der Konsole (Regel 8,
// ADR 0071 Punkt 2). Die Sitzung steckt allein im HttpOnly-Cookie, das die Seite nie sieht.

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

function watchConsole(): () => string {
  const spies = CONSOLE_METHODS.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  return () =>
    spies
      .flatMap((spy) => spy.mock.calls.flat())
      .map((arg) => {
        if (typeof arg === 'string') return arg;
        if (arg instanceof Error) return `${arg.message} ${arg.stack ?? ''}`;
        try {
          return JSON.stringify(arg) ?? String(arg);
        } catch {
          return String(arg);
        }
      })
      .join('\n');
}

function expectNoTraces(startUrl: string, consoleText: string): void {
  expect(localStorage.length, 'localStorage').toBe(0);
  expect(sessionStorage.length, 'sessionStorage').toBe(0);
  expect(window.location.href).toBe(startUrl);
  expect(consoleText).not.toContain(TEST_PASSWORD);
  expect(consoleText).not.toContain(TEST_CODE);
}

describe('traces of a sign-in', () => {
  it('leaves nothing behind after a successful sign-in and sign-out', async () => {
    const startUrl = window.location.href;
    const consoleText = watchConsole();
    const server = stubOperatorServer({ session: 401, signIn: 204 });
    render(<OperatorApp />);

    await signInThroughForm();
    fireEvent.click(await findSignOutButton());
    await findSignInForm();

    expect(server.to('POST', SESSION_PATH)).toHaveLength(1);
    expect(server.to('POST', SIGN_OUT_PATH)).toHaveLength(1);
    // Nach der Anmeldung steht die Adresse der Startseite da, der Kundenliste; mehr kommt nicht hinzu.
    expectNoTraces(new URL('/kunden', startUrl).href, consoleText());
  });

  it.each([401, 429, 500, 'network-error'] as const)(
    'leaves nothing behind after a failed sign-in (%s)',
    async (reply) => {
      const startUrl = window.location.href;
      const consoleText = watchConsole();
      stubOperatorServer({ session: 401, signIn: reply });
      render(<OperatorApp />);

      await signInThroughForm();
      // Abgeschlossen ist der Versuch, sobald die Meldung angesagt ist; wohin der Fokus geht, hängt vom Fehler ab.
      await waitFor(() => expect(alertText().trim()).not.toBe(''));

      expectNoTraces(startUrl, consoleText());
    },
  );

  it('leaves nothing behind after the session expired', async () => {
    const startUrl = window.location.href;
    const consoleText = watchConsole();
    const server = stubOperatorServer({ session: 200 });
    render(<OperatorApp />);
    await findSignOutButton();

    server.session = 401;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    // Die Hülle hört erst nach dem Zeichnen auf die Rückkehr zur Seite; wiederholt wird, bis die App neu fragt.
    const before = server.to('GET', SESSION_PATH).length;
    await waitFor(() => {
      fireEvent(document, new Event('visibilitychange'));
      fireEvent.focus(window);
      expect(server.to('GET', SESSION_PATH).length).toBeGreaterThan(before);
    });
    await findSignInForm();

    expectNoTraces(startUrl, consoleText());
  });

  it('never puts password or code into a request URL', async () => {
    const server = stubOperatorServer({ session: 401, signIn: 401 });
    render(<OperatorApp />);

    await signInThroughForm();
    await waitFor(() => expect(server.to('POST', SESSION_PATH)).toHaveLength(1));

    const fetchMock = vi.mocked(fetch);
    const urls = fetchMock.mock.calls.map(([input]) =>
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    for (const url of urls) {
      expect(url).not.toContain(TEST_PASSWORD);
      expect(url).not.toContain(TEST_CODE);
    }
  });
});
