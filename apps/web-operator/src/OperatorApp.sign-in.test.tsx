import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OperatorSignInBodySchema } from '@fluvo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { OperatorApp } from './OperatorApp';
import {
  deferred,
  type Reply,
  SESSION_PATH,
  stubOperatorServer,
} from '../test/operator-server-double';
import {
  codeField,
  describedText,
  fillSignIn,
  findSignInForm,
  findSignOutButton,
  loginField,
  passwordField,
  recordLiveEntries,
  signInThroughForm,
  submitButton,
  TEST_CODE,
  TEST_LOGIN,
  TEST_PASSWORD,
} from '../test/operator-screens';

// Anmeldung in einem Schritt (ADR 0070 Punkt 2 bis 4) nach dem bestätigten Entwurf `prototyp/betreiber-anmeldung`:
// Name, Passwort und Code, ein POST, eine einzige Meldung für jeden Fehlschlag, eine eigene nur für die Bremse.

const FAILED_TITLE = 'Anmeldung nicht möglich.';
const FAILED_TEXT = 'Prüfe Name, Passwort und Code.';
const THROTTLED_TITLE = 'Zu viele Versuche.';
const THROTTLED_TEXT = 'Bitte später erneut versuchen.';
const UNAVAILABLE_TITLE = 'Server nicht erreichbar.';
const UNAVAILABLE_TEXT = 'Bitte später erneut versuchen.';

async function renderSignInPage(signIn: Reply = 204) {
  const server = stubOperatorServer({ session: 401, signIn });
  render(<OperatorApp />);
  const form = await findSignInForm();
  return { server, form };
}

describe('sign-in form', () => {
  it('labels its three fields visibly and asks the browser for the matching autofill', async () => {
    await renderSignInPage();

    expect(loginField().getAttribute('autocomplete')).toBe('username');
    expect(passwordField().getAttribute('autocomplete')).toBe('current-password');
    expect(passwordField().type).toBe('password');
    expect(codeField().getAttribute('autocomplete')).toBe('one-time-code');
    // Sichtbare Beschriftung, kein Platzhalter als Label.
    for (const field of [loginField(), passwordField(), codeField()]) {
      const label = document.querySelector(`label[for="${field.id}"]`);
      expect(label, `Label für ${field.id}`).not.toBeNull();
    }
  });

  it('offers a numeric keyboard for the code and does not cut a pasted code short', async () => {
    await renderSignInPage();

    expect(codeField().getAttribute('inputmode')).toBe('numeric');
    expect(codeField().hasAttribute('maxlength')).toBe(false);
  });

  it('marks all three fields as required and posts the form', async () => {
    const { form } = await renderSignInPage();

    expect(form.getAttribute('method')).toBe('post');
    for (const field of [loginField(), passwordField(), codeField()]) {
      expect(field.getAttribute('aria-required'), field.id).toBe('true');
    }
  });

  it('sends a pasted code with a space as six digits', async () => {
    const { server, form } = await renderSignInPage();

    fillSignIn({ code: '246 810' });
    fireEvent.click(submitButton(form));

    await waitFor(() => expect(server.to('POST', SESSION_PATH)).toHaveLength(1));
    const [request] = server.to('POST', SESSION_PATH);
    expect(JSON.parse(request?.body ?? 'null')).toMatchObject({ code: '246810' });
  });
});

describe('submitting the sign-in form', () => {
  it('sends exactly one JSON POST to the session route with name, password and code', async () => {
    const { server } = await renderSignInPage();

    await signInThroughForm();

    await waitFor(() => expect(server.to('POST', SESSION_PATH)).toHaveLength(1));
    const [request] = server.to('POST', SESSION_PATH);
    expect(request?.headers.get('content-type')?.split(';')[0]?.trim()).toBe('application/json');
    const body = OperatorSignInBodySchema.parse(JSON.parse(request?.body ?? 'null'));
    expect(body).toEqual({ login: TEST_LOGIN, password: TEST_PASSWORD, code: TEST_CODE });
  });

  it('lets the session cookie travel with the request', async () => {
    const { server } = await renderSignInPage();

    await signInThroughForm();

    await waitFor(() => expect(server.to('POST', SESSION_PATH)).toHaveLength(1));
    // Ohne Angabe schickt fetch Cookies an die eigene Herkunft; nur `omit` ließe das Cookie zurück.
    expect(server.to('POST', SESSION_PATH)[0]?.credentials).not.toBe('omit');
  });

  it('marks the button busy while the check runs and ignores a second submit', async () => {
    const pending = deferred();
    const { server, form } = await renderSignInPage(pending);

    fillSignIn();
    fireEvent.click(submitButton(form));
    await waitFor(() => expect(submitButton(form).getAttribute('aria-busy')).toBe('true'));

    fireEvent.click(submitButton(form));
    fireEvent.submit(form);
    expect(server.to('POST', SESSION_PATH)).toHaveLength(1);

    pending.resolve(204);
    await findSignOutButton();
    expect(server.to('POST', SESSION_PATH)).toHaveLength(1);
  });
});

describe('successful sign-in', () => {
  it('shows the shell and moves the focus to its main heading', async () => {
    stubOperatorServer({ session: 401, signIn: 204 });
    render(<OperatorApp />);
    await findSignInForm();

    await signInThroughForm();

    await findSignOutButton();
    const heading = screen.getByRole('heading', { level: 1, name: 'Betreiber-Bereich' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('announces the sign-in in a live region', async () => {
    stubOperatorServer({ session: 401, signIn: 204 });
    render(<OperatorApp />);
    await findSignInForm();
    const said = recordLiveEntries();

    await signInThroughForm();

    await waitFor(() =>
      expect(said().some((entry) => entry.text.includes('Angemeldet'))).toBe(true),
    );
  });
});

describe('failed sign-in', () => {
  // Der Server antwortet bei jedem Fehlversuch gleich (401); die Seite verrät deshalb nicht, was falsch war. Eine
  // Eingabe, die der Server schon der Form nach abweist (400, etwa überlang), ist ebenfalls eine Absage der Angaben.
  // Nur diese Absagen heißen „Prüfe Name, Passwort und Code“; Netz- und Serverfehler haben eine eigene Meldung (unten).
  const FAILURES: readonly [string, Reply][] = [
    ['401', 401],
    ['400', 400],
  ];

  it.each(FAILURES)('shows the one failure message as an alert after %s', async (_name, reply) => {
    await renderSignInPage(reply);
    const said = recordLiveEntries();

    await signInThroughForm();

    await waitFor(() => {
      const alerts = said().filter((entry) => entry.alert);
      expect(alerts.some((entry) => entry.text.includes(FAILED_TITLE))).toBe(true);
      expect(alerts.some((entry) => entry.text.includes(FAILED_TEXT))).toBe(true);
    });
    expect(document.body.textContent).not.toContain(THROTTLED_TITLE);
    expect(screen.getAllByText(FAILED_TITLE).length).toBeGreaterThan(0);
  });

  it.each(FAILURES)('links the failure message to the fields after %s', async (_name, reply) => {
    await renderSignInPage(reply);

    await signInThroughForm();

    await waitFor(() => {
      for (const field of [loginField(), passwordField(), codeField()]) {
        expect(describedText(field), field.id).toContain(FAILED_TITLE);
      }
    });
  });

  it.each(FAILURES)(
    'clears password and code, keeps the name and focuses the password after %s',
    async (_name, reply) => {
      await renderSignInPage(reply);

      await signInThroughForm();

      await waitFor(() => expect(document.activeElement).toBe(passwordField()));
      expect(passwordField().value).toBe('');
      expect(codeField().value).toBe('');
      expect(loginField().value).toBe(TEST_LOGIN);
    },
  );

  it('lets the person try again after a failure', async () => {
    const { server } = await renderSignInPage(401);
    await signInThroughForm();
    await waitFor(() => expect(document.activeElement).toBe(passwordField()));

    server.signIn = 204;
    fillSignIn();
    const form = await findSignInForm();
    fireEvent.click(within(form).getByRole('button', { name: 'Anmelden' }));

    await findSignOutButton();
    expect(server.to('POST', SESSION_PATH)).toHaveLength(2);
  });
});

describe('sign-in while the server is unreachable', () => {
  // Kein Urteil über die Angaben: Netz, Zeitgrenze, Serverfehler und jede unerwartete Antwort sagen nichts darüber,
  // ob Name, Passwort und Code stimmen. Deshalb bleiben die Eingaben stehen und die Meldung schickt nicht zum Prüfen.
  const UNAVAILABLE: readonly [string, Reply][] = [
    ['a network error', 'network-error'],
    ['500', 500],
    ['503', 503],
    ['403', 403],
    ['415', 415],
    ['200', 200],
    ['an unexpected failure', 'crash'],
  ];

  it.each(UNAVAILABLE)('says the server is unreachable after %s', async (_name, reply) => {
    await renderSignInPage(reply);
    const said = recordLiveEntries();

    await signInThroughForm();

    await waitFor(() => {
      const alerts = said().filter((entry) => entry.alert);
      expect(alerts.some((entry) => entry.text.includes(UNAVAILABLE_TITLE))).toBe(true);
      expect(alerts.some((entry) => entry.text.includes(UNAVAILABLE_TEXT))).toBe(true);
    });
    expect(screen.getAllByText(UNAVAILABLE_TITLE).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain(FAILED_TEXT);
    expect(document.body.textContent).not.toContain(FAILED_TITLE);
  });

  it.each(UNAVAILABLE)(
    'keeps name, password and code and focuses the sign-in button after %s',
    async (_name, reply) => {
      const { form } = await renderSignInPage(reply);

      await signInThroughForm();

      await waitFor(() => expect(document.activeElement).toBe(submitButton(form)));
      expect(loginField().value).toBe(TEST_LOGIN);
      expect(passwordField().value).toBe(TEST_PASSWORD);
      expect(codeField().value).toBe(TEST_CODE);
      expect(submitButton(form).textContent).toBe('Anmelden');
      expect(submitButton(form).getAttribute('aria-busy')).toBeNull();
    },
  );

  it('lets the person send again once the server is back', async () => {
    const { server, form } = await renderSignInPage('crash');
    await signInThroughForm();
    await waitFor(() => expect(document.activeElement).toBe(submitButton(form)));

    server.signIn = 204;
    fireEvent.click(submitButton(form));

    await findSignOutButton();
    expect(server.to('POST', SESSION_PATH)).toHaveLength(2);
  });

  it('gives up a sign-in that runs out of time and says the server is unreachable', async () => {
    const timers: AbortController[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const controller = new AbortController();
      timers.push(controller);
      return controller.signal;
    });
    const { server, form } = await renderSignInPage(deferred());

    await signInThroughForm();
    await waitFor(() => expect(server.to('POST', SESSION_PATH)).toHaveLength(1));
    for (const controller of timers) {
      controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    }

    await waitFor(() => expect(document.activeElement).toBe(submitButton(form)));
    expect(screen.getAllByText(UNAVAILABLE_TITLE).length).toBeGreaterThan(0);
    expect(passwordField().value).toBe(TEST_PASSWORD);
  });
});

describe('throttled sign-in', () => {
  it('shows its own message on 429 without a word about name or password', async () => {
    await renderSignInPage(429);
    const said = recordLiveEntries();

    await signInThroughForm();

    await waitFor(() => {
      const alerts = said().filter((entry) => entry.alert);
      expect(alerts.some((entry) => entry.text.includes(THROTTLED_TITLE))).toBe(true);
      expect(alerts.some((entry) => entry.text.includes(THROTTLED_TEXT))).toBe(true);
    });
    const alerts = said()
      .filter((entry) => entry.alert)
      .map((entry) => entry.text)
      .join(' ');
    expect(alerts).not.toContain(FAILED_TITLE);
    expect(alerts).not.toContain('Name');
    expect(alerts).not.toContain('Passwort');
    expect(document.body.textContent).not.toContain(FAILED_TEXT);
  });
});
