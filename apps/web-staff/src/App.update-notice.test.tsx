import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PersonForDevice, SessionInfo } from '@fluvo/schemas';
import { fakeUpdateStatus } from '../test/update-status-double';
import type { AuthApi } from './api/auth';
import type { OrderCommandResult, OrdersApi } from './api/orders';
import { App } from './App';
import { createTransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { chooseAnnahme } from './area/area.test-support';

// Bevor die App von selbst neu lädt, sagt sie es: sichtbar und höflich über die Ansage-Region des jeweiligen
// Bildschirms. Ein Vorleser im Lesemodus schickt keine Tastenereignisse; ohne Ansage träfe ihn das Neuladen
// unvorbereitet (WCAG 2.2.1). Auch auf den Bildschirmen vor der Hülle, denn dort ist meist nichts offen.
// Erfundene Testdaten.

const RELOAD_SOON = 'Die App lädt gleich neu.';
const STUCK = 'Aktualisierung klemmt, bitte melden.';

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'Aushilfe Alex (erfunden)',
  role: 'annahme',
};

const SESSION: SessionInfo = {
  user: ALEX,
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const ordersApi: OrdersApi = {
  async listOrders(view) {
    return view === 'open'
      ? {
          status: 'ok',
          view,
          list: {
            orders: [],
            incomplete: [],
            server_time: '2026-10-06T10:05:00.000Z',
            preorder_highlight_minutes: 30,
            truncated: false,
          },
        }
      : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
  },
  advanceOrder: async (): Promise<OrderCommandResult> => ({ status: 'error' }),
  cancelOrder: async (): Promise<OrderCommandResult> => ({ status: 'error' }),
  completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
  acknowledgeOrder: async (): Promise<OrderCommandResult> => ({ status: 'error' }),
  getOrderDetail: async () => ({ status: 'not_found' }),
};

function authApi(signedIn: boolean): AuthApi {
  return {
    getSession: async () =>
      signedIn ? { status: 'ok', session: SESSION } : { status: 'unauthenticated' },
    listPeople: async () => ({ status: 'ok', people: [ALEX] }),
    login: async () => ({ status: 'ok' }),
    logout: async () => ({ status: 'ok' }),
  };
}

function renderApp(signedIn: boolean) {
  const status = fakeUpdateStatus();
  render(
    <App
      api={authApi(signedIn)}
      ordersApi={ordersApi}
      sessionTicker={() => () => undefined}
      connectivityTicker={() => () => undefined}
      outageSayDelayMs={0}
      transport={createTransportSignal()}
      updateStatus={status}
    />,
  );
  return status;
}

// Sichtbar ist, was nicht in einer versteckten Ansage-Region steht.
function visibleNotes(text: string): readonly HTMLElement[] {
  return screen
    .queryAllByText(text)
    .filter((element) => element.closest('.visually-hidden') === null);
}

function saidNodes(text: string): readonly HTMLElement[] {
  return screen
    .queryAllByText(text)
    .filter(
      (element) =>
        element.closest('.visually-hidden') !== null &&
        element.closest('[role="status"], [aria-live="polite"]') !== null,
    );
}

function soon(status: ReturnType<typeof fakeUpdateStatus>): void {
  act(() => status.set({ reloadSoon: true, announcesReload: true }));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Ankündigung: in der Hülle', () => {
  it('steht einmal sichtbar in der Leiste und wird einmal höflich angesagt', async () => {
    const status = renderApp(true);
    await screen.findByRole('navigation', { name: 'Ansichten' });
    expect(saidNodes(RELOAD_SOON)).toHaveLength(0);

    soon(status);

    expect(visibleNotes(RELOAD_SOON)).toHaveLength(1);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    expect(within(nav).getByText(RELOAD_SOON)).toBeDefined();
    expect(saidNodes(RELOAD_SOON)).toHaveLength(1);
  });

  it('sagt nicht erneut an, wenn jemand tippt oder die Hülle neu zeichnet', async () => {
    const status = renderApp(true);
    await screen.findByRole('navigation', { name: 'Ansichten' });
    soon(status);
    const said = saidNodes(RELOAD_SOON)[0];

    for (let n = 0; n < 5; n += 1) {
      fireEvent.pointerDown(document.body);
      act(() => status.set({ reloadSoon: true, announcesReload: true }));
    }

    // Derselbe Textknoten: ein Vorleser liest nur einen neuen vor.
    expect(saidNodes(RELOAD_SOON)).toEqual([said]);
  });

  it('sagt nichts, wenn die Ankündigung sichtbar bleibt, die Ansage aber noch im Abstand liegt', async () => {
    const status = renderApp(true);
    await screen.findByRole('navigation', { name: 'Ansichten' });

    act(() => status.set({ reloadSoon: true, announcesReload: false }));

    expect(visibleNotes(RELOAD_SOON)).toHaveLength(1);
    expect(saidNodes(RELOAD_SOON)).toHaveLength(0);
  });

  it('sagt nach dem Abstand mit einem neuen Textknoten wieder an', async () => {
    const status = renderApp(true);
    await screen.findByRole('navigation', { name: 'Ansichten' });
    soon(status);
    const first = saidNodes(RELOAD_SOON)[0];

    act(() => status.set({ announcesReload: false }));
    act(() => status.set({ announcesReload: true }));

    expect(saidNodes(RELOAD_SOON)).toHaveLength(1);
    expect(saidNodes(RELOAD_SOON)[0]).not.toBe(first);
  });

  it('wiederholt die Ansage nicht, wenn der Bildschirm wechselt, während sie gilt', async () => {
    const status = renderApp(true);
    await screen.findByRole('navigation', { name: 'Ansichten' });
    soon(status);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });

    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/ }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });

    expect(saidNodes(RELOAD_SOON)).toHaveLength(0);
    expect(visibleNotes(RELOAD_SOON)).toHaveLength(1);
  });
});

describe('Ankündigung: vor der Hülle', () => {
  it('steht auch auf der Personenliste sichtbar da und wird angesagt', async () => {
    const status = renderApp(false);
    await chooseAnnahme();
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });

    soon(status);

    expect(visibleNotes(RELOAD_SOON)).toHaveLength(1);
    expect(saidNodes(RELOAD_SOON)).toHaveLength(1);
  });

  it('zeigt auch das Festhängen, nicht aber die Fassung, wie bisher nur in der Leiste', async () => {
    const status = renderApp(false);
    await chooseAnnahme();
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });
    expect(visibleNotes(STUCK)).toHaveLength(0);

    act(() => status.set({ stuck: true }));

    expect(visibleNotes(STUCK)).toHaveLength(1);
    expect(screen.queryByText(/^Fassung /)).toBeNull();
  });

  it('zeigt ohne Stand nichts und hängt keinen leeren Kasten ein', async () => {
    renderApp(false);
    await chooseAnnahme();
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });
    expect(document.querySelector('.nav__version')).toBeNull();
  });
});
