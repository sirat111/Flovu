import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

// Fehlerwege und Feinschliff der Anmelde-Oberfläche (ADR 0037,
// 2026-10-20): jeder Fehler ist sichtbar mit „Erneut versuchen" — nie ein ewiger Spinner, nie ein
// toter Knopf; „nicht eingerichtet" ≠ „keine Verbindung"; kein veraltetes Login-Ergebnis gewinnt;
// Fokus zieht beim Flächenwechsel um. Erfundene, erkennbar unechte Testdaten.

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
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

function fnApi(overrides: Partial<AuthApi>): AuthApi {
  return {
    getSession: overrides.getSession ?? (async () => ({ status: 'unauthenticated' })),
    listPeople: overrides.listPeople ?? (async () => ({ status: 'ok', people: PEOPLE })),
    login: overrides.login ?? (async () => ({ status: 'ok' })),
    logout: overrides.logout ?? (async () => ({ status: 'ok' })),
  };
}

// Abmelden geht über die Person in der Leiste zum Personenwechsel und dort über „<Name> abmelden".
async function findLogoutButton(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: /Person wechseln/i }));
  return screen.findByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' });
}

function storeCode(code = 'geraet-erfunden'): void {
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, code);
}

async function enterDigits(digits: string): Promise<void> {
  for (const digit of digits.split('')) {
    fireEvent.click(screen.getByRole('button', { name: digit }));
  }
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Personenliste: Ladefehler (1a)', () => {
  it('zeigt einen Fehler mit „Erneut versuchen", nicht „Noch niemand angelegt."', async () => {
    storeCode();
    const api = fnApi({ listPeople: async () => ({ status: 'network' }) });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

    expect(await screen.findByRole('button', { name: /Erneut versuchen/i })).toBeDefined();
    expect(screen.queryByText(/Noch niemand angelegt/i)).toBeNull();
  });

  it('lädt nach „Erneut versuchen" neu und zeigt dann die Personen', async () => {
    storeCode();
    let attempt = 0;
    const api = fnApi({
      listPeople: async (): Promise<ListPeopleResult> => {
        attempt += 1;
        return attempt === 1 ? { status: 'network' } : { status: 'ok', people: PEOPLE };
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

    fireEvent.click(await screen.findByRole('button', { name: /Erneut versuchen/i }));
    expect(await screen.findByRole('button', { name: /Aushilfe Alex/i })).toBeDefined();
  });
});

describe('Start: unerwarteter Status / kein Netz (1b, 1e)', () => {
  it('zeigt bei unerwartetem Start-Status einen Fehler mit „Erneut versuchen"', async () => {
    storeCode();
    const api = fnApi({ getSession: async () => ({ status: 'error' }) });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    expect(await screen.findByRole('button', { name: /Erneut versuchen/i })).toBeDefined();
  });

  it('zeigt bei Netzfehler am Start OHNE Code den Verbindungshinweis, nicht „Tablet einrichten"', async () => {
    // Kein gespeicherter Code: ein Netzfehler darf NICHT fälschlich „nicht eingerichtet" zeigen.
    const api = fnApi({ getSession: async () => ({ status: 'network' }) });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    expect(await screen.findByText(/Keine Verbindung/i)).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Tablet einrichten/i })).toBeNull();
  });

  it('kommt nach „Erneut versuchen" am Start in die Hülle, wenn die Sitzung dann lädt', async () => {
    storeCode();
    let attempt = 0;
    const api = fnApi({
      getSession: async (): Promise<GetSessionResult> => {
        attempt += 1;
        return attempt === 1 ? { status: 'error' } : { status: 'ok', session: SESSION };
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: /Erneut versuchen/i }));
    expect(await screen.findByRole('button', { name: /Abmelden/i })).toBeDefined();
  });
});

describe('Abmelden: Serverfehler (1b)', () => {
  it('zeigt „Abmelden hat nicht geklappt" und bleibt angemeldet', async () => {
    storeCode();
    const api = fnApi({
      getSession: async () => ({ status: 'ok', session: SESSION }),
      logout: async () => ({ status: 'error' }),
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);

    fireEvent.click(await findLogoutButton());
    expect(await screen.findByText(/Abmelden hat nicht geklappt/i)).toBeDefined();
    // Noch angemeldet: Hinweis und Navigationsleiste bleiben, der Weg zurück ist offen.
    expect(screen.getByText(/ist angemeldet seit/)).toBeDefined();
    expect(screen.getByRole('navigation', { name: 'Ansichten' })).toBeDefined();
  });
});

describe('Anmelden: sauberer Ablauf (2)', () => {
  it('sperrt „Anmelden" und Enter während des Absendens (aria-busy)', async () => {
    storeCode();
    let loginCalls = 0;
    const api = fnApi({
      login: () => {
        loginCalls += 1;
        return new Promise<LoginResult>(() => {}); // bleibt hängen → submitting bleibt aktiv
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    await screen.findByRole('heading', { name: /PIN für/i });
    await enterDigits('1357');
    const anmelden = screen.getByRole('button', { name: 'Anmelden' });
    fireEvent.click(anmelden);

    await waitFor(() => expect(anmelden.getAttribute('aria-busy')).toBe('true'));
    expect(anmelden.getAttribute('aria-disabled')).toBe('true');
    // Enter und ein weiterer Klick lösen nichts Weiteres aus.
    fireEvent.keyDown(document, { key: 'Enter' });
    fireEvent.click(anmelden);
    expect(loginCalls).toBe(1);
  });

  it('lässt kein Ergebnis eines abgebrochenen Login-Versuchs gewinnen', async () => {
    storeCode();
    let loginCalls = 0;
    let resolveFirst: (result: LoginResult) => void = () => {};
    const api = fnApi({
      login: (): Promise<LoginResult> => {
        loginCalls += 1;
        if (loginCalls === 1) {
          return new Promise<LoginResult>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve({ status: 'ok' });
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

    // Person A wählen, PIN eingeben, Anmelden (Login A hängt).
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    await screen.findByRole('heading', { name: /PIN für Aushilfe Alex/i });
    await enterDigits('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    // Zu Person B wechseln, während A noch läuft.
    fireEvent.click(screen.getByRole('button', { name: /Andere Person/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Inhaber Test/i }));
    await screen.findByRole('heading', { name: /PIN für Inhaber Test/i });

    // Jetzt löst A (veraltet) aus — es darf B nicht überschreiben.
    resolveFirst({ status: 'ok' });
    await Promise.resolve();

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /PIN für Inhaber Test/i })).toBeDefined(),
    );
    expect(screen.queryByRole('button', { name: /Abmelden/i })).toBeNull();
  });

  it('zeigt nach erfolgreichem Login, aber fehlgeschlagenem Sitzungs-Start einen Hinweis', async () => {
    storeCode();
    let sessionCalls = 0;
    const api = fnApi({
      getSession: async (): Promise<GetSessionResult> => {
        sessionCalls += 1;
        return sessionCalls === 1 ? { status: 'unauthenticated' } : { status: 'network' };
      },
      login: async () => ({ status: 'ok' }),
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    await screen.findByRole('heading', { name: /PIN für/i });
    await enterDigits('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    expect(await screen.findByRole('button', { name: /Erneut versuchen/i })).toBeDefined();
    // Nicht still zur Liste zurück und nicht in der Hülle.
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull();
  });
});

describe('Speicher und Link (3)', () => {
  it('zeigt bei fehlgeschlagenem Speichern einen Hinweis statt Pendeln', async () => {
    // Kein Code → Einrichten. Speichern scheitert (privater Modus).
    const api = fnApi({});
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    const input = await screen.findByRole('textbox');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    fireEvent.change(input, { target: { value: 'geraet-erfunden' } });
    fireEvent.click(screen.getByRole('button', { name: /einrichten/i }));

    expect(await screen.findByText(/nicht dauerhaft speichern/i)).toBeDefined();
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeNull();
  });

  it('fragt nach, wenn der Link-Code vom gespeicherten abweicht', async () => {
    storeCode('alt-erfunden');
    window.history.replaceState(null, '', '/#token=neu-erfunden');
    const api = fnApi({});
    render(<App ordersApi={emptyOrdersApi} api={api} />);

    expect(await screen.findByRole('heading', { name: /übernehmen/i })).toBeDefined();
    // Alten Code behalten → zurück in den normalen Ablauf (Wahl), gespeichert bleibt der alte.
    fireEvent.click(screen.getByRole('button', { name: /Alten Code behalten/i }));
    expect(await screen.findByRole('heading', { name: 'Wähle deinen Bereich' })).toBeDefined();
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBe('alt-erfunden');
  });
});

describe('Barrierefreiheit: Fokus und Tastatur (4)', () => {
  it('setzt nach dem Abmelden den Fokus auf die Personen-Überschrift', async () => {
    storeCode();
    const api = fnApi({ getSession: async () => ({ status: 'ok', session: SESSION }) });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    fireEvent.click(await findLogoutButton());

    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull());
    const heading = await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('übernimmt Enter nur, wenn der Fokus NICHT auf einem Knopf liegt', async () => {
    storeCode();
    let loginCalls = 0;
    const api = fnApi({
      login: async () => {
        loginCalls += 1;
        return { status: 'invalid' };
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    const pinHeading = await screen.findByRole('heading', { name: /PIN für/i });
    // Ziffern über die Tastatur, damit der Fokus nicht auf einem Knopf landet.
    for (const digit of ['1', '3', '5', '7']) fireEvent.keyDown(document, { key: digit });

    // Fokus auf einem Ziffern-Knopf → Enter löst NICHT aus.
    screen.getByRole('button', { name: '1' }).focus();
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(loginCalls).toBe(0);

    // Fokus auf der Überschrift (kein Knopf) → Enter meldet an.
    pinHeading.focus();
    fireEvent.keyDown(document, { key: 'Enter' });
    await waitFor(() => expect(loginCalls).toBe(1));
  });

  it('beschriftet die PIN-Fläche mit der Überschrift, sobald eine Person gewählt ist', async () => {
    storeCode();
    const api = fnApi({});
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    expect(await screen.findByRole('region', { name: /PIN für Aushilfe Alex/i })).toBeDefined();
  });

  it('nennt den Fehlerbereich der Personenliste beim Namen (1/4)', async () => {
    storeCode();
    const api = fnApi({ listPeople: async () => ({ status: 'network' }) });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    // Benannter Bereich → wird beim Fokus vorgelesen.
    expect(await screen.findByRole('group', { name: /Keine Verbindung/i })).toBeDefined();
  });

  it('markiert das leere Code-Feld, fokussiert es und sagt den Hinweis an (3)', async () => {
    const api = fnApi({});
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    const input = await screen.findByRole('textbox');
    // Erst den Auto-Fokus auf die Überschrift abwarten, sonst holt er den Fokus nach dem Klick zurück.
    const heading = screen.getByRole('heading', { name: 'Tablet einrichten' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    fireEvent.click(screen.getByRole('button', { name: /einrichten/i }));

    await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole('alert').textContent).toMatch(/Geräte-Code einfügen/i);
  });
});

describe('Zeitüberschreitung beim Anmelden (1)', () => {
  it('zeigt „Das hat zu lange gedauert" und prüft beim erneuten Versuch zuerst die Sitzung', async () => {
    storeCode();
    let loginCalls = 0;
    let sessionExists = false;
    const api = fnApi({
      getSession: async (): Promise<GetSessionResult> =>
        sessionExists ? { status: 'ok', session: SESSION } : { status: 'unauthenticated' },
      login: async (): Promise<LoginResult> => {
        loginCalls += 1;
        return { status: 'timeout' };
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    await screen.findByRole('heading', { name: /PIN für/i });
    await enterDigits('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    const alert = screen.getByRole('alert');
    await waitFor(() => expect(alert.textContent).toMatch(/zu lange gedauert/i));
    expect(loginCalls).toBe(1);

    // Inzwischen besteht die Sitzung serverseitig → der erneute Versuch prüft zuerst getSession und
    // landet in der Hülle, OHNE ein zweites Login.
    sessionExists = true;
    await enterDigits('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByRole('button', { name: /Abmelden/i })).toBeDefined();
    expect(loginCalls).toBe(1);
  });
});

describe('Abmelden gegen Doppelklick (Feinschliff)', () => {
  it('schickt bei Doppelklick nur eine Abmelde-Anfrage und zeigt aria-busy', async () => {
    storeCode();
    let logoutCalls = 0;
    let resolveLogout: (result: LogoutResult) => void = () => {};
    const api = fnApi({
      getSession: async () => ({ status: 'ok', session: SESSION }),
      logout: (): Promise<LogoutResult> => {
        logoutCalls += 1;
        return new Promise<LogoutResult>((resolve) => {
          resolveLogout = resolve;
        });
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    const button = await findLogoutButton();
    fireEvent.click(button);
    fireEvent.click(button);

    expect(logoutCalls).toBe(1);
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);

    resolveLogout({ status: 'ok' });
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
  });

  it('macht Abmelden nach einem Wurf von api.logout wieder bedienbar', async () => {
    storeCode();
    let logoutCalls = 0;
    const api = fnApi({
      getSession: async () => ({ status: 'ok', session: SESSION }),
      logout: async (): Promise<LogoutResult> => {
        logoutCalls += 1;
        throw new Error('adapter boom (erfunden)');
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    const button = await findLogoutButton();
    fireEvent.click(button);
    await waitFor(() => expect(logoutCalls).toBe(1));

    // Nach dem Wurf darf der Knopf nicht tot bleiben: ein zweiter Klick löst eine neue Anfrage aus.
    await waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
    fireEvent.click(button);
    await waitFor(() => expect(logoutCalls).toBe(2));
  });
});

describe('Anmelden gegen Doppelklick (Feinschliff)', () => {
  it('schickt bei zwei schnellen Klicks nur eine Login-Anfrage', async () => {
    storeCode();
    let loginCalls = 0;
    const api = fnApi({
      login: (): Promise<LoginResult> => {
        loginCalls += 1;
        return new Promise<LoginResult>(() => {}); // bleibt hängen
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    await screen.findByRole('heading', { name: /PIN für/i });
    await enterDigits('1357');
    const anmelden = screen.getByRole('button', { name: 'Anmelden' });
    // Zwei Klicks in DEMSELBEN Takt (ohne Neurender dazwischen) — nur so greift der synchrone Ref-Schutz;
    // getrennte fireEvent-Klicks würden den Zustand dazwischen flushen und das Problem verdecken.
    await act(async () => {
      anmelden.click();
      anmelden.click();
    });
    expect(loginCalls).toBe(1);
  });
});

// Die API wirft vertragsgemäß nicht. Tut sie es doch (Programmierfehler im Adapter), darf keine Fläche
// ewig laden: jeder Weg endet in einem sichtbaren Fehler mit „Erneut versuchen".
describe('Unerwarteter Wurf der API', () => {
  it('zeigt beim Start einen Fehler statt ewig zu laden', async () => {
    storeCode();
    const api = fnApi({
      getSession: async (): Promise<GetSessionResult> => {
        throw new Error('adapter boom (erfunden)');
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);

    expect(await screen.findByRole('heading', { name: /schiefgelaufen/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /Erneut versuchen/i })).toBeDefined();
  });

  it('zeigt beim Laden der Personen einen Fehler statt ewig zu laden', async () => {
    storeCode();
    const api = fnApi({
      listPeople: async (): Promise<ListPeopleResult> => {
        throw new Error('adapter boom (erfunden)');
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();

    expect(await screen.findByRole('group', { name: /schiefgelaufen/i })).toBeDefined();
  });

  it('zeigt beim Anmelden einen Fehler, nicht ewig „Anmeldung läuft…", und lässt einen neuen Versuch zu', async () => {
    storeCode();
    let loginCalls = 0;
    const api = fnApi({
      login: async (): Promise<LoginResult> => {
        loginCalls += 1;
        if (loginCalls === 1) throw new Error('adapter boom (erfunden)');
        return { status: 'ok' };
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    await enterDigits('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    expect((await screen.findAllByText(/schiefgelaufen/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Anmeldung läuft…')).toBeNull();
    expect(screen.getByRole('button', { name: 'Anmelden' }).getAttribute('aria-busy')).not.toBe(
      'true',
    );

    await enterDigits('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    await waitFor(() => expect(loginCalls).toBe(2));
  });

  it('zeigt nach dem Anmelden einen Hinweis, wenn das Laden der Sitzung wirft', async () => {
    storeCode();
    let sessionCalls = 0;
    const api = fnApi({
      getSession: async (): Promise<GetSessionResult> => {
        sessionCalls += 1;
        if (sessionCalls === 1) return { status: 'unauthenticated' };
        throw new Error('adapter boom (erfunden)');
      },
    });
    render(<App ordersApi={emptyOrdersApi} api={api} />);
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    await enterDigits('1357');
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    expect(await screen.findByRole('heading', { name: /schiefgelaufen/i })).toBeDefined();
    expect(screen.queryByText('Anmeldung läuft…')).toBeNull();
  });

  it('bleibt angemeldet, wenn die Sitzungsprüfung bei Rückkehr ans Tablet wirft', async () => {
    storeCode();
    let sessionCalls = 0;
    const api = fnApi({
      getSession: async (): Promise<GetSessionResult> => {
        sessionCalls += 1;
        if (sessionCalls === 1) return { status: 'ok', session: SESSION };
        throw new Error('adapter boom (erfunden)');
      },
    });
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      render(<App ordersApi={emptyOrdersApi} api={api} />);
      await screen.findByRole('navigation', { name: 'Ansichten' });

      fireEvent(window, new Event('focus'));
      await waitFor(() => expect(sessionCalls).toBe(2));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(screen.getByRole('navigation', { name: 'Ansichten' })).toBeDefined();
      expect(rejections).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });
});
