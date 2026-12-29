import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateOrderBody, OperatorPermission } from '@fluvo/schemas';
import { findRow, OPERATOR, renderApp, settle } from './App.operator-access.test-support';
import type { CreateOrderOutcome, NewOrderApi } from './api/new-order';
import { newOrderApi } from './area/area.test-support';
import { createTransportSignal } from './connectivity/transport-signal';
import { fakeHealth } from '../test/health-doubles';
import { historySettled } from '../test/history-settle';

// Der Weg zu „Neue Bestellung“ im Betreiber-Zugriff (ADR 0075): Mit der Befugnis für Bestellungen führen Kopfknopf und
// Adresse hinein, ohne sie zur Übersicht. Eingaben leben nur im Arbeitsspeicher und enden mit dem Zugriff — keine
// Gästedaten wandern in den nächsten Zugriff oder in ein anderes Restaurant. Erfundene Testdaten.

const RETURN_URL = `https://betreiber.example.test/kunden/${OPERATOR.tenant_id}`;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

const page = () => screen.findByRole('complementary', { name: 'Bestellzettel' });
const newOrderGroup = () => screen.getByRole('group', { name: 'Neue Bestellung' });

async function startDelivery(): Promise<HTMLElement> {
  await findRow();
  fireEvent.click(within(newOrderGroup()).getByRole('button', { name: /Lieferung/ }));
  return page();
}

// Eine Eingabe mit einem Artikel und einem Namen darin.
async function fill(): Promise<void> {
  await startDelivery();
  fireEvent.click(await screen.findByRole('button', { name: /^23 Pizza Funghi/ }));
  await screen.findByRole('list', { name: 'Positionen' });
  fireEvent.click(screen.getByRole('tab', { name: /Kunde/ }));
  fireEvent.change(await screen.findByRole('textbox', { name: /Name/ }), {
    target: { value: 'Testkunde Ende (erfunden)' },
  });
}

describe('Betreiber-Zugriff: „Neue Bestellung“ erreichen', () => {
  it('öffnet die Aufnahme über den Kopfknopf, ohne Sperrgrund', async () => {
    renderApp();
    await findRow();

    for (const button of within(newOrderGroup()).getAllByRole('button')) {
      expect(button.getAttribute('aria-disabled')).toBeNull();
      expect(button.closest('.access-lock')).toBeNull();
    }
    await startDelivery();

    expect(window.location.pathname).toBe('/neu');
  });

  it('bleibt nach einem Neuladen auf `/neu`, mit einer leeren Eingabe', async () => {
    renderApp({ path: '/neu' });

    await page();
    expect(window.location.pathname).toBe('/neu');
  });

  it.each<readonly (readonly OperatorPermission[] | undefined)[]>([[['receipt']], [undefined]])(
    'führt ohne die Befugnis für Bestellungen von `/neu` zur Übersicht (%o)',
    async (permissions) => {
      renderApp({ path: '/neu', permissions });

      await findRow();
      expect(window.location.pathname).toBe('/');
      expect(screen.queryByRole('complementary', { name: 'Bestellzettel' })).toBeNull();
    },
  );

  it('nennt am Logo der Aufnahme das Ziel „Zum Inhaber-Bereich“', async () => {
    renderApp({ path: '/neu' });
    await page();

    expect(screen.getByRole('button', { name: /Zum Inhaber-Bereich/ })).toBeDefined();
    expect(screen.queryByRole('button', { name: /Zur Bereichswahl/ })).toBeNull();
  });

  it('legt im Browser nichts ab', async () => {
    renderApp();
    await fill();

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('nennt bei voller Eingabe-Leiste kein Papier', async () => {
    renderApp();
    await fill();
    for (let n = 0; n < 5; n += 1) {
      const next = screen.getAllByRole('button', { name: 'Neue Bestellung' })[0];
      if (next === undefined || next.getAttribute('aria-disabled') === 'true') break;
      fireEvent.click(next);
      fireEvent.click(await screen.findByRole('button', { name: /^23 Pizza Funghi/ }));
      await screen.findByRole('list', { name: 'Positionen' });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Übersicht' }));
    await findRow();
    fireEvent.click(within(newOrderGroup()).getByRole('button', { name: /Abholung/ }));

    await screen.findByText(/Eingaben offen/);
    expect(document.body.textContent).not.toMatch(/Papier/);
  });
});

describe('Betreiber-Zugriff: Aufnahme ohne Netz', () => {
  it('nennt auf der Aufnahme kein Papier, auch nicht nach der Rückkehr', async () => {
    const health = fakeHealth('reachable');
    renderApp({
      extra: {
        transport: createTransportSignal(),
        healthApi: health.api,
        connectivityTicker: () => () => undefined,
        outageSayDelayMs: 0,
      },
    });
    await fill();
    health.set('unreachable');
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await screen.findAllByText('Keine Verbindung.');
    expect(document.body.textContent).not.toMatch(/Papier/);

    health.set('reachable');
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(screen.queryByText('Keine Verbindung.')).toBeNull());
    expect(document.body.textContent).not.toMatch(/Papier/);
  });
});

describe('Betreiber-Zugriff: Eingaben enden mit dem Zugriff', () => {
  function leaving() {
    const asked: boolean[] = [];
    const left: string[] = [];
    // Wie der Browser: Beim Verlassen fragt er, ob eine Rückfrage nötig ist.
    const leaveTo = (url: string) => {
      asked.push(!window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
      left.push(url);
    };
    return { asked, left, leaveTo };
  }

  it('verlässt die App nach „Zugriff beenden“ ohne Rückfrage des Browsers', async () => {
    const { asked, left, leaveTo } = leaving();
    const h = renderApp({ extra: { leaveTo } });
    await findRow();
    h.session = {
      status: 'ok',
      session: { ...OPERATOR, operator_return_url: RETURN_URL },
    };
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await settle();
    await fill();
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Zugriff beenden' }));

    await waitFor(() => expect(left).toEqual([RETURN_URL]));
    expect(asked).toEqual([false]);
  });

  it('bleibt nach „Zugriff beenden“ stehen und nennt die Bestellung ohne Bestätigung', async () => {
    const { left, leaveTo } = leaving();
    const h = renderApp({
      extra: {
        leaveTo,
        newOrderApi: {
          ...newOrderApi,
          createOrder: () => new Promise<CreateOrderOutcome>(() => undefined),
        } satisfies NewOrderApi,
      },
    });
    await findRow();
    h.session = { status: 'ok', session: { ...OPERATOR, operator_return_url: RETURN_URL } };
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await settle();
    fireEvent.click(within(newOrderGroup()).getByRole('button', { name: /Mitnehmen/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^23 Pizza Funghi/ }));
    fireEvent.click(await screen.findByRole('tab', { name: /Kunde/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Trotzdem anlegen' }));

    fireEvent.click(screen.getByRole('button', { name: 'Zugriff beenden' }));
    // Die Seite bleibt stehen, also wird kein Rückweg versprochen.
    expect(
      within(screen.getByRole('region', { name: 'Betreiber-Zugriff' })).getByRole('status')
        .textContent,
    ).toBe('Zugriff wird beendet.');

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await screen.findByText(/Eine Bestellung blieb ohne Bestätigung/);
    expect(screen.queryByText(/Es geht zurück/)).toBeNull();
    expect(
      screen
        .getByRole('link', { name: 'Zur Seite des Betriebs im Betreiber-Bereich' })
        .getAttribute('href'),
    ).toBe(RETURN_URL);
    expect(left).toEqual([]);
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
    await historySettled();
  });

  it('trägt keine Eingabe in einen anderen Zugriff', async () => {
    const h = renderApp();
    await fill();
    h.session = {
      status: 'ok',
      session: {
        ...OPERATOR,
        tenant_id: '0d0d0d0d-0000-4000-8000-00000000a095',
        restaurant: { name: 'Zweites Lokal (erfunden)' },
        access_started_at: '2026-10-06T10:20:00.000Z',
      },
    };
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await screen.findByText(/Zweites Lokal/);
    await settle();
    expect(screen.queryByRole('list', { name: 'Positionen' })).toBeNull();
    expect(document.body.innerHTML).not.toContain('Testkunde Ende');
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  });

  it('zeigt „Zugriff beendet“, wenn der Zugriff beim Anlegen vorbei ist, und behält nichts', async () => {
    const created: CreateOrderBody[] = [];
    const h = renderApp({
      extra: {
        newOrderApi: {
          ...newOrderApi,
          createOrder: async (body: CreateOrderBody): Promise<CreateOrderOutcome> => {
            created.push(body);
            h.session = { status: 'unauthenticated' };
            return { status: 'session_expired' };
          },
        } satisfies NewOrderApi,
      },
    });
    await findRow();
    fireEvent.click(within(newOrderGroup()).getByRole('button', { name: /Mitnehmen/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^23 Pizza Funghi/ }));
    fireEvent.click(await screen.findByRole('tab', { name: /Kunde/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Trotzdem anlegen' }));

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(created).toHaveLength(1);
    // Auch wenn sie sicher nicht entstand: Wer sie abgeschickt hat, erfährt, dass die Bestätigung fehlt.
    screen.getByText(/Eine Bestellung blieb ohne Bestätigung/);
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
    await historySettled();
  });
});
