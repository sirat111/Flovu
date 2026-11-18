import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvitationsApi, RedeemResult } from './api/invitations';
import { App } from './App';
import {
  areaTile,
  emptyOrdersApi,
  fakeAuth,
  findChoice,
  newOrderApi,
} from './area/area.test-support';
import { createTransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { createWorkHolds } from './pwa/work-holds';

// Aktivierungsseite (ADR 0050 Punkt 2, 3, 6; Prototyp aktivierung): das Einlösen richtet das Gerät ein. Der
// Token steht nur im Fragment und ist nach dem Lesen aus der Adresse weg. Ohne Link nur ein ehrlicher Hinweis,
// jede Ablehnung generisch. APIs hereingereicht, erfundene Testdaten.

const INVITE = 'einladung-erfunden';
const NEW_DEVICE_CODE = 'geraet-erfunden-neu';

function fakeInvitations(reply: RedeemResult = { status: 'ok', deviceToken: NEW_DEVICE_CODE }) {
  const calls: { token: string; pin: string }[] = [];
  const api: InvitationsApi = {
    async redeem(token, pin) {
      calls.push({ token, pin });
      return reply;
    },
  };
  return { api, calls };
}

function renderAt(
  url: string,
  invitations = fakeInvitations(),
  auth = fakeAuth(),
  extra: { readonly workHolds?: ReturnType<typeof createWorkHolds> } = {},
) {
  window.history.replaceState(null, '', url);
  render(
    <App
      api={auth.api}
      ordersApi={emptyOrdersApi}
      newOrderApi={newOrderApi}
      invitationsApi={invitations.api}
      {...extra}
    />,
  );
  return { invitations, auth };
}

function key(digit: string): HTMLElement {
  return within(screen.getByRole('group', { name: 'Ziffernfeld' })).getByRole('button', {
    name: digit,
  });
}

function typePin(pin: string): void {
  for (const digit of pin) fireEvent.click(key(digit));
}

async function setPinTwice(first: string, second: string): Promise<void> {
  await screen.findByRole('heading', { name: 'Wähle deine PIN' });
  typePin(first);
  fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
  await screen.findByRole('heading', { name: 'PIN noch einmal' });
  typePin(second);
  fireEvent.click(screen.getByRole('button', { name: 'Einrichten' }));
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Aktivierung ohne Link', () => {
  it('zeigt nur den ehrlichen Hinweis, kein E-Mail-Feld', async () => {
    const { invitations, auth } = renderAt('/einladung');

    await screen.findByRole('heading', { name: 'Du brauchst einen Link.' });
    expect(
      screen.getByText('flovu richtet dein Restaurant ein und schickt dir einen einmaligen Link.'),
    ).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Ziffernfeld' })).toBeNull();
    expect(invitations.calls).toEqual([]);
    expect(auth.calls.getSession).toBe(0);
  });

  it('nimmt das Format des Geräte-Codes nicht als Einladung an', async () => {
    const { invitations } = renderAt('/einladung#token=geraet-erfunden');

    await screen.findByRole('heading', { name: 'Du brauchst einen Link.' });
    expect(window.location.hash).toBe('');
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBeNull();
    expect(invitations.calls).toEqual([]);
  });

  it('bietet auf einem eingerichteten Gerät den Weg zur Wahl', async () => {
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
    renderAt('/einladung');

    fireEvent.click(await screen.findByRole('button', { name: 'Zur Bereichswahl' }));

    await findChoice();
    expect(window.location.pathname).toBe('/');
  });

  // Ein reiner Fragmentwechsel lädt die Seite nicht neu: Der Token bliebe sonst in der Adresse stehen.
  it('liest einen Link, der in dieselbe Seite eingefügt wird, und nimmt ihn aus der Adresse', async () => {
    const { invitations } = renderAt('/einladung');
    await screen.findByRole('heading', { name: 'Du brauchst einen Link.' });

    act(() => {
      window.location.hash = `#t=${INVITE}`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await screen.findByRole('heading', { name: 'Dein Restaurant einrichten' });
    expect(window.location.hash).toBe('');
    await setPinTwice('1357', '1357');
    await findChoice();
    expect(invitations.calls).toEqual([{ token: INVITE, pin: '1357' }]);
  });

  it('bietet ohne Gerät keinen Weg zur Wahl', async () => {
    renderAt('/einladung');

    await screen.findByRole('heading', { name: 'Du brauchst einen Link.' });
    expect(screen.queryByRole('button', { name: 'Zur Bereichswahl' })).toBeNull();
  });
});

describe('Aktivierung mit Link', () => {
  it('nimmt den Token sofort aus der Adresse, nie in Pfad oder Query, und zeigt ihn nie', async () => {
    renderAt(`/einladung#t=${INVITE}`);

    await screen.findByRole('heading', { name: 'Dein Restaurant einrichten' });
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(INVITE);
    expect(document.body.innerHTML).not.toContain(INVITE);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('fragt keine Sitzung ab: die Seite ist öffentlich', async () => {
    const { auth } = renderAt(`/einladung#t=${INVITE}`);

    await screen.findByRole('heading', { name: 'Wähle deine PIN' });
    expect(auth.calls.getSession).toBe(0);
    expect(auth.calls.listPeople).toBe(0);
  });

  it('richtet nach zweimal gleicher PIN das Gerät ein und führt zur Wahl', async () => {
    const { invitations, auth } = renderAt(`/einladung#t=${INVITE}`);

    await setPinTwice('1357', '1357');

    await findChoice();
    expect(invitations.calls).toEqual([{ token: INVITE, pin: '1357' }]);
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBe(NEW_DEVICE_CODE);
    expect(window.location.pathname).toBe('/');
    expect(window.location.hash).toBe('');
    expect(auth.calls.login).toEqual([]);
    expect(
      await screen.findByText('Dein Restaurant ist eingerichtet.', { selector: '.toast' }),
    ).toBeDefined();
    expect(areaTile('Annahme')).toBeDefined();
  });

  it('nennt den Schritt und führt mit „Zurück“ zur ersten PIN', async () => {
    renderAt(`/einladung#t=${INVITE}`);

    await screen.findByRole('heading', { name: 'Wähle deine PIN' });
    expect(screen.getByText('Schritt 1 von 2')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Zurück' })).toBeNull();
    typePin('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('heading', { name: 'PIN noch einmal' });
    expect(screen.getByText('Schritt 2 von 2')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));

    await screen.findByRole('heading', { name: 'Wähle deine PIN' });
  });

  it('sperrt „Weiter“ unter 4 Ziffern mit Grund und nimmt höchstens 6 an', async () => {
    renderAt(`/einladung#t=${INVITE}`);
    await screen.findByRole('heading', { name: 'Wähle deine PIN' });

    typePin('135');
    const next = screen.getByRole('button', { name: 'Weiter' });
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(next.hasAttribute('disabled')).toBe(false);
    fireEvent.click(next);
    await waitFor(() =>
      expect(document.querySelector('.activation [aria-live="polite"]')?.textContent).toContain(
        'Die PIN hat mindestens 4 Ziffern.',
      ),
    );
    expect(screen.getByRole('heading', { name: 'Wähle deine PIN' })).toBeDefined();

    typePin('79135');
    expect(document.querySelectorAll('.dot--on')).toHaveLength(6);
  });

  it('verlangt bei ungleichen PINs den Neuanfang und schickt nichts ab', async () => {
    const { invitations } = renderAt(`/einladung#t=${INVITE}`);

    await setPinTwice('1357', '1358');

    await screen.findByRole('heading', { name: 'Wähle deine PIN' });
    expect(screen.getByRole('alert').textContent).toContain('Die PINs stimmen nicht überein.');
    expect(document.querySelectorAll('.dot--on')).toHaveLength(0);
    expect(invitations.calls).toEqual([]);
  });

  it('schickt bei Doppeltipp nur einmal ab', async () => {
    const pending: ((reply: RedeemResult) => void)[] = [];
    let calls = 0;
    const api: InvitationsApi = {
      redeem: () =>
        new Promise((resolve) => {
          calls += 1;
          pending.push(resolve);
        }),
    };
    renderAt(`/einladung#t=${INVITE}`, { api, calls: [] });

    await setPinTwice('1357', '1357');
    fireEvent.click(screen.getByRole('button', { name: 'Einrichten' }));

    expect(calls).toBe(1);
    await screen.findAllByText('Wird eingerichtet.');
    await act(async () => {
      pending[0]?.({ status: 'ok', deviceToken: NEW_DEVICE_CODE });
      await Promise.resolve();
    });
    await findChoice();
  });

  it('bedient sich auch mit der Tastatur', async () => {
    renderAt(`/einladung#t=${INVITE}`);
    await screen.findByRole('heading', { name: 'Wähle deine PIN' });

    for (const digit of '1357') fireEvent.keyDown(document, { key: digit });
    expect(document.querySelectorAll('.dot--on')).toHaveLength(4);
    fireEvent.keyDown(document, { key: 'Backspace' });
    expect(document.querySelectorAll('.dot--on')).toHaveLength(3);
    fireEvent.keyDown(document, { key: '7' });
    fireEvent.keyDown(document, { key: 'Enter' });
    await screen.findByRole('heading', { name: 'PIN noch einmal' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await screen.findByRole('heading', { name: 'Wähle deine PIN' });
  });

  it('hält fest, solange der Token nur im Arbeitsspeicher liegt', async () => {
    const holds = createWorkHolds();
    renderAt(`/einladung#t=${INVITE}`, fakeInvitations(), fakeAuth(), { workHolds: holds });

    await screen.findByRole('heading', { name: 'Wähle deine PIN' });
    expect(holds.isHeld()).toBe(true);

    typePin('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('heading', { name: 'PIN noch einmal' });
    typePin('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Einrichten' }));

    await findChoice();
    await waitFor(() => expect(holds.isHeld()).toBe(false));
  });

  it('ohne Token hält sie nichts fest', async () => {
    const holds = createWorkHolds();
    renderAt('/einladung', fakeInvitations(), fakeAuth(), { workHolds: holds });

    await screen.findByRole('heading', { name: 'Du brauchst einen Link.' });
    expect(holds.isHeld()).toBe(false);
  });
});

describe('Ablehnung ohne Existenz-Auskunft', () => {
  it('zeigt eine generische Seite, kein Formular und keinen Grund', async () => {
    const { invitations } = renderAt(
      `/einladung#t=${INVITE}`,
      fakeInvitations({ status: 'invalid' }),
    );

    await setPinTwice('1357', '1357');

    await screen.findByRole('heading', { name: 'Dieser Link geht nicht.' });
    expect(screen.getByText('Bitte flovu um einen neuen Link.')).toBeDefined();
    expect(screen.queryByRole('group', { name: 'Ziffernfeld' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/abgelaufen|benutzt|verbraucht|unbekannt/i);
    expect(invitations.calls).toHaveLength(1);
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zur Bereichswahl' })).toBeNull();
  });

  it('bietet auf einem schon eingerichteten Gerät den Weg zur Wahl und behält dessen Code', async () => {
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden-alt');
    renderAt(`/einladung#t=${INVITE}`, fakeInvitations({ status: 'invalid' }));

    await setPinTwice('1357', '1357');
    await screen.findByRole('heading', { name: 'Dieser Link geht nicht.' });
    fireEvent.click(screen.getByRole('button', { name: 'Zur Bereichswahl' }));

    await findChoice();
    expect(window.location.pathname).toBe('/');
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBe('geraet-erfunden-alt');
  });

  it('hält nach der Ablehnung nichts mehr fest', async () => {
    const holds = createWorkHolds();
    renderAt(`/einladung#t=${INVITE}`, fakeInvitations({ status: 'invalid' }), fakeAuth(), {
      workHolds: holds,
    });

    await setPinTwice('1357', '1357');

    await screen.findByRole('heading', { name: 'Dieser Link geht nicht.' });
    await waitFor(() => expect(holds.isHeld()).toBe(false));
  });
});

describe('Störungen beim Einlösen', () => {
  it.each([
    ['network', 'Keine Verbindung.'],
    ['timeout', 'Das hat zu lange gedauert.'],
    ['throttled', 'Zu viele Versuche.'],
    ['error', 'Etwas ist schiefgelaufen.'],
  ] as const)(
    '„%s“: Hinweis, Formular bleibt, ein neuer Versuch ist möglich',
    async (status, title) => {
      const invitations = fakeInvitations({ status });
      renderAt(`/einladung#t=${INVITE}`, invitations);

      await setPinTwice('1357', '1357');

      await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(title));
      expect(screen.getByRole('heading', { name: 'PIN noch einmal' })).toBeDefined();
      const retry = screen.getByRole('button', { name: 'Einrichten' });
      expect(retry.getAttribute('aria-busy')).toBe('false');
      expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBeNull();
    },
  );
});

describe('Speicher nicht möglich', () => {
  it('prüft vor dem Einlösen, damit der einmalige Link nicht verbraucht wird', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('privater Modus');
    });
    const { invitations } = renderAt(`/einladung#t=${INVITE}`);

    await setPinTwice('1357', '1357');

    await screen.findByRole('heading', { name: /kann den Code nicht dauerhaft speichern/ });
    expect(invitations.calls).toEqual([]);
  });

  it('meldet es auch, wenn das Speichern erst nach dem Einlösen scheitert', async () => {
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === DEVICE_TOKEN_STORAGE_KEY) throw new Error('voll');
      real.call(this, key, value);
    });
    const { invitations } = renderAt(`/einladung#t=${INVITE}`);

    await setPinTwice('1357', '1357');

    await screen.findByRole('heading', { name: /kann den Code nicht dauerhaft speichern/ });
    expect(invitations.calls).toHaveLength(1);
  });
});

describe('Aktivierung ohne Verbindung', () => {
  it('sperrt das Ziffernfeld erkennbar und nennt den Grund', async () => {
    const transport = createTransportSignal();
    window.history.replaceState(null, '', `/einladung#t=${INVITE}`);
    render(
      <App
        api={fakeAuth().api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        invitationsApi={fakeInvitations().api}
        transport={transport}
        healthApi={{ check: async () => ({ status: 'unreachable' }) }}
        connectivityTicker={() => () => undefined}
      />,
    );
    await screen.findByRole('heading', { name: 'Wähle deine PIN' });

    await act(async () => {
      transport.report('unreachable');
      await Promise.resolve();
    });

    await waitFor(() => expect(key('1').getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(key('1'));
    expect(document.querySelectorAll('.dot--on')).toHaveLength(0);
    expect(screen.getAllByText(/Keine Verbindung\./).length).toBeGreaterThan(0);
  });
});
