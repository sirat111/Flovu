import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import type { AppProps } from './App';
import {
  ALEX,
  areaTile,
  emptyOrdersApi,
  fakeAuth,
  findChoice,
  newOrderApi,
  OWNER,
  openDraftWithItem,
  sessionOf,
  signInWithPin,
  tapLogo,
} from './area/area.test-support';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { OwnerShell } from './owner/OwnerShell';
import { createWorkHolds } from './pwa/work-holds';

// Inhaberbereich (ADR 0050 Punkt 4, 5): Person und PIN wie die Annahme, die Rolle kommt vom Server. Der
// Eintritt ersetzt eine Annahme-Sitzung, das Verlassen über das Logo beendet die Inhaber-Sitzung. Die
// Oberfläche nachgeladen und ehrlich leer. APIs hereingereicht, erfundene Testdaten.

const PIN = ['1', '3', '5', '7'];
const loadOwnerShell = () => Promise.resolve({ default: OwnerShell });

function renderApp(auth = fakeAuth(), extra: Partial<AppProps> = {}) {
  const view = render(
    <App
      api={auth.api}
      ordersApi={emptyOrdersApi}
      newOrderApi={newOrderApi}
      loadOwnerShell={loadOwnerShell}
      {...extra}
    />,
  );
  return { auth, view };
}

async function ownerSignIn(): Promise<void> {
  await findChoice();
  fireEvent.click(areaTile('Inhaber'));
  await screen.findByRole('heading', { name: 'Inhaber anmelden' });
  await signInWithPin(/Inhaber Test/, PIN);
}

async function findOwnerArea(): Promise<HTMLElement> {
  return screen.findByRole('heading', { name: 'Inhaberbereich' });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Inhaber anmelden', () => {
  it('zeigt nur Inhaber-Personen und den Weg zum neuen Link', async () => {
    renderApp();
    await findChoice();
    fireEvent.click(areaTile('Inhaber'));

    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    const main = screen.getByRole('main');
    await within(main).findByRole('button', { name: /Inhaber Test/ });
    expect(within(main).queryByRole('button', { name: /Aushilfe Alex/ })).toBeNull();
    expect(screen.getByText(/PIN vergessen: fluvo schickt dir einen neuen Link\./)).toBeDefined();
  });

  it('öffnet nach Person und PIN den Inhaberbereich, keine Annahme', async () => {
    const { auth } = renderApp();

    await ownerSignIn();

    const heading = await findOwnerArea();
    expect(auth.calls.login).toEqual([OWNER.user_id]);
    expect(window.location.pathname).toBe('/inhaber');
    expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Neue Bestellung' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('ist ehrlich leer und erfindet keine Inhalte', async () => {
    renderApp();
    await ownerSignIn();

    await findOwnerArea();
    expect(screen.getByRole('main').textContent).toContain('noch im Aufbau');
    expect(within(screen.getByRole('main')).queryAllByRole('link')).toHaveLength(0);
  });

  it('bleibt nach dem Neuladen auf der Adresse des Bereichs drin', async () => {
    window.history.replaceState(null, '', '/inhaber');
    renderApp(fakeAuth(sessionOf(OWNER)));

    await findOwnerArea();
  });

  it('öffnet die Adresse des Bereichs nie für eine Annahme-Sitzung', async () => {
    window.history.replaceState(null, '', '/inhaber');
    renderApp(fakeAuth(sessionOf(ALEX)));

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { name: 'Inhaberbereich' })).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('der Inhaber an der Annahme bleibt in der Annahme, auch nach dem Neuladen', async () => {
    renderApp(fakeAuth(sessionOf(OWNER)));

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { name: 'Inhaberbereich' })).toBeNull();
  });

  it('sagt beim Aufstieg aus der Annahme vorab, wer abgemeldet wird, nie als Fehler', async () => {
    const { auth } = renderApp(fakeAuth(sessionOf(ALEX)));
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    tapLogo();
    await findChoice();
    fireEvent.click(areaTile('Inhaber'));

    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    const note = await screen.findByText(/Aushilfe Alex \(erfunden\) ist angemeldet seit/);
    expect(note.closest('.note--info')).not.toBeNull();
    expect(screen.getByText(/Wer sich jetzt anmeldet, übernimmt das Tablet/)).toBeDefined();
    expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull();

    await signInWithPin(/Inhaber Test/, PIN);
    await findOwnerArea();
    expect(screen.queryByRole('alert')?.textContent ?? '').toBe('');
    expect(auth.session?.user.role).toBe('owner');
  });

  it('Logo vor der PIN: die Annahme-Sitzung bleibt unberührt', async () => {
    const { auth } = renderApp(fakeAuth(sessionOf(ALEX)));
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    tapLogo();
    await findChoice();
    fireEvent.click(areaTile('Inhaber'));
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    tapLogo();

    await findChoice();
    expect(auth.calls.logout).toBe(0);
    fireEvent.click(areaTile('Annahme'));
    await screen.findByRole('group', { name: 'Neue Bestellung' });
  });
});

describe('Zugang verweigert', () => {
  // Der Filter zeigt einer Aushilfe keine Person zum Antippen; das hier ist die Verteidigung, wenn die
  // Rolle im Client veraltet ist oder inzwischen geändert wurde.
  it('meldet ab, zeigt den Hinweis auf der Wahl und öffnet nichts', async () => {
    const auth = fakeAuth();
    auth.people = [{ ...ALEX, role: 'owner' }];
    auth.roleOnLogin = 'annahme';
    renderApp(auth);

    await findChoice();
    fireEvent.click(areaTile('Inhaber'));
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    await signInWithPin(/Aushilfe Alex/, PIN);

    await findChoice();
    expect(await screen.findByText('Zugang verweigert.')).toBeDefined();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain('Zugang verweigert.'),
    );
    expect(auth.calls.logout).toBe(1);
    expect(auth.session).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Inhaberbereich' })).toBeNull();
    expect(areaTile('Annahme').textContent).not.toContain('ist angemeldet');
  });

  it('sagt es, wenn das Abmelden scheitert: die Person bleibt nie ohne Hinweis angemeldet', async () => {
    const auth = fakeAuth();
    auth.people = [{ ...ALEX, role: 'owner' }];
    auth.roleOnLogin = 'annahme';
    auth.logoutReply = { status: 'network' };
    renderApp(auth);

    await findChoice();
    fireEvent.click(areaTile('Inhaber'));
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    await signInWithPin(/Aushilfe Alex/, PIN);

    await findChoice();
    expect(await screen.findByText('Zugang verweigert.')).toBeDefined();
    expect(
      screen.getByText(/Aushilfe Alex \(erfunden\) ist weiter in der Annahme angemeldet/),
    ).toBeDefined();
    expect(areaTile('Annahme').textContent).toContain('ist angemeldet');
  });

  it('lässt eine Sitzung, die ihre Rolle verliert, nicht im Inhaberbereich', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth);
    await findOwnerArea();

    auth.session = sessionOf(ALEX);
    window.dispatchEvent(new Event('focus'));

    await findChoice();
    expect(await screen.findByText('Zugang verweigert.')).toBeDefined();
  });
});

describe('Inhaberbereich verlassen', () => {
  it('beendet über das Logo die Sitzung und bestätigt es auf der Wahl', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth);
    await findOwnerArea();

    tapLogo();

    await findChoice();
    expect(auth.calls.logout).toBe(1);
    expect(auth.session).toBeNull();
    expect(window.location.pathname).toBe('/');
    expect(areaTile('Annahme').textContent).not.toContain('ist angemeldet');
    expect(await screen.findByText('Inhaber Test (erfunden) abgemeldet.', { selector: '.toast' }));
  });

  it('bleibt, wenn das Abmelden scheitert, und bietet „Erneut versuchen“', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    auth.logoutReply = { status: 'network' };
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth);
    await findOwnerArea();

    tapLogo();

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('nicht geklappt'));
    expect(screen.getByRole('heading', { name: 'Inhaberbereich' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Wähle deinen Bereich' })).toBeNull();

    auth.logoutReply = null;
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    await findChoice();
    expect(auth.calls.logout).toBe(2);
    expect(auth.session).toBeNull();
  });

  it('zählt eine schon beendete Sitzung als abgemeldet', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    auth.logoutReply = { status: 'unauthenticated' };
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth);
    await findOwnerArea();

    tapLogo();

    await findChoice();
  });

  it('schickt bei doppeltem Tipp nur ein Abmelden ab', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth);
    await findOwnerArea();

    const logo = screen.getByRole('button', { name: /Zur Bereichswahl/ });
    fireEvent.click(logo);
    fireEvent.click(logo);

    await findChoice();
    expect(auth.calls.logout).toBe(1);
  });

  it('hält das laufende Abmelden gegen ein Neuladen fest', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    const holds = createWorkHolds();
    let finish: (() => void) | undefined;
    const api = {
      ...auth.api,
      logout: () =>
        new Promise<{ readonly status: 'ok' }>((resolve) => {
          finish = () => resolve({ status: 'ok' });
        }),
    };
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth, { api, workHolds: holds });
    await findOwnerArea();
    expect(holds.isHeld()).toBe(false);

    tapLogo();

    await waitFor(() => expect(holds.isHeld()).toBe(true));
    finish?.();
    await findChoice();
    expect(holds.isHeld()).toBe(false);
  });

  it('führt bei abgelaufener Inhaber-Sitzung auf die Inhaber-Anmeldung mit Hinweis', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth);
    await findOwnerArea();

    auth.session = null;
    window.dispatchEvent(new Event('focus'));

    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    expect(screen.getByText('Bitte neu anmelden.')).toBeDefined();
  });
});

describe('Entwürfe über den Inhaberbereich hinweg (ADR 0042)', () => {
  it('überleben Annahme → Logo → Inhaber → Logo → Wahl → Annahme mit neuer Anmeldung', async () => {
    const { auth } = renderApp(fakeAuth(sessionOf(ALEX)));

    await openDraftWithItem();
    tapLogo();
    await findChoice();
    fireEvent.click(areaTile('Inhaber'));
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    await signInWithPin(/Inhaber Test/, PIN);
    await findOwnerArea();

    tapLogo();
    await findChoice();
    expect(auth.calls.logout).toBe(1);
    expect(screen.getByText('1 offene Eingabe bleibt erhalten.')).toBeDefined();

    fireEvent.click(areaTile('Annahme'));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });
    await signInWithPin(/Aushilfe Alex/, ['2', '5', '8', '0']);

    fireEvent.click(await screen.findByRole('button', { name: 'Offene Eingabe' }));
    const list = await screen.findByRole('list', { name: 'Positionen' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  });

  it('bleiben auch beim gescheiterten Abmelden und einer Verweigerung erhalten', async () => {
    const auth = fakeAuth(sessionOf(ALEX));
    renderApp(auth);
    await openDraftWithItem();
    tapLogo();
    await findChoice();
    auth.people = [{ ...ALEX, role: 'owner' }];
    auth.roleOnLogin = 'annahme';
    fireEvent.click(areaTile('Inhaber'));
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    await signInWithPin(/Aushilfe Alex/, PIN);

    await findChoice();
    expect(await screen.findByText('Zugang verweigert.')).toBeDefined();
    expect(screen.getByText('1 offene Eingabe bleibt erhalten.')).toBeDefined();
  });
});

describe('Nachladen scheitert', () => {
  it('zeigt einen Fehler mit „Erneut versuchen“ statt eines ewigen Spinners; Logo bleibt', async () => {
    let attempts = 0;
    const auth = fakeAuth(sessionOf(OWNER));
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth, {
      loadOwnerShell: () => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error('chunk nicht ladbar'))
          : Promise.resolve({ default: OwnerShell });
      },
    });

    const heading = await screen.findByRole('heading', {
      name: 'Der Inhaberbereich lädt gerade nicht.',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByRole('button', { name: /Zur Bereichswahl/ })).toBeDefined();
    expect(screen.queryByText('Einen Moment…')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    await findOwnerArea();
    expect(attempts).toBe(2);
  });

  it('lässt sich auch im Fehlerzustand über das Logo verlassen', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth, { loadOwnerShell: () => Promise.reject(new Error('chunk nicht ladbar')) });

    await screen.findByRole('heading', { name: 'Der Inhaberbereich lädt gerade nicht.' });
    tapLogo();

    await findChoice();
    expect(auth.calls.logout).toBe(1);
  });

  it('zeigt während des Nachladens einen Zwischenstand mit Logo', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    window.history.replaceState(null, '', '/inhaber');
    renderApp(auth, { loadOwnerShell: () => new Promise(() => undefined) });

    expect(await screen.findByText('Einen Moment…')).toBeDefined();
    expect(await screen.findByRole('button', { name: /Zur Bereichswahl/ })).toBeDefined();
  });
});
