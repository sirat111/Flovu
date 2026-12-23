import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperatorPermission, OperatorSessionInfo } from '@fluvo/schemas';
import type { AuthApi, GetSessionResult } from './api/auth';
import { App } from './App';
import { emptyOrdersApi, newOrderApi } from './area/area.test-support';
import { fakeCallbacksApi, listOf } from './callbacks/callback.test-support';
import type { LoadOwnerShell } from './owner/OwnerArea';
import { OwnerPages } from './owner/OwnerPages';
import { settle } from './owner/owner-menu-access.test-support';
import { FUNGHI_NAME } from './owner/owner-menu-data.test-support';
import { menuServer, type Answer, type MenuServer } from './owner/owner-menu-server.test-support';
import { pathForOwnerView } from './view-url';
import { fakeHealth } from '../test/health-doubles';

// Speisekarte im Betreiber-Zugriff mit der Befugnis `menu` (ADR 0075), in der ganzen App: Der Betreiber kommt ohne PIN
// auf die Seite und pflegt die Karte wie der Inhaber. Ein Tipp ist eine Anfrage; ist der Zugriff vorbei, steht „Zugriff
// beendet“ da. Handeln öffnet keinen Takt, und auf dem Rechner bleibt nichts liegen. APIs hereingereicht, erfundene
// Testdaten.

const OPERATOR: OperatorSessionInfo = {
  access: 'operator',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a095',
  role: 'owner',
  restaurant: { name: 'Pizzeria Karte (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  access_ends_at: '2026-10-06T11:00:00.000Z',
};

const MENU: readonly OperatorPermission[] = ['menu'];

const loadOwnerShell: LoadOwnerShell = () => Promise.resolve({ default: OwnerPages });

function renderMenuApp(answer: Answer = 'ok'): MenuServer {
  window.history.replaceState(null, '', pathForOwnerView('menu'));
  const server = menuServer({ answer });
  let session: GetSessionResult = {
    status: 'ok',
    session: { ...OPERATOR, permissions: [...MENU] },
  };
  const api: AuthApi = {
    // Nach einem 401 hat auch die Sitzungsabfrage keine Sitzung mehr.
    getSession: async () =>
      server.sent.length > 0 && answer === 'session_expired'
        ? (session = { status: 'unauthenticated' })
        : session,
    listPeople: async () => ({ status: 'ok', people: [] }),
    login: async () => ({ status: 'invalid' }),
    logout: async () => ({ status: 'ok' }),
  };
  render(
    <App
      api={api}
      ordersApi={emptyOrdersApi}
      newOrderApi={newOrderApi}
      callbackTicketsApi={fakeCallbacksApi([listOf([])]).api}
      staffAccessApi={{ endAccess: async () => ({ status: 'ended' }) }}
      loadOwnerShell={loadOwnerShell}
      ownerMenuApi={server.api}
      snapshotStorage={{
        read: async () => undefined,
        write: async () => undefined,
        remove: async () => undefined,
      }}
      snapshotBinding={async () => 'b'.repeat(64)}
      staffAccessMark
      healthApi={fakeHealth('reachable').api}
    />,
  );
  return server;
}

const toggle = () => screen.findByRole('button', { name: `Momentan aus: ${FUNGHI_NAME}` });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

describe('Betreiber-Zugriff: Speisekarte mit der Befugnis „menu“', () => {
  it('schaltet ein Gericht mit einem Tipp und einer Anfrage aus', async () => {
    const server = renderMenuApp();
    await screen.findByRole('heading', { level: 1, name: 'Speisekarte' });

    fireEvent.click(await toggle());

    await waitFor(() => expect(server.sent).toEqual(['setAvailability']));
    await settle();
    expect(server.sent).toEqual(['setAvailability']);
  });

  it('zeigt „Zugriff beendet“, wenn der Server den Zugriff nicht mehr kennt', async () => {
    const server = renderMenuApp('session_expired');

    fireEvent.click(await toggle());

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(server.sent).toEqual(['setAvailability']);
  });

  it('fragt nach einer Handlung 20 Minuten lang nichts von selbst und legt nichts ab', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const server = renderMenuApp();
    fireEvent.click(await toggle());
    await waitFor(() => expect(server.sent).toEqual(['setAvailability']));
    await settle();
    const before = { ...server.reads };

    await act(async () => {
      vi.advanceTimersByTime(20 * 60_000);
      await Promise.resolve();
    });

    expect(server.reads).toEqual(before);
    expect(server.sent).toEqual(['setAvailability']);
    expect(localStorage.length).toBe(0);
  });
});
