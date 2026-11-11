import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LoginResult } from './api/auth';
import { App } from './App';
import {
  ALEX,
  areaTile,
  emptyOrdersApi,
  fakeAuth,
  findChoice,
  newOrderApi,
  OWNER,
  sessionOf,
} from './area/area.test-support';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import type { LockClock } from './signin-lock';

// Warnung und Sperre an der Anmeldeseite (ADR 0025: 5 Fehlversuche, 5 Minuten; Prototyp annahme-anmelden):
// der Server meldet die Sperre, die Oberfläche macht sie sichtbar und gibt nach 5 Minuten wieder frei. Keine
// Restversuchs-Zahl. Die Uhr wird hereingereicht. Erfundene Testdaten.

const LOCK_MS = 5 * 60 * 1000;

function fakeClock() {
  let now = 1_000_000;
  const timers: { at: number; run: () => void }[] = [];
  const clock: LockClock = {
    now: () => now,
    after(ms, run) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => {
        timers.splice(timers.indexOf(timer), 1);
      };
    },
  };
  return {
    clock,
    // Zeit laufen lassen, ohne die Zeitgeber auszulösen: so wirkt ein schlafendes Tablet.
    sleep(ms: number) {
      now += ms;
    },
    advance(ms: number) {
      now += ms;
      for (const timer of [...timers]) {
        if (timer.at <= now) {
          timers.splice(timers.indexOf(timer), 1);
          timer.run();
        }
      }
    },
  };
}

function digitKey(digit: string): HTMLElement {
  const keys = screen.getByRole('group', { name: 'Ziffernfeld' });
  return within(keys).getByRole('button', { name: digit });
}

function submitKey(): HTMLElement {
  return screen.getByRole('button', { name: 'Anmelden' });
}

function dotsOn(): number {
  return document.querySelectorAll('.dot--on').length;
}

async function openPinFor(person: RegExp): Promise<void> {
  await findChoice();
  fireEvent.click(areaTile('Annahme'));
  fireEvent.click(await within(screen.getByRole('main')).findByRole('button', { name: person }));
  await screen.findByRole('heading', { name: /^PIN für/ });
}

function renderApp(login: LoginResult, clock: LockClock) {
  const auth = fakeAuth();
  const api = { ...auth.api, login: async () => login };
  render(<App api={api} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} lockClock={clock} />);
  return auth;
}

function typePin(): void {
  for (const digit of ['1', '2', '3', '4']) fireEvent.click(digitKey(digit));
}

async function failLogin(): Promise<void> {
  typePin();
  fireEvent.click(submitKey());
  await waitFor(() => expect(dotsOn()).toBe(0));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Warnung nach einem Fehlversuch', () => {
  it('nennt die Regel, ohne Restversuche zu zählen', async () => {
    const { clock } = fakeClock();
    renderApp({ status: 'invalid' }, clock);
    await openPinFor(/Aushilfe Alex/);

    await failLogin();

    const said = screen.getByRole('alert').textContent ?? '';
    expect(said).toContain('PIN stimmt nicht.');
    expect(said).toContain('Nach 5 falschen Versuchen ist Anmelden für 5 Minuten gesperrt.');
    expect(said).not.toMatch(/noch \d|verbleib/i);
    expect(digitKey('1').hasAttribute('aria-disabled')).toBe(false);
  });
});

describe('Sperre', () => {
  it('sperrt Ziffern und „Anmelden“ erkennbar und nennt den Weg', async () => {
    const { clock } = fakeClock();
    renderApp({ status: 'locked' }, clock);
    await openPinFor(/Aushilfe Alex/);

    await failLogin();

    await waitFor(() => expect(submitKey().getAttribute('aria-disabled')).toBe('true'));
    for (const key of ['0', '1', '9']) {
      expect(digitKey(key).getAttribute('aria-disabled')).toBe('true');
      expect(digitKey(key).hasAttribute('disabled')).toBe(false);
    }
    expect(screen.getByRole('button', { name: 'Löschen' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    const said = screen.getByRole('alert').textContent ?? '';
    expect(said).toContain('Anmelden ist gesperrt. In 5 Minuten noch einmal versuchen.');
    expect(said).toContain('PIN vergessen: Der Inhaber setzt sie neu.');
    expect(said).not.toMatch(/noch \d|verbleib/i);
  });

  it('nimmt keine Ziffer an, weder per Tipp noch per Tastatur', async () => {
    const { clock } = fakeClock();
    renderApp({ status: 'locked' }, clock);
    await openPinFor(/Aushilfe Alex/);
    await failLogin();

    fireEvent.click(digitKey('7'));
    fireEvent.keyDown(document, { key: '7' });

    expect(dotsOn()).toBe(0);
  });

  it('sagt beim Tipp auf eine gesperrte Ziffer den Grund', async () => {
    const { clock } = fakeClock();
    renderApp({ status: 'locked' }, clock);
    await openPinFor(/Aushilfe Alex/);
    await failLogin();

    fireEvent.click(digitKey('7'));

    await waitFor(() =>
      expect(document.querySelector('[aria-live="polite"].visually-hidden')?.textContent).toContain(
        'Anmelden ist gesperrt',
      ),
    );
  });

  it('schickt während der Sperre keine Anmeldung ab', async () => {
    const { clock } = fakeClock();
    const auth = fakeAuth();
    let logins = 0;
    render(
      <App
        api={{
          ...auth.api,
          login: async () => {
            logins += 1;
            return { status: 'locked' };
          },
        }}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        lockClock={clock}
      />,
    );
    await openPinFor(/Aushilfe Alex/);
    await failLogin();
    expect(logins).toBe(1);

    fireEvent.click(submitKey());
    fireEvent.keyDown(document, { key: 'Enter' });

    expect(logins).toBe(1);
  });

  it('gibt nach 5 Minuten wieder frei und sagt es', async () => {
    const { clock, advance } = fakeClock();
    renderApp({ status: 'locked' }, clock);
    await openPinFor(/Aushilfe Alex/);
    await failLogin();

    act(() => advance(LOCK_MS - 1));
    expect(digitKey('1').getAttribute('aria-disabled')).toBe('true');

    act(() => advance(1));

    await waitFor(() => expect(digitKey('1').hasAttribute('aria-disabled')).toBe(false));
    expect(screen.getByRole('alert').textContent).toBe('');
    expect(screen.queryByText('Zu viele falsche Versuche.')).toBeNull();
    expect(document.querySelector('[aria-live="polite"].visually-hidden')?.textContent).toContain(
      'Anmelden geht wieder.',
    );

    typePin();
    expect(dotsOn()).toBe(4);
    expect(submitKey().hasAttribute('aria-disabled')).toBe(true);
    expect(submitKey().getAttribute('aria-disabled')).toBe('false');
  });

  it('gibt ein Tablet nach dem Schlaf frei, auch wenn der Zeitgeber nicht lief', async () => {
    const { clock, sleep } = fakeClock();
    renderApp({ status: 'locked' }, clock);
    await openPinFor(/Aushilfe Alex/);
    await failLogin();

    sleep(LOCK_MS);
    fireEvent.click(digitKey('1'));

    await waitFor(() => expect(dotsOn()).toBe(1));
    expect(digitKey('1').hasAttribute('aria-disabled')).toBe(false);
  });

  it('sperrt die Person auch nach dem Umweg über eine andere Person und die Wahl', async () => {
    const { clock } = fakeClock();
    const auth = fakeAuth();
    auth.people = [ALEX, { ...OWNER, role: 'annahme' }];
    const api = { ...auth.api, login: async (): Promise<LoginResult> => ({ status: 'locked' }) };
    render(
      <App api={api} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} lockClock={clock} />,
    );
    await openPinFor(/Aushilfe Alex/);
    await failLogin();

    fireEvent.click(screen.getByRole('button', { name: 'Andere Person' }));
    fireEvent.click(
      await within(screen.getByRole('main')).findByRole('button', { name: /Inhaber Test/ }),
    );
    await screen.findByRole('heading', { name: /^PIN für Inhaber Test/ });
    expect(digitKey('1').hasAttribute('aria-disabled')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Zur Bereichswahl/ }));
    await openPinFor(/Aushilfe Alex/);
    await waitFor(() => expect(digitKey('1').getAttribute('aria-disabled')).toBe('true'));
    expect(screen.getByText('Zu viele falsche Versuche.')).toBeDefined();
  });
});

describe('Bestätigung beim Abmelden', () => {
  it('sagt „<Name> abgemeldet.“ auf der Personenliste', async () => {
    const auth = fakeAuth(sessionOf(ALEX));
    render(<App api={auth.api} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} />);
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/ }));

    fireEvent.click(
      await screen.findByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' }),
    );

    await waitFor(() => expect(auth.session).toBeNull());
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });
    expect(
      await screen.findByText('Aushilfe Alex (erfunden) abgemeldet.', { selector: '.toast' }),
    ).toBeDefined();
    await waitFor(() =>
      expect(
        [...document.querySelectorAll('[aria-live="polite"]')].some(
          (region) => region.textContent === 'Aushilfe Alex (erfunden) abgemeldet.',
        ),
      ).toBe(true),
    );
  });

  it('sagt es nicht, wenn das Abmelden scheitert', async () => {
    const auth = fakeAuth(sessionOf(ALEX));
    auth.logoutReply = { status: 'network' };
    render(<App api={auth.api} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} />);
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/ }));

    fireEvent.click(
      await screen.findByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' }),
    );

    await screen.findByText('Abmelden hat nicht geklappt.');
    expect(screen.queryByText('Aushilfe Alex (erfunden) abgemeldet.')).toBeNull();
  });

  it('bleibt beim Abmelden aus der Inhaber-Anmeldung auf der Inhaber-Anmeldung', async () => {
    const auth = fakeAuth(sessionOf(ALEX));
    render(<App api={auth.api} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} />);
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(screen.getByRole('button', { name: /Zur Bereichswahl/ }));
    await findChoice();
    fireEvent.click(areaTile('Inhaber'));
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' }),
    );

    await waitFor(() => expect(auth.session).toBeNull());
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    expect(
      await screen.findByText('Aushilfe Alex (erfunden) abgemeldet.', { selector: '.toast' }),
    ).toBeDefined();
  });
});

describe('Wortlaut „die PIN“', () => {
  it('heißt es auf der Anmeldeseite überall so', async () => {
    const { clock } = fakeClock();
    renderApp({ status: 'invalid' }, clock);
    await openPinFor(/Aushilfe Alex/);

    expect(screen.getByText(/dann die PIN eingeben\./)).toBeDefined();
    expect(screen.getByText(/PIN vergessen: Der Inhaber setzt sie neu\./)).toBeDefined();
    expect(screen.getByText('Die PIN hat mindestens 4 Ziffern.')).toBeDefined();
    expect(document.body.textContent).not.toMatch(/\b(den|der) PIN\b/i);
  });
});
