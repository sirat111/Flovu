import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonForDevice } from '@fluvo/schemas';
import type { AuthApi, GetSessionResult, LoginResult, LogoutResult } from './api/auth';
import type { HealthApi } from './api/health';
import { App } from './App';
import {
  ALEX,
  areaTile,
  chooseAnnahme,
  emptyOrdersApi,
  findChoice,
  OWNER,
  sessionOf,
  signInWithPin,
} from './area/area.test-support';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';

// Fokus und Erhalt der Elemente beim Wechsel der Bildschirme vor der Hülle (fluvo-accessibility: Fokus bei
// jedem Flächenwechsel führen). Jeder Bildschirm bekommt den Fokus auf seine Überschrift oder seinen Hinweis;
// wechselt nur ein Unterzustand, bleiben Fokus und Eingabe, wo sie sind. Erfundene Testdaten.

const PIN = ['1', '3', '5', '7'];

function storeCode(code = 'geraet-erfunden'): void {
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, code);
}

function authApi(overrides: Partial<AuthApi>): AuthApi {
  return {
    getSession: overrides.getSession ?? (async () => ({ status: 'unauthenticated' })),
    listPeople: overrides.listPeople ?? (async () => ({ status: 'ok', people: [ALEX, OWNER] })),
    login: overrides.login ?? (async () => ({ status: 'ok' })),
    logout: overrides.logout ?? (async () => ({ status: 'ok' })),
  };
}

// Eine Antwort, die der Test selbst freigibt.
function heldReply<T>() {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release: (value: T) => release(value) };
}

function renderApp(api: AuthApi, healthApi?: HealthApi) {
  return render(
    <App
      api={api}
      ordersApi={emptyOrdersApi}
      sessionTicker={() => () => undefined}
      connectivityTicker={() => () => undefined}
      outageSayDelayMs={0}
      {...(healthApi === undefined ? {} : { healthApi })}
    />,
  );
}

// Der dauerhafte Ladehinweis von „Anmeldung läuft“, nicht der Hinweis unter dem Ziffernfeld.
function enteringStatus(): Promise<HTMLElement> {
  return screen.findByText('Anmeldung läuft…', { selector: 'p[role="status"]' });
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('Bildschirme vor der Anmeldung: Fokus auf die Überschrift', () => {
  it('legt den Fokus auf die Rückfrage, wenn der Link einen anderen Geräte-Code bringt', async () => {
    storeCode('alt-erfunden');
    window.history.replaceState(null, '', '/#token=neu-erfunden');
    renderApp(authApi({}));

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Neuen Geräte-Code übernehmen?',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('legt den Fokus nach „Alten Code behalten“ auf den Ladehinweis, nicht ins Leere', async () => {
    storeCode('alt-erfunden');
    window.history.replaceState(null, '', '/#token=neu-erfunden');
    renderApp(authApi({ getSession: () => new Promise<GetSessionResult>(() => undefined) }));
    const heading = await screen.findByRole('heading', { name: 'Neuen Geräte-Code übernehmen?' });
    await waitFor(() => expect(document.activeElement).toBe(heading));

    const keep = screen.getByRole('button', { name: 'Alten Code behalten' });
    keep.focus();
    fireEvent.click(keep);

    const loading = await screen.findByText('Einen Moment…');
    await waitFor(() => expect(document.activeElement).toBe(loading));
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBe('alt-erfunden');
  });

  it('führt von der Rückfrage über „nicht speicherbar“ zum Einrichten, je mit Fokus auf der Überschrift', async () => {
    storeCode('alt-erfunden');
    window.history.replaceState(null, '', '/#token=neu-erfunden');
    renderApp(authApi({}));
    const confirm = await screen.findByRole('heading', { name: 'Neuen Geräte-Code übernehmen?' });
    await waitFor(() => expect(document.activeElement).toBe(confirm));

    const blockedWrite = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const take = screen.getByRole('button', { name: 'Neuen Code übernehmen' });
    take.focus();
    fireEvent.click(take);

    const storage = await screen.findByRole('heading', {
      level: 1,
      name: 'Dieses Tablet kann den Code nicht dauerhaft speichern.',
    });
    await waitFor(() => expect(document.activeElement).toBe(storage));
    expect(screen.queryByRole('button', { name: 'Neuen Code übernehmen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Alten Code behalten' })).toBeNull();

    blockedWrite.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut einrichten' }));

    const setup = await screen.findByRole('heading', { level: 1, name: 'Tablet einrichten' });
    await waitFor(() => expect(document.activeElement).toBe(setup));
  });

  it('zeigt „Gerät unbekannt“ mit Fokus auf der Überschrift, mit Knopf zum Einrichten und ohne gespeicherten Code', async () => {
    storeCode();
    renderApp(authApi({ listPeople: async () => ({ status: 'device_unknown' }) }));
    await chooseAnnahme();

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Dieses Tablet ist nicht als Annahme-Gerät eingerichtet.',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const main = screen.getByRole('main');
    expect(
      within(main)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Tablet einrichten']);
    // Die Region für den Hinweis auf eine verworfene Eingabe steht von Anfang an, hier leer.
    expect(within(main).getByRole('status').textContent).toBe('');
    expect(main.textContent).toContain('Der Inhaber richtet das Tablet ein.');
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBeNull();
  });

  it('legt den Fokus beim Startfehler auf die Überschrift, beschrieben mit dem nächsten Schritt', async () => {
    renderApp(authApi({ getSession: async () => ({ status: 'error' }) }));

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Etwas ist schiefgelaufen.',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const detail = document.getElementById(heading.getAttribute('aria-describedby') ?? '');
    expect(detail?.textContent).toBe('Bitte erneut versuchen.');
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
  });
});

describe('Anmeldung läuft, dann Zugang verweigert', () => {
  it('behält den Ladehinweis samt Fokus, während eine Person ohne Inhaberrolle abgemeldet wird', async () => {
    storeCode();
    const staffAsOwner: PersonForDevice = { ...ALEX, role: 'owner' };
    const enteringSession = heldReply<GetSessionResult>();
    const logoutReply = heldReply<LogoutResult>();
    let sessionCalls = 0;
    let logoutCalls = 0;
    renderApp(
      authApi({
        getSession: () => {
          sessionCalls += 1;
          return sessionCalls === 1
            ? Promise.resolve({ status: 'unauthenticated' })
            : enteringSession.promise;
        },
        listPeople: async () => ({ status: 'ok', people: [staffAsOwner] }),
        logout: () => {
          logoutCalls += 1;
          return logoutReply.promise;
        },
      }),
    );
    await findChoice();
    fireEvent.click(areaTile('Inhaber'));
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    await signInWithPin(/Aushilfe Alex/, PIN);

    const pending = await enteringStatus();
    await waitFor(() => expect(document.activeElement).toBe(pending));
    expect(screen.getByRole('banner').textContent).toContain(', Annahme');

    await act(async () => {
      enteringSession.release({ status: 'ok', session: sessionOf(ALEX) });
      await Promise.resolve();
    });
    await waitFor(() => expect(logoutCalls).toBe(1));

    // Derselbe Knoten: weder Fokus noch Ansage springen, während das Abmelden läuft.
    expect(await enteringStatus()).toBe(pending);
    expect(document.activeElement).toBe(pending);
    expect(screen.getByRole('banner').textContent).not.toContain('Annahme');

    await act(async () => {
      logoutReply.release({ status: 'ok' });
      await Promise.resolve();
    });
    await findChoice();
    expect(await screen.findByText('Zugang verweigert.')).toBeDefined();
  });
});

describe('Anmeldeseite: Fokus und Eingabe', () => {
  it('Person antippen legt den Fokus auf die PIN-Überschrift, „Andere Person“ zurück auf die Personen', async () => {
    storeCode();
    renderApp(authApi({}));
    await chooseAnnahme();
    const people = await screen.findByRole('heading', { level: 2, name: 'Wer arbeitet jetzt?' });
    await waitFor(() => expect(document.activeElement).toBe(people));

    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/ }));
    const pinHeading = await screen.findByRole('heading', {
      level: 2,
      name: 'PIN für Aushilfe Alex (erfunden)',
    });
    await waitFor(() => expect(document.activeElement).toBe(pinHeading));

    fireEvent.click(screen.getByRole('button', { name: 'Andere Person' }));
    await waitFor(() => expect(document.activeElement).toBe(people));
    expect(screen.queryByRole('heading', { name: /PIN für/ })).toBeNull();
  });

  it('eine Störung mitten in der PIN-Eingabe lässt Ziffern, Ziffernfeld und Fokus stehen', async () => {
    storeCode();
    renderApp(authApi({}), { check: async () => ({ status: 'unreachable' }) });
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/ }));
    const pinHeading = await screen.findByRole('heading', { name: /PIN für/ });
    await waitFor(() => expect(document.activeElement).toBe(pinHeading));
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    const five = screen.getByRole('button', { name: '5' });
    five.focus();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    await screen.findByRole('group', { name: 'Keine Verbindung.' });
    expect(screen.getByRole('button', { name: '5' })).toBe(five);
    expect(document.activeElement).toBe(five);
    expect(screen.getByRole('heading', { name: /PIN für/ })).toBe(pinHeading);
    const pinPanel = screen.getByRole('region', { name: /PIN für/ });
    expect(pinPanel.querySelectorAll('.dot--on')).toHaveLength(2);
    expect(pinPanel.querySelector('[aria-live="polite"]')?.textContent).toBe(
      '2 Ziffern eingegeben',
    );
  });

  it('Personenwechsel aus der Hülle legt den Fokus auf den Hinweis, wer angemeldet ist', async () => {
    storeCode();
    renderApp(authApi({ getSession: async () => ({ status: 'ok', session: sessionOf(ALEX) }) }));

    fireEvent.click(await screen.findByRole('button', { name: /Person wechseln/i }));

    const note = await screen.findByRole('group', {
      name: /^Aushilfe Alex \(erfunden\) ist angemeldet seit /,
    });
    await waitFor(() => expect(document.activeElement).toBe(note));
  });

  it('eine abgelaufene Sitzung führt mit Fokus auf den Hinweis „Bitte neu anmelden.“ zur Anmeldung', async () => {
    storeCode();
    let signedIn = true;
    renderApp(
      authApi({
        getSession: async () =>
          signedIn ? { status: 'ok', session: sessionOf(ALEX) } : { status: 'unauthenticated' },
      }),
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    signedIn = false;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    const note = await screen.findByRole('group', { name: 'Bitte neu anmelden.' });
    await waitFor(() => expect(document.activeElement).toBe(note));
    expect(screen.getByRole('heading', { level: 2, name: 'Wer arbeitet jetzt?' })).toBeDefined();
  });
});

describe('Einrichten: Eingabe und Hinweise', () => {
  async function findSetupInput(): Promise<HTMLInputElement> {
    const heading = await screen.findByRole('heading', { level: 1, name: 'Tablet einrichten' });
    // Erst den Auto-Fokus auf die Überschrift abwarten, sonst holt er den Fokus danach zurück.
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const input = screen.getByRole('textbox', { name: 'Geräte-Code' });
    if (!(input instanceof HTMLInputElement)) throw new Error('Geräte-Code ist kein Eingabefeld');
    return input;
  }

  it('behält Eingabe, Feld und Fokus, wenn mitten im Einrichten die Verbindung wegfällt', async () => {
    renderApp(authApi({}), { check: async () => ({ status: 'unreachable' }) });
    const input = await findSetupInput();
    fireEvent.change(input, { target: { value: 'geraet-erfunden' } });
    input.focus();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    await screen.findByRole('group', { name: 'Keine Verbindung.' });
    expect(screen.getByRole('textbox', { name: 'Geräte-Code' })).toBe(input);
    expect(input.value).toBe('geraet-erfunden');
    expect(document.activeElement).toBe(input);
  });

  it('meldet ein leeres Absenden als Alarm am Feld und legt den Fokus hinein', async () => {
    renderApp(authApi({}));
    const input = await findSetupInput();

    fireEvent.click(screen.getByRole('button', { name: 'Einrichten' }));

    await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
    const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '');
    expect(hint?.getAttribute('role')).toBe('alert');
    expect(hint?.textContent).toBe('Bitte den Geräte-Code einfügen.');
    expect(document.activeElement).toBe(input);
  });
});

describe('Ziffernfeld: dieselben Knoten über Eingaben hinweg', () => {
  function pinRegions(): { readonly polite: Element; readonly alert: HTMLElement } {
    const panel = screen.getByRole('region', { name: /PIN für/ });
    const polite = panel.querySelector('[aria-live="polite"]');
    if (polite === null) throw new Error('höfliche Region fehlt');
    return { polite, alert: within(panel).getByRole('alert') };
  }

  it('Personenwechsel bei offenem Ziffernfeld leert die PIN, ohne Überschrift und Ziffernfeld neu einzuhängen', async () => {
    storeCode();
    renderApp(authApi({}));
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /^Aushilfe Alex/ }));
    const heading = await screen.findByRole('heading', {
      name: 'PIN für Aushilfe Alex (erfunden)',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const keys = screen.getByRole('group', { name: 'Ziffernfeld' });
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    expect(pinRegions().polite.textContent).toBe('1 Ziffer eingegeben');

    // Ein Tipp legt den Fokus auf die Kachel der anderen Person.
    const other = screen.getByRole('button', { name: /^Inhaber Test/ });
    other.focus();
    fireEvent.click(other);

    expect(await screen.findByRole('heading', { name: 'PIN für Inhaber Test (erfunden)' })).toBe(
      heading,
    );
    expect(heading.id).toBe('h-pin');
    expect(screen.getByRole('group', { name: 'Ziffernfeld' })).toBe(keys);
    expect(pinRegions().polite.textContent).toBe('');
    expect(document.querySelectorAll('.dot--on')).toHaveLength(0);
    // Die Fokusführung reagiert nur auf „keine Person ↔ Person“: der Fokus bleibt auf der Kachel.
    expect(document.activeElement).toBe(other);
  });

  it('hält höfliche und Alarm-Region nach Ziffer, falscher PIN und Sperre als dieselben Knoten', async () => {
    storeCode();
    const replies: LoginResult[] = [{ status: 'invalid' }, { status: 'locked' }];
    renderApp(authApi({ login: async () => replies.shift() ?? { status: 'error' } }));
    await chooseAnnahme();
    fireEvent.click(await screen.findByRole('button', { name: /^Aushilfe Alex/ }));
    await screen.findByRole('heading', { name: /PIN für/ });

    const { polite, alert } = pinRegions();
    expect(alert.textContent).toBe('');

    fireEvent.click(screen.getByRole('button', { name: '1' }));
    expect(pinRegions().polite).toBe(polite);
    expect(pinRegions().alert).toBe(alert);
    expect(polite.textContent).toBe('1 Ziffer eingegeben');

    for (const digit of ['3', '5', '7'])
      fireEvent.click(screen.getByRole('button', { name: digit }));
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    await waitFor(() => expect(alert.textContent).toContain('PIN stimmt nicht.'));
    expect(pinRegions().polite).toBe(polite);
    expect(pinRegions().alert).toBe(alert);

    for (const digit of PIN) fireEvent.click(screen.getByRole('button', { name: digit }));
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    await waitFor(() => expect(alert.textContent).toContain('Zu viele falsche Versuche.'));
    expect(pinRegions().polite).toBe(polite);
    expect(pinRegions().alert).toBe(alert);
  });
});
