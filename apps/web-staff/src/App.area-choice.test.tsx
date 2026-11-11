import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTransportSignal } from './connectivity/transport-signal';
import { App } from './App';
import {
  ALEX,
  areaTile,
  emptyOrdersApi,
  fakeAuth,
  findChoice,
  LOGO_NAME,
  newOrderApi,
  openDraftWithItem,
  sessionOf,
  tapLogo,
} from './area/area.test-support';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { createWorkHolds } from './pwa/work-holds';

// Bereichswahl (ADR 0050 Punkt 4, Prototyp bereichswahl): fester Einstieg jedes Geräts, Tipp aufs Logo
// führt dorthin. Die Wahl gibt keine Rechte, ruft keinen Server und nimmt niemandem die offene Eingabe.
// APIs hereingereicht, erfundene Testdaten.

function renderApp(auth = fakeAuth()) {
  render(<App api={auth.api} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} />);
  return auth;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Bereichswahl beim Start', () => {
  it('erscheint mit Gerät und ohne Sitzung, ohne Personen zu laden', async () => {
    const auth = renderApp();

    await findChoice();
    expect(auth.calls.listPeople).toBe(0);
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/ })).toBeNull();
  });

  it('nennt beide Bereiche und was danach kommt, und setzt den Fokus auf die Überschrift', async () => {
    renderApp();

    const heading = await findChoice();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(areaTile('Annahme').textContent).toContain('Bestellungen annehmen');
    expect(areaTile('Inhaber').textContent).toContain('Karte, Zeiten, Tagesabschluss');
    expect(areaTile('Inhaber').textContent).not.toContain('Noch im Aufbau');
    expect(screen.getByText('Danach tippst du deinen Namen und deine PIN.')).toBeDefined();
  });

  it('führt nach dem Einfügen des Geräte-Codes zur Wahl', async () => {
    localStorage.clear();
    renderApp();

    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: 'geraet-erfunden-neu' },
    });
    fireEvent.click(screen.getByRole('button', { name: /einrichten/i }));

    await findChoice();
  });

  it('führt auch über einen Geräte-Code im Fragment zur Wahl', async () => {
    localStorage.clear();
    window.history.replaceState(null, '', '/#token=geraet-erfunden-link');
    renderApp();

    await findChoice();
    expect(window.location.hash).toBe('');
  });

  it('öffnet „Annahme“ zur Personenliste, ohne dass die Wahl eine Rolle vergibt', async () => {
    const auth = renderApp();

    await findChoice();
    fireEvent.click(areaTile('Annahme'));

    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });
    await within(screen.getByRole('main')).findByRole('button', { name: /Aushilfe Alex/ });
    expect(within(screen.getByRole('main')).getByRole('button', { name: /Inhaber Test/ }));
    expect(auth.calls.login).toEqual([]);
    expect(auth.session).toBeNull();
  });

  it('zeigt mit Sitzung direkt die Hülle statt der Wahl', async () => {
    renderApp(fakeAuth(sessionOf(ALEX)));

    await screen.findByRole('button', { name: LOGO_NAME });
    expect(screen.queryByRole('heading', { name: 'Wähle deinen Bereich' })).toBeNull();
  });
});

describe('Tipp aufs Logo', () => {
  it('führt aus der Hülle zur Wahl; die Annahme-Sitzung bleibt, „Annahme“ führt ohne PIN zurück', async () => {
    const auth = fakeAuth(sessionOf(ALEX));
    renderApp(auth);

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    const sessionChecks = auth.calls.getSession;
    tapLogo();

    await findChoice();
    expect(auth.calls.logout).toBe(0);
    expect(auth.calls.getSession).toBe(sessionChecks);
    expect(areaTile('Annahme').textContent).toContain('Aushilfe Alex (erfunden) ist angemeldet');
    expect(screen.getByText('Pizzeria Vorführung (erfunden)')).toBeDefined();
    expect(
      screen.getByText('Für den Inhaber-Bereich tippst du danach Namen und PIN.'),
    ).toBeDefined();

    fireEvent.click(areaTile('Annahme'));

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(auth.calls.login).toEqual([]);
    expect(auth.calls.listPeople).toBe(0);
  });

  it('kehrt in dieselbe Ansicht zurück, mit derselben Adresse', async () => {
    window.history.replaceState(null, '', '/neu');
    renderApp(fakeAuth(sessionOf(ALEX)));

    await screen.findByRole('group', { name: 'Offene Eingaben' });
    tapLogo();
    await findChoice();
    expect(window.location.pathname).toBe('/neu');

    fireEvent.click(areaTile('Annahme'));
    await screen.findByRole('group', { name: 'Offene Eingaben' });
  });

  it('auf „Neue Bestellung“: die offene Eingabe überlebt den Weg und die Wahl sagt es', async () => {
    renderApp(fakeAuth(sessionOf(ALEX)));

    await openDraftWithItem();
    const positions = within(screen.getByRole('list', { name: 'Positionen' })).getAllByRole(
      'listitem',
    );
    expect(positions).toHaveLength(1);

    tapLogo();
    await findChoice();
    expect(screen.getByText('1 offene Eingabe bleibt erhalten.')).toBeDefined();

    fireEvent.click(areaTile('Annahme'));

    const list = await screen.findByRole('list', { name: 'Positionen' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  });

  it('auf der Anmeldeseite: führt zur Wahl zurück, ohne Sitzung und ohne Anmeldung', async () => {
    const auth = renderApp();

    await findChoice();
    fireEvent.click(areaTile('Annahme'));
    await within(await screen.findByRole('main')).findByRole('button', { name: /Aushilfe Alex/ });
    tapLogo();

    await findChoice();
    expect(auth.calls.logout).toBe(0);
    expect(auth.calls.login).toEqual([]);
  });

  it('auf dem Personenwechsel: die angemeldete Person bleibt angemeldet', async () => {
    const auth = fakeAuth(sessionOf(ALEX));
    renderApp(auth);

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/ }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });
    tapLogo();

    await findChoice();
    expect(auth.calls.logout).toBe(0);
    expect(areaTile('Annahme').textContent).toContain('ist angemeldet');
  });

  it('ist eine echte Schaltfläche, die den Weg nennt', async () => {
    renderApp(fakeAuth(sessionOf(ALEX)));

    const logo = await screen.findByRole('button', { name: LOGO_NAME });
    expect(logo.tagName).toBe('BUTTON');
    expect(logo.getAttribute('title')).toBe('Zur Bereichswahl');
    expect(logo.textContent).toContain('fluvo');
  });
});

describe('Wahl ohne Verbindung', () => {
  const OFFLINE_REASON = 'Keine Verbindung. Anmelden geht erst wieder mit Internet.';

  function renderOffline(auth = fakeAuth()) {
    const transport = createTransportSignal();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        transport={transport}
        healthApi={{ check: async () => ({ status: 'unreachable' }) }}
        connectivityTicker={() => () => undefined}
      />,
    );
    return { auth, transport };
  }

  async function goOffline(transport: ReturnType<typeof createTransportSignal>): Promise<void> {
    await act(async () => {
      transport.report('unreachable');
      await Promise.resolve();
    });
  }

  it('sperrt beide Kacheln ohne Sitzung erkennbar und nennt den Grund beim Tippen', async () => {
    const { transport } = renderOffline();
    await findChoice();
    await goOffline(transport);

    await waitFor(() => expect(areaTile('Inhaber').getAttribute('aria-disabled')).toBe('true'));
    expect(areaTile('Annahme').getAttribute('aria-disabled')).toBe('true');
    expect(areaTile('Annahme').textContent).toContain('Erst wieder mit Internet');
    expect(areaTile('Annahme').hasAttribute('disabled')).toBe(false);

    fireEvent.click(areaTile('Inhaber'));

    expect(await screen.findAllByText(OFFLINE_REASON)).not.toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeDefined();
  });

  it('lässt die Annahme mit Sitzung erreichbar, den Inhaberbereich nicht', async () => {
    const { transport } = renderOffline(fakeAuth(sessionOf(ALEX)));
    await screen.findByRole('button', { name: LOGO_NAME });
    tapLogo();
    await findChoice();
    await goOffline(transport);

    await waitFor(() => expect(areaTile('Inhaber').getAttribute('aria-disabled')).toBe('true'));
    expect(areaTile('Annahme').hasAttribute('aria-disabled')).toBe(false);

    fireEvent.click(areaTile('Annahme'));
    await screen.findByRole('group', { name: 'Neue Bestellung' });
  });
});

describe('Bereichswahl und neue App-Fassung', () => {
  it('hält nichts fest: ein Neuladen auf der Wahl verliert nichts', async () => {
    const holds = createWorkHolds();
    render(
      <App
        api={fakeAuth().api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        workHolds={holds}
      />,
    );

    await findChoice();
    expect(holds.isHeld()).toBe(false);
  });
});
