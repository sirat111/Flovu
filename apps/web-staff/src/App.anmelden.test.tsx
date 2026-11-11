import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import type { OrdersApi, OrderCommandResult } from './api/orders';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { chooseAnnahme } from './area/area.test-support';

// Lese-API ohne Netz: leere offene Liste, damit die eingebundene Übersicht nicht gegen ein echtes
// `fetch` läuft. Geprüft wird hier die Anmeldung bzw. die Hülle, nicht die Übersicht.
const emptyOrdersApi: OrdersApi = {
  async listOrders() {
    return {
      status: 'ok',
      view: 'open',
      list: {
        orders: [],
        incomplete: [],
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
        truncated: false,
      },
    };
  },
  async advanceOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  async cancelOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
  async acknowledgeOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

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
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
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
    render(<App ordersApi={emptyOrdersApi} api={api} />);

    expect(await screen.findByRole('heading', { name: /Tablet einrichten/i })).toBeDefined();
    expect(screen.getByRole('textbox')).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeNull();
  });

  it('speichert einen eingefügten Geräte-Code, führt weiter und bleibt nach dem Neuladen eingerichtet', async () => {
    const deviceCode = 'geraet-erfunden-eins';
    const { api, calls } = makeApi();
    const first = render(<App ordersApi={emptyOrdersApi} api={api} />);

    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: deviceCode } });
    fireEvent.click(screen.getByRole('button', { name: /einrichten/i }));

    await chooseAnnahme();
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    await waitFor(() => expect(calls.listPeople).toContain(deviceCode));

    // Neuladen: frische App, dasselbe localStorage — kein Einrichtungsbildschirm mehr.
    first.unmount();
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Tablet einrichten/i })).toBeNull();
  });

  it('liest einen Geräte-Code aus dem Fragment, entfernt ihn sofort und legt ihn nie in Pfad/Query', async () => {
    const deviceCode = 'geraet-erfunden-zwei';
    window.history.replaceState(null, '', `/#token=${deviceCode}`);
    const { api, calls } = makeApi();
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    // Die Überschrift steht schon, während die Liste noch lädt; der Abruf läuft in einem Effekt,
    // den React nach dem Start-Zustand erst im nächsten Takt ausführt. Deshalb auf die geladene
    // Liste warten, bevor der Abruf geprüft wird.
    await screen.findByRole('button', { name: /Aushilfe Alex \(erfunden\)/i });
    expect(calls.listPeople).toContain(deviceCode);
    // Fragment sofort entfernt; Geräte-Code nie in Pfad oder Query.
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).not.toContain(deviceCode);
    expect(window.location.search).not.toContain(deviceCode);
  });

  it('löscht bei 401 auf die Personenliste den Geräte-Code und zeigt ganzseitig „nicht eingerichtet“', async () => {
    storeDeviceCode('geraet-erfunden-drei');
    const { api } = makeApi({ people: { status: 'device_unknown' } });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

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
    render(<App ordersApi={emptyOrdersApi} api={api} />);

    expect(await screen.findByRole('button', { name: /Abmelden/i })).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeNull();
  });

  it('zeigt bei 401 auf GET /api/session die Anmeldeseite (Personenliste)', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api } = makeApi();
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.queryByRole('button', { name: /Abmelden/i })).toBeNull();
  });
});

describe('Wer arbeitet jetzt?', () => {
  it('zeigt die Personen mit Rolle „Inhaber“ für den Inhaber und aria-pressed auf den Kacheln', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api } = makeApi();
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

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
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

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
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

    expect(await screen.findByRole('status')).toBeDefined();
    resolvePeople({ status: 'ok', people: PEOPLE });
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
  });
});

describe('PIN-Feld und Anmelden', () => {
  async function reachPinPad(api: AuthApi, person: PersonForDevice): Promise<void> {
    storeDeviceCode('geraet-erfunden');
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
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
  it('zeigt die Person in der Navigationsleiste mit „seit“ in der Restaurant-Zeitzone', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    render(<App ordersApi={emptyOrdersApi} api={api} />);

    const nav = await screen.findByRole('navigation', { name: 'Ansichten' });
    const person = within(nav).getByRole('button', { name: /Aushilfe Alex \(erfunden\)/ });
    // 10:00 UTC → 12:00 Europe/Berlin.
    expect(person.textContent ?? '').toMatch(/seit\s*12:00/);
    expect(screen.getByRole('banner').textContent ?? '').not.toContain('Aushilfe Alex (erfunden)');
  });

  it('meldet über die Person in der Leiste nicht sofort ab, sondern öffnet den Personenwechsel', async () => {
    storeDeviceCode('geraet-erfunden');
    const { api, calls } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    render(<App ordersApi={emptyOrdersApi} api={api} />);

    const nav = await screen.findByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.getByRole('navigation', { name: 'Ansichten' })).toBeDefined();
    expect(calls.logout).toBe(0);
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
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await screen.findByRole('button', { name: /Abmelden/i });

    // Rückkehr an das Tablet löst eine erneute Sitzungsprüfung aus.
    fireEvent(window, new Event('focus'));

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.getByText(/Bitte neu anmelden/i)).toBeDefined();
  });

  // React zeichnet die Hülle und hängt seine gewöhnlichen Effekte erst in einer späteren Aufgabe an
  // (nach dem Zeichnen). Eine Rückkehr an das Tablet genau dazwischen darf nicht verloren gehen. Der
  // MutationObserver meldet sich unmittelbar nach dem Einfügen der Hülle in das DOM — vor dieser
  // späteren Aufgabe —, damit ist der Zeitpunkt fest und nicht vom Zufall der Last abhängig.
  it('prüft die Sitzung auch, wenn das Tablet gleich beim Erscheinen der Hülle zurückkehrt', async () => {
    storeDeviceCode('geraet-erfunden');
    let sessionCalls = 0;
    const api: AuthApi = {
      async getSession() {
        sessionCalls += 1;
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
    let returned = false;
    const observer = new MutationObserver(() => {
      if (returned || screen.queryByRole('button', { name: /Abmelden/i }) === null) return;
      returned = true;
      // Ohne `fireEvent`: dessen act()-Hülle könnte ausstehende Effekte vorziehen.
      window.dispatchEvent(new Event('focus'));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      render(<App ordersApi={emptyOrdersApi} api={api} />);

      expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
      expect(returned).toBe(true);
      expect(screen.getByText(/Bitte neu anmelden/i)).toBeDefined();
    } finally {
      observer.disconnect();
    }
  });
});

// Prototyp annahme-anmelden, Zustand „wechsel": Die Person in der Leiste führt auf die Anmeldeseite bei
// bestehender Sitzung. Ein Hinweis nennt, wer angemeldet ist; „Bestellungen" führt ohne Abmelden
// zurück; wer sich anmeldet, übernimmt das Tablet (der Server ersetzt die Sitzung des Geräts).
describe('Personenwechsel', () => {
  const OWNER_SESSION: SessionInfo = {
    ...SESSION,
    user: OWNER,
    signed_in_at: '2026-10-06T17:42:00.000Z', // 19:42 Europe/Berlin
  };

  async function openSwitch(api: AuthApi): Promise<void> {
    storeDeviceCode('geraet-erfunden');
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    const nav = await screen.findByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
  }

  function tile(name: RegExp): HTMLElement {
    return within(screen.getByRole('main')).getByRole('button', { name });
  }

  it('zeigt den Hinweis, wer angemeldet ist, als benannten Bereich mit Knopf „<Name> abmelden"', async () => {
    const { api } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    await openSwitch(api);

    // Fokusziel, keine Live-Region (sonst doppelte Ansage); der Name kommt aus der Überschrift.
    const note = screen.getByRole('group', { name: /ist angemeldet seit/ });
    expect(note).toBeDefined();
    const text = note?.textContent ?? '';
    expect(text).toContain('Aushilfe Alex (erfunden) ist angemeldet seit 12:00.');
    expect(text).toContain(
      'Wer sich jetzt anmeldet, übernimmt das Tablet; Aushilfe Alex (erfunden) wird abgemeldet.',
    );
    expect(note?.classList.contains('note--info')).toBe(true);
    expect(screen.getByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' })).toBeDefined();
  });

  it('zeigt unten die Leiste mit der Person als aktueller Seite und genau eine h1 und ein main', async () => {
    const { api } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    await openSwitch(api);

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    const person = within(nav).getByRole('button', { name: /Person wechseln/i });
    expect(person.getAttribute('aria-current')).toBe('page');
    expect(
      within(nav).getByRole('link', { name: 'Bestellungen' }).getAttribute('aria-current'),
    ).toBeNull();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);
  });

  it('markiert die angemeldete Person in der Liste mit „angemeldet", die anderen nicht', async () => {
    const { api } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    await openSwitch(api);

    const alex = await within(screen.getByRole('main')).findByRole('button', {
      name: /Aushilfe Alex/,
    });
    expect(alex.textContent ?? '').toContain('angemeldet');
    expect(tile(/Inhaber Test/).textContent ?? '').not.toContain('angemeldet');
  });

  it('führt über „Bestellungen" ohne Abmelden zurück zur Übersicht', async () => {
    const { api, calls } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    await openSwitch(api);
    const loginsBefore = calls.login.length;

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('link', { name: 'Bestellungen' }));

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeNull();
    expect(calls.logout).toBe(0);
    expect(calls.login).toHaveLength(loginsBefore);
  });

  it('führt mit Escape ohne Abmelden zurück zur Übersicht', async () => {
    const { api, calls } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    await openSwitch(api);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(calls.logout).toBe(0);
  });

  it('nimmt mit Escape bei offenem Ziffernfeld erst die Person zurück, statt die Seite zu verlassen', async () => {
    const { api } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    await openSwitch(api);
    fireEvent.click(
      await within(screen.getByRole('main')).findByRole('button', { name: /Inhaber Test/ }),
    );
    await screen.findByRole('heading', { name: /PIN für/i });

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('heading', { name: /PIN für/i })).toBeNull());
    expect(screen.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
  });

  it('meldet über „<Name> abmelden" ab und zeigt die normale Anmeldeseite ohne Leiste und Hinweis', async () => {
    const { api, calls } = makeApi({ sessionBefore: { status: 'ok', session: SESSION } });
    await openSwitch(api);

    fireEvent.click(screen.getByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' }));

    await waitFor(() => expect(calls.logout).toBe(1));
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull());
    expect(screen.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.queryByText(/ist angemeldet seit/)).toBeNull();
    expect(screen.queryByRole('button', { name: /abmelden/i })).toBeNull();
  });

  it('übernimmt das Tablet, wenn sich eine andere Person anmeldet', async () => {
    const { api, calls } = makeApi({
      sessionBefore: { status: 'ok', session: SESSION },
      sessionAfter: { status: 'ok', session: OWNER_SESSION },
    });
    await openSwitch(api);

    fireEvent.click(
      await within(screen.getByRole('main')).findByRole('button', { name: /Inhaber Test/ }),
    );
    for (const digit of ['2', '4', '6', '8']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    expect(
      within(nav).getByRole('button', {
        name: /Inhaber Test \(erfunden\), angemeldet seit 19:42/,
      }),
    ).toBeDefined();
    expect(calls.login).toEqual([{ token: 'geraet-erfunden', userId: OWNER.user_id, pin: '2468' }]);
    // Der Server ersetzt die Sitzung beim Anmelden; ein eigenes Abmelden ist nicht nötig.
    expect(calls.logout).toBe(0);
  });

  it('bleibt bei falscher PIN auf dem Personenwechsel mit Fehler und Hinweis', async () => {
    const { api } = makeApi({
      sessionBefore: { status: 'ok', session: SESSION },
      login: { status: 'invalid' },
    });
    await openSwitch(api);

    fireEvent.click(
      await within(screen.getByRole('main')).findByRole('button', { name: /Inhaber Test/ }),
    );
    for (const digit of ['0', '0', '0', '0']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    const alert = screen.getByRole('alert');
    await waitFor(() => expect(alert.textContent).toMatch(/PIN stimmt nicht/));
    expect(screen.getByText(/ist angemeldet seit/)).toBeDefined();
    expect(screen.getByRole('navigation', { name: 'Ansichten' })).toBeDefined();
  });

  it('kehrt nach einer Zeitüberschreitung nicht in die alte Sitzung zurück, sondern meldet die gewählte Person an', async () => {
    storeDeviceCode('geraet-erfunden');
    const logins: string[] = [];
    let replaced = false;
    const api: AuthApi = {
      async getSession() {
        return { status: 'ok', session: replaced ? OWNER_SESSION : SESSION };
      },
      async listPeople() {
        return { status: 'ok', people: PEOPLE };
      },
      async login(_code, userId) {
        logins.push(userId);
        if (logins.length === 1) return { status: 'timeout' };
        replaced = true;
        return { status: 'ok' };
      },
      async logout() {
        return { status: 'ok' };
      },
    };
    await openSwitch(api);

    fireEvent.click(
      await within(screen.getByRole('main')).findByRole('button', { name: /Inhaber Test/ }),
    );
    const enterPin = () => {
      for (const digit of ['2', '4', '6', '8']) {
        fireEvent.click(screen.getByRole('button', { name: digit }));
      }
      fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    };
    enterPin();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/zu lange/));
    enterPin();

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    expect(within(nav).getByRole('button', { name: /Inhaber Test \(erfunden\)/ })).toBeDefined();
    expect(logins).toEqual([OWNER.user_id, OWNER.user_id]);
  });
});
