import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OperatorApp } from './OperatorApp';
import {
  deferred,
  type Reply,
  SIGN_OUT_PATH,
  stubOperatorServer,
} from '../test/operator-server-double';
import {
  findSignInForm,
  findSignOutButton,
  recordLiveEntries,
  signInForm,
  signOutButton,
} from '../test/operator-screens';

// Hülle nach der Anmeldung und Abmelden (ADR 0071 Punkt 2): Abmelden nur über POST mit JSON, danach die
// Anmelde-Seite. Schlägt es fehl, gilt die Sitzung nicht als beendet, und die Person erfährt es.

async function renderShell(signOut: Reply = 204) {
  const server = stubOperatorServer({ session: 200, signOut });
  render(<OperatorApp />);
  const button = await findSignOutButton();
  return { server, button };
}

describe('shell', () => {
  it('has a header with the sign-out button', async () => {
    await renderShell();

    const banner = screen.getByRole('banner');
    expect(within(banner).getByRole('button', { name: 'Abmelden' })).toBeTruthy();
  });
});

describe('signing out', () => {
  it('sends one JSON POST with an empty body to the sign-out route', async () => {
    const { server, button } = await renderShell();

    fireEvent.click(button);

    await waitFor(() => expect(server.to('POST', SIGN_OUT_PATH)).toHaveLength(1));
    const [request] = server.to('POST', SIGN_OUT_PATH);
    expect(request?.headers.get('content-type')?.split(';')[0]?.trim()).toBe('application/json');
    // Leer heißt hier: kein Inhalt oder ein leeres Objekt; beides nimmt der Server an.
    const body = request?.body;
    expect(body === undefined || body === '' || JSON.stringify(JSON.parse(body)) === '{}').toBe(
      true,
    );
    expect(request?.credentials).not.toBe('omit');
  });

  it('shows the sign-in page afterwards and says so', async () => {
    const { button } = await renderShell();
    const said = recordLiveEntries();

    fireEvent.click(button);

    await findSignInForm();
    expect(signOutButton()).toBeNull();
    await waitFor(() =>
      expect(said().some((entry) => entry.text.includes('Abgemeldet'))).toBe(true),
    );
  });

  it('shows the sign-in page when the server no longer knows the session', async () => {
    // 401 beim Abmelden: Die Sitzung ist auf dem Server schon weg, das Cookie gelöscht.
    const { button } = await renderShell(401);

    fireEvent.click(button);

    await findSignInForm();
    expect(signOutButton()).toBeNull();
  });

  it('says on the button that the sign-out is running', async () => {
    const pending = deferred();
    const { button } = await renderShell(pending);

    fireEvent.click(button);

    const busy = await screen.findByRole('button', { name: 'Wird abgemeldet …' });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    pending.resolve(204);
    await findSignInForm();
  });

  it('can be tried again after an unexpected failure', async () => {
    const { server, button } = await renderShell('crash');

    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getAllByText('Abmelden nicht möglich.').length).toBeGreaterThan(0),
    );
    const again = await findSignOutButton();
    expect(again.getAttribute('aria-busy')).toBeNull();

    server.signOut = 204;
    fireEvent.click(again);

    await findSignInForm();
    expect(server.to('POST', SIGN_OUT_PATH)).toHaveLength(2);
  });

  it.each([
    ['500', 500],
    ['403', 403],
    ['a network error', 'network-error'],
    ['an unexpected failure', 'crash'],
  ] satisfies [string, Reply][])(
    'does not swallow a failed sign-out (%s): the shell stays and an alert says so',
    async (_name, reply) => {
      const { button } = await renderShell(reply);
      const said = recordLiveEntries();

      fireEvent.click(button);

      await waitFor(() =>
        expect(said().some((entry) => entry.alert && entry.text.trim() !== '')).toBe(true),
      );
      expect(signOutButton()).not.toBeNull();
      expect(signInForm()).toBeNull();
    },
  );
});
