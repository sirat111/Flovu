import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PersonForDevice, SessionInfo } from '@fluvo/schemas';
import type {
  AuthApi,
  GetSessionResult,
  ListPeopleResult,
  LoginResult,
  LogoutResult,
} from './api/auth';
import { App } from './App';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';

// ADR 0037, Prototyp annahme-anmelden: die Anmelde-Oberflaeche der Annahme-PWA. Getestet wird
// Verhalten ueber ARIA-Rollen und sichtbaren Text (Wortlaut aus dem Prototyp), die API wird
// hereingereicht (kein Netz). localStorage, location und history sind die echten jsdom-Globale.
// Erfundene, erkennbar unechte Testdaten; kein Geraete-Code und keine PIN in der URL.

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'Aushilfe Alex (erfunden)',
  role: 'annahme',
};
const OWNER: PersonForDevice = {
  user_id: '22222222-2222-4222-8222-222222222222',
  display_name: 'Inhaber Test (erfunden)',
  role: 'owner',
};
const PEOPLE = [ALEX, OWNER];

const SESSION: SessionInfo = {
  user: ALEX,
  signed_in_at: '2026-10-06T10:00:00.000Z', // 12:00 Europe/Berlin
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

interface Calls {
  getSession: number;
  listPeople: string[];
  login: { token: string; userId: string; pin: string }[];
  logout: number;
}

function makeApi(
  opts: {
    people?: ListPeopleResult;
    login?: LoginResult;
    sessionBefore?: GetSessionResult;
    sessionAfter?: GetSessionResult;
    logout?: LogoutResult;
  } = {},
): { api: AuthApi; calls: Calls } {
  const calls: Calls = { getSession: 0, listPeople: [], login: [], logout: 0 };
  let signedIn = false;
  const api: AuthApi = {
    async getSession() {
      calls.getSession += 1;
      if (signedIn) return opts.sessionAfter ?? { status: 'ok', session: SESSION };
      return opts.sessionBefore ?? { status: 'unauthenticated' };
    },
    async listPeople(code) {
      calls.listPeople.push(code);
      return opts.people ?? { status: 'ok', people: PEOPLE };
    },
    async login(code, userId, pin) {
      calls.login.push({ token: code, userId, pin });
      const result = opts.login ?? { status: 'ok' };
      if (result.status === 'ok') signedIn = true;
      return result;
    },
    async logout() {
      calls.logout += 1;
      signedIn = false;
      return opts.logout ?? { status: 'ok' };
    },
  };
  return { api, calls };
}

function storeDeviceCode(code: string): void {
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, code);
}

beforeEach(() => {
  localStorage.clear();
  // Jeder Test startet mit sauberer Adresse (ohne Fragment).
  window.history.replaceState(null, '', '/');
});

describe('Tablet einrichten', () => {
  it('zeigt ohne Geräte-Code den Einrichtungsbildschirm statt der Personenliste', async () => {
    const { api } = makeApi();
    render(<App api={api} />);

    expect(await screen.findByRole('heading', { name: /Tablet einrichten/i })).toBeDefined();
    expect(screen.getByRole('textbox')).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeNull();
  });

  it('speichert einen eingefügten Geräte-Code, führt weiter und bleibt nach dem Neuladen eingerichtet', async () => {
    const deviceCode = 'geraet-erfunden-eins';
    const { api, calls } = makeApi();
    const first = render(<App api={api} />);

    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: deviceCode } });
    fireEvent.click(screen.getByRole('button', { name: /einrichten/i }));

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(calls.listPeople).toContain(deviceCode);

    // Neuladen: frische App, dasselbe localStorage — kein Einrichtungsbildschirm mehr.
    first.unmount();
    render(<App api={api} />);
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Tablet einrichten/i })).toBeNull();
  });

  it('liest einen Geräte-Code aus dem Fragment, entfernt ihn sofort und legt ihn nie in Pfad/Query', async () => {
    const deviceCode = 'geraet-erfunden-zwei';
    window.history.replaceState(null, '', `/#token=${deviceCode}`);
    const { api, calls } = makeApi();
    render(<App api={api} />);

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(calls.listPeople).toContain(deviceCode);
    // Fragment sofort entfernt; Geräte-Code nie in Pfad oder Query.
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).not.toContain(deviceCode);
    expect(window.location.search).not.toContain(deviceCode);
  });

  it('löscht bei 401 auf die Personenliste den Geräte-Code und zeigt ganzseitig „nicht eingerichtet“', async () => {
    storeDeviceCode('geraet-erfunden-drei');
    const { api } = makeApi({ people: { status: 'device_unknown' } });
    render(<App api={api} />);

    expect(
      await screen.findByRole('heading', { name: /nicht als Annahme-Gerät eingerichtet/i }),
    ).toBeDefined();
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBeNull();
  });
});

describe('Sitzung beim Start', () => {
  it('zeigt bei 200 auf GET /api/session die angemeldete Hülle', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    render(<App api={api} />);

    expect(await screen.findByRole('button', { name: /Abmelden/i })).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeNull();
  });

  it('zeigt bei 401 auf GET /api/session die Anmeldeseite (Personenliste)', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api } = makeApi();
    render(<App api={api} />);

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.queryByRole('button', { name: /Abmelden/i })).toBeNull();
  });
});

describe('Wer arbeitet jetzt?', () => {
  it('zeigt die Personen mit Rolle „Inhaber“ für den Inhaber und aria-pressed auf den Kacheln', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api } = makeApi();
    render(<App api={api} />);

    const alex = await screen.findByRole('button', { name: /Aushilfe Alex \(erfunden\)/i });
    const owner = screen.getByRole('button', { name: /Inhaber Test \(erfunden\)/i });
    expect(owner.textContent).toContain('Inhaber');
    expect(alex.textContent).not.toContain('Inhaber');
    // Antippbare Kacheln tragen den gewählt-Zustand als aria-pressed.
    expect(alex.getAttribute('aria-pressed')).toBe('false');
  });

  it('zeigt den Leerzustand „Noch niemand angelegt.“ bei leerer Liste', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api } = makeApi({ people: { status: 'ok', people: [] } });
    render(<App api={api} />);

    expect(await screen.findByText(/Noch niemand angelegt/i)).toBeDefined();
  });

  it('zeigt während des Ladens einen Hinweis, bevor die Liste da ist', async () => {
    storeDeviceCode('geraet-erfunden');
    let resolvePeople: (value: ListPeopleResult) => void = () => {};
    const pending = new Promise<ListPeopleResult>((resolve) => {
      resolvePeople = resolve;
    });
    const api: AuthApi = {
      async getSession() {
        return { status: 'unauthenticated' };
      },
      listPeople: () => pending,
      async login() {
        return { status: 'ok' };
      },
      async logout() {
        return { status: 'ok' };
      },
    };
    render(<App api={api} />);

    expect(await screen.findByRole('status')).toBeDefined();
    resolvePeople({ status: 'ok', people: PEOPLE });
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
  });
});

describe('PIN-Feld und Anmelden', () => {
  async function reachPinPad(api: AuthApi, person: PersonForDevice): Promise<void> {
    storeDeviceCode('geraet-erfunden');
    render(<App api={api} />);
    const tile = await screen.findByRole('button', {
      name: new RegExp(person.display_name.replace(/[()]/g, '\\$&'), 'i'),
    });
    fireEvent.click(tile);
    await screen.findByRole('heading', { name: /PIN für/i });
  }

  it('nimmt Ziffern über die Tasten entgegen und meldet ab 4 Ziffern an', async () => {
    const { api, calls } = makeApi();
    await reachPinPad(api, ALEX);

    for (const digit of ['1', '3', '5', '7']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    await waitFor(() => expect(calls.login).toHaveLength(1));
    expect(calls.login[0]).toEqual({
      token: 'geraet-erfunden',
      userId: ALEX.user_id,
      pin: '1357',
    });
  });

  it('nimmt Ziffern auch über die Hardware-Tastatur entgegen', async () => {
    const { api, calls } = makeApi();
    await reachPinPad(api, ALEX);

    for (const digit of ['2', '5', '8', '0']) {
      fireEvent.keyDown(document, { key: digit });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    await waitFor(() => expect(calls.login).toHaveLength(1));
    expect(calls.login[0]?.pin).toBe('2580');
  });

  it('zeigt Punkte statt der eingegebenen Ziffern (die PIN steht nicht im Text)', async () => {
    const { api } = makeApi();
    await reachPinPad(api, ALEX);

    for (const digit of ['1', '3', '5', '7']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    expect(document.body.textContent).not.toContain('1357');
  });

  it('führt mit „Andere Person“ zurück zur Personenliste', async () => {
    const { api } = makeApi();
    await reachPinPad(api, ALEX);

    fireEvent.click(screen.getByRole('button', { name: /Andere Person/i }));
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
  });

  it('zeigt bei falscher PIN „PIN stimmt nicht.“ ohne Restversuche', async () => {
    const { api } = makeApi({ login: { status: 'invalid' } });
    await reachPinPad(api, ALEX);

    for (const digit of ['0', '0', '0', '0']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    // Dauerhafte Live-Region (role=alert) ist immer da; auf den Text warten.
    const alert = screen.getByRole('alert');
    await waitFor(() => expect(alert.textContent).toContain('PIN stimmt nicht.'));
    // Kein „noch N Versuche“ — der Server sagt keine Restzahl.
    expect(alert.textContent).not.toMatch(/noch\s+\d+/i);
  });

  it('zeigt bei Sperre (423) einen Hinweis ohne Uhrzeit', async () => {
    const { api } = makeApi({ login: { status: 'locked' } });
    await reachPinPad(api, ALEX);

    for (const digit of ['0', '0', '0', '0']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    const alert = screen.getByRole('alert');
    await waitFor(() => expect(alert.textContent).toMatch(/gesperrt/i));
    // Keine Uhrzeit (HH:MM) in der Sperrmeldung.
    expect(alert.textContent).not.toMatch(/\b\d{1,2}:\d{2}\b/);
  });

  it('zeigt bei Drossel (429) einen Hinweis und bleibt auf dem PIN-Feld', async () => {
    const { api } = makeApi({ login: { status: 'throttled' } });
    await reachPinPad(api, ALEX);

    for (const digit of ['0', '0', '0', '0']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    const alert = screen.getByRole('alert');
    await waitFor(() => expect(alert.textContent?.length ?? 0).toBeGreaterThan(0));
    expect(screen.getByRole('heading', { name: /PIN für/i })).toBeDefined();
  });

  it('zeigt bei fehlendem Netz „Keine Verbindung“', async () => {
    const { api } = makeApi({ login: { status: 'network' } });
    await reachPinPad(api, ALEX);

    for (const digit of ['0', '0', '0', '0']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    const alert = screen.getByRole('alert');
    await waitFor(() => expect(alert.textContent).toMatch(/Keine Verbindung/i));
  });

  it('ruft bei Erfolg GET /api/session und zeigt die Hülle', async () => {
    const { api, calls } = makeApi({ login: { status: 'ok' } });
    await reachPinPad(api, ALEX);
    const sessionCallsBefore = calls.getSession;

    for (const digit of ['1', '3', '5', '7']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    expect(await screen.findByRole('button', { name: /Abmelden/i })).toBeDefined();
    expect(calls.getSession).toBeGreaterThan(sessionCallsBefore);
  });
});

describe('Angemeldete Hülle', () => {
  it('zeigt die Person im Kopf mit „seit“ in der Restaurant-Zeitzone', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    render(<App api={api} />);

    await screen.findByRole('button', { name: /Abmelden/i });
    const banner = screen.getByRole('banner');
    expect(banner.textContent).toContain('Aushilfe Alex (erfunden)');
    // 10:00 UTC → 12:00 Europe/Berlin.
    expect(banner.textContent).toMatch(/12:00/);
  });

  it('meldet mit „Nicht du? Abmelden“ ab und führt zurück zur Personenliste', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api, calls } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: /Abmelden/i }));

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(calls.logout).toBe(1);
  });

  it('zeigt bei abgelaufener Sitzung die Anmeldeseite mit Hinweis', async () => {
    storeDeviceCode('geraet-erfunden');
    let sessionCalls = 0;
    const api: AuthApi = {
      async getSession() {
        sessionCalls += 1;
        // Erst angemeldet, bei der erneuten Prüfung abgelaufen.
        return sessionCalls === 1
          ? { status: 'ok', session: SESSION }
          : { status: 'unauthenticated' };
      },
      async listPeople() {
        return { status: 'ok', people: PEOPLE };
      },
      async login() {
        return { status: 'ok' };
      },
      async logout() {
        return { status: 'ok' };
      },
    };
    render(<App api={api} />);
    await screen.findByRole('button', { name: /Abmelden/i });

    // Rückkehr an das Tablet löst eine erneute Sitzungsprüfung aus.
    fireEvent(window, new Event('focus'));

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.getByText(/Bitte neu anmelden/i)).toBeDefined();
  });
});
