import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import type { AppProps } from './App';
import type { OwnerClosingApi } from './api/owner-closing';
import type { OwnerDayApi } from './api/owner-day';
import type { OwnerLogApi } from './api/owner-log';
import type { OwnerOffersApi } from './api/owner-offers';
import type { OwnerOrderApi } from './api/owner-order';
import type { OwnerStaffApi } from './api/owner-staff';
import type { OwnerMenuApi } from './api/owner-menu';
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
import { ACTIVE, fakeAiIntakeApi, ok } from './ai-intake/ai-intake.test-support';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { OwnerPages } from './owner/OwnerPages';
import { createWorkHolds } from './pwa/work-holds';
import { isOwnerAreaEntryOf, OWNER_PATH, ownerAreaEntry, pathForOwnerView } from './view-url';
import { historySettled } from '../test/history-settle';

// Inhaberbereich (ADR 0050 Punkt 4, 5): Person und PIN wie die Annahme, die Rolle kommt vom Server. Der
// Eintritt ersetzt eine Annahme-Sitzung, das Verlassen über das Logo beendet die Inhaber-Sitzung. Der Inhalt
// wird nachgeladen; die Seiten selbst prüfen OwnerOverview/OwnerShell/OwnerProfile.test.tsx. Jede Seite hat ihre
// Adresse unter `/inhaber`; Zurück wechselt zwischen den Seiten und meldet erst hinter der ersten ab. APIs
// hereingereicht, erfundene Testdaten.

const PIN = ['1', '3', '5', '7'];
const loadOwnerShell = () => Promise.resolve({ default: OwnerPages });
const DISH = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const ownerMenuApi: OwnerMenuApi = {
  getMenu: async () => ({
    status: 'ok',
    menu: {
      categories: [
        {
          id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000001',
          name: 'Pizza (erfunden)',
          items: [
            {
              id: DISH,
              name: 'Pizza Funghi (erfunden)',
              item_number: '23',
              available: true,
              variants: [
                { id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000001', name: 'klein', price_cents: 850 },
              ],
              options: [],
              ingredients: [],
              choice_groups: [],
            },
          ],
        },
      ],
      incomplete: [],
    },
  }),
  createIngredient: async () => ({ status: 'session_expired' }),
  updateIngredient: async () => ({ status: 'unclear' }),
  archiveIngredient: async () => ({ status: 'unclear' }),
  createOption: async () => ({ status: 'unclear' }),
  changeOptionPrices: async () => ({ status: 'unclear' }),
  archiveOption: async () => ({ status: 'unclear' }),
  restoreOption: async () => ({ status: 'unclear' }),
  createCategory: async () => ({ status: 'unclear' }),
  renameCategory: async () => ({ status: 'unclear' }),
  moveCategory: async () => ({ status: 'unclear' }),
  removeCategory: async () => ({ status: 'unclear' }),
  createSize: async () => ({ status: 'unclear' }),
  renameSize: async () => ({ status: 'unclear' }),
  moveSize: async () => ({ status: 'unclear' }),
  removeSize: async () => ({ status: 'unclear' }),
  setSizePrice: async () => ({ status: 'unclear' }),
  removeSizePrice: async () => ({ status: 'unclear' }),
  createChoiceGroup: async () => ({ status: 'unclear' }),
  renameChoiceGroup: async () => ({ status: 'unclear' }),
  removeChoiceGroup: async () => ({ status: 'unclear' }),
  createChoice: async () => ({ status: 'unclear' }),
  updateChoice: async () => ({ status: 'unclear' }),
  removeChoice: async () => ({ status: 'unclear' }),
  copyChoiceGroups: async () => ({ status: 'unclear' }),
  assignPriceSize: async () => ({ status: 'unclear' }),
  setSinglePrice: async () => ({ status: 'unclear' }),
  getMaintenance: async () => ({
    status: 'ok',
    maintenance: {
      categories: [{ id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000001', name: 'Pizza (erfunden)' }],
      archived: [],
      items: [],
    },
  }),
  createItem: async () => ({ status: 'unclear' }),
  changePrices: async () => ({ status: 'unclear' }),
  setAvailability: async () => ({ status: 'unclear' }),
  archiveItem: async () => ({ status: 'unclear' }),
  restoreItem: async () => ({ status: 'unclear' }),
  changeDetails: async () => ({ status: 'unclear' }),
  changeLegal: async () => ({ status: 'unclear' }),
};
const ownerDayApi: OwnerDayApi = {
  getDaySummary: async () => ({
    status: 'ok',
    summary: {
      business_date: '2026-10-06',
      counts: { orders: 3, open: 1, cancelled: 1, ended_unpaid: 0 },
      completed_total_cents: 1590,
      opening: { open: true, open_until: '23:00' },
      unclosed_earlier: { count: 1, oldest: '2026-10-05' },
      incomplete: { orders: [], truncated: false, unchecked: [] },
    },
  }),
  reviewIncompleteOrders: async () => ({ status: 'unclear' }),
};
const ownerStaffApi: OwnerStaffApi = {
  listPeople: async () => ({
    status: 'ok',
    people: [
      {
        id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
        display_name: 'Inhaber Test (erfunden)',
        role: 'owner',
        active: true,
        has_pin: true,
      },
    ],
  }),
  listDevices: async () => ({ status: 'ok', devices: [] }),
  createPerson: async () => ({ status: 'unclear' }),
  setPin: async () => ({ status: 'unclear' }),
  deactivate: async () => ({ status: 'unclear' }),
  revokeDevice: async () => ({ status: 'unclear' }),
  registerDevice: async () => ({ status: 'unclear' }),
};
// Der Tagesabschluss liest je Tag; heute ist alles beendet, der Vortag hat noch eine offene Bestellung.
const closingRequests: (string | null)[] = [];
const ownerClosingApi: OwnerClosingApi = {
  getClosing: async (day) => {
    closingRequests.push(day);
    return {
      status: 'ok',
      closing: {
        business_date: day ?? '2026-10-06',
        is_today: day === null,
        closed: null,
        open_orders:
          day === null
            ? []
            : [
                {
                  id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
                  order_number: '0301',
                  order_type: 'pickup',
                  received_at: '2026-10-05T17:00:00.000Z',
                  contact_name: null,
                },
              ],
        open_orders_truncated: false,
        open_until: null,
        counts: { orders: 3, open: day === null ? 0 : 1, cancelled: 1, ended_unpaid: 0 },
        completed_total_cents: 1590,
        by_person: [],
        unclosed_earlier: { count: 1, oldest: '2026-10-05' },
        incomplete: { orders: [], truncated: false, unchecked: [] },
      },
    };
  },
  closeDay: async () => ({ status: 'unclear' }),
  reopenDay: async () => ({ status: 'unclear' }),
};
const ownerLogApi: OwnerLogApi = {
  readLog: async () => ({ status: 'ok', page: { entries: [], next: null } }),
};
const CLOSING_PATH = pathForOwnerView('closing');
const MENU_PATH = pathForOwnerView('menu');
const PROFILE_PATH = pathForOwnerView('profile');

function renderApp(auth = fakeAuth(), extra: Partial<AppProps> = {}) {
  const view = render(
    <App
      api={auth.api}
      ordersApi={emptyOrdersApi}
      newOrderApi={newOrderApi}
      loadOwnerShell={loadOwnerShell}
      ownerMenuApi={ownerMenuApi}
      ownerDayApi={ownerDayApi}
      ownerClosingApi={ownerClosingApi}
      ownerStaffApi={ownerStaffApi}
      ownerLogApi={ownerLogApi}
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

// Steht wie nach PIN und Neuladen im Bereich: Adresse und Marke der geöffneten Sitzung.
function atOwnerArea(path: string = OWNER_PATH): void {
  window.history.replaceState(ownerAreaEntry(sessionOf(OWNER).signed_in_at), '', path);
}

// Der Bereich beginnt mit der Übersicht.
async function findOwnerArea(): Promise<HTMLElement> {
  return screen.findByRole('heading', { level: 1, name: 'Übersicht' });
}

async function findMenuPage(): Promise<HTMLElement> {
  return screen.findByRole('heading', { level: 1, name: 'Speisekarte' });
}

function ownerNav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Ansichten' });
}

function menuTile(): HTMLElement {
  return within(screen.getByRole('region', { name: 'Einstellen' })).getByRole('link', {
    name: /^Speisekarte/,
  });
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
    expect(screen.getByText(/PIN vergessen: flovu schickt dir einen neuen Link\./)).toBeDefined();
  });

  it('öffnet nach Person und PIN den Inhaberbereich, keine Annahme', async () => {
    const { auth } = renderApp();

    await ownerSignIn();

    const heading = await findOwnerArea();
    expect(auth.calls.login).toEqual([OWNER.user_id]);
    expect(window.location.pathname).toBe('/inhaber');
    expect(
      within(ownerNav()).getByRole('link', { name: 'Übersicht' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(screen.queryByRole('group', { name: 'Neue Bestellung' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it.each([
    ['Inhaber', 'Pizzeria Vorführung (erfunden) · Inhaber ·'],
    ['Inhaberin Test (erfunden)', 'Pizzeria Vorführung (erfunden) · Inhaberin Test (erfunden) ·'],
    ['Test Person (erfunden)', 'Pizzeria Vorführung (erfunden) · Inhaber Test Person (erfunden) ·'],
  ])('nennt die Rolle im Kopf nicht doppelt: %s', async (name, expected) => {
    atOwnerArea();
    renderApp(fakeAuth(sessionOf({ ...OWNER, display_name: name })));
    await findOwnerArea();
    expect(screen.getByRole('banner').textContent).toContain(expected);
  });

  it('führt von der Übersicht zur Speisekarte des Servers und wieder zurück', async () => {
    renderApp();
    await ownerSignIn();
    await findOwnerArea();

    fireEvent.click(menuTile(), { button: 0 });

    await findMenuPage();
    expect(window.location.pathname).toBe(MENU_PATH);
    const main = screen.getByRole('main');
    expect(await within(main).findByText('Pizza Funghi (erfunden)')).toBeDefined();
    expect(main.textContent).not.toContain('noch im Aufbau');
    fireEvent.click(within(main).getByRole('link', { name: 'Übersicht' }), { button: 0 });
    await findOwnerArea();
    expect(window.location.pathname).toBe(OWNER_PATH);
  });

  it('macht Kopf und Leiste hinter einem offenen Blatt inert, das Logo ist danach wieder da', async () => {
    atOwnerArea(MENU_PATH);
    renderApp(fakeAuth(sessionOf(OWNER)));
    await findMenuPage();
    const header = screen.getByRole('banner');
    expect(header.hasAttribute('inert')).toBe(false);
    expect(ownerNav().hasAttribute('inert')).toBe(false);

    fireEvent.click(await screen.findByRole('button', { name: /^Bearbeiten/ }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(header.hasAttribute('inert')).toBe(true));
    expect(ownerNav().hasAttribute('inert')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    await waitFor(() => expect(header.hasAttribute('inert')).toBe(false));
    expect(ownerNav().hasAttribute('inert')).toBe(false);
    // Der Knopf nimmt den Eintrag des Blatts im Verlauf zurück; das Blatt ist schon zu, bevor der Schritt ankommt.
    await historySettled();
  });

  it('führt nach abgelaufener Sitzung beim Speichern auf die Inhaber-Anmeldung, nicht in die Annahme', async () => {
    atOwnerArea(MENU_PATH);
    renderApp(fakeAuth(sessionOf(OWNER)));
    await findMenuPage();
    fireEvent.click(await screen.findByRole('button', { name: /^Bearbeiten/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Zutat anlegen' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mais (erfunden)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zutat speichern' }));

    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    // Das offene Blatt nimmt beim Aushängen seinen Eintrag im Verlauf zurück.
    await historySettled();
    expect(screen.getByText('Bitte neu anmelden.')).toBeDefined();
  });

  it('bleibt nach dem Neuladen auf der Adresse des Bereichs drin', async () => {
    atOwnerArea();
    renderApp(fakeAuth(sessionOf(OWNER)));

    await findOwnerArea();
  });

  it('öffnet die Adresse des Bereichs nie für eine Annahme-Sitzung', async () => {
    window.history.replaceState(null, '', '/inhaber');
    renderApp(fakeAuth(sessionOf(ALEX)));

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { level: 1, name: 'Übersicht' })).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('der Inhaber an der Annahme bleibt in der Annahme, auch nach dem Neuladen', async () => {
    renderApp(fakeAuth(sessionOf(OWNER)));

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { level: 1, name: 'Übersicht' })).toBeNull();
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

// ADR 0050 Punkt 4, 5: Die Adresse gibt keine Rechte. In den Bereich führt nur die PIN; ein Neuladen hält nur,
// was diese Sitzung schon per PIN geöffnet hat. Sonst käme, wer am Tablet einer Inhaber-Sitzung in der Annahme
// steht, über Adresse, Verlauf oder Neuladen ohne PIN hinein.
describe('Neuladen und Adresse', () => {
  it('bleibt nach PIN und Neuladen im Bereich', async () => {
    const auth = fakeAuth();
    const { view } = renderApp(auth);
    await ownerSignIn();
    await findOwnerArea();

    view.unmount();
    renderApp(auth);

    await findOwnerArea();
    expect(auth.calls.login).toHaveLength(1);
  });

  it('die Adresse allein öffnet den Bereich nicht, auch nicht für eine Inhaber-Sitzung aus der Annahme', async () => {
    window.history.replaceState(null, '', OWNER_PATH);
    renderApp(fakeAuth(sessionOf(OWNER)));

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { level: 1, name: 'Übersicht' })).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('der Verlaufseintrag einer früheren Sitzung öffnet ihn nicht', async () => {
    window.history.replaceState(ownerAreaEntry('2026-10-05T08:00:00.000Z'), '', OWNER_PATH);
    renderApp(fakeAuth(sessionOf(OWNER)));

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { level: 1, name: 'Übersicht' })).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('Neuladen auf der Wahl führt eine Inhaber-Sitzung aus der Annahme zurück in die Annahme', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    const { view } = renderApp(auth);
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    tapLogo();
    await findChoice();

    view.unmount();
    renderApp(auth);

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { level: 1, name: 'Übersicht' })).toBeNull();
  });

  it('Neuladen auf der Inhaber-Anmeldung vor der PIN führt nicht hinein', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    const { view } = renderApp(auth);
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    tapLogo();
    await findChoice();
    fireEvent.click(areaTile('Inhaber'));
    await screen.findByRole('heading', { name: 'Inhaber anmelden' });

    view.unmount();
    renderApp(auth);

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { level: 1, name: 'Übersicht' })).toBeNull();
  });

  it('nach dem Verlassen bleibt keine Marke: Neue Anmeldung in der Annahme führt nicht hinein', async () => {
    const auth = fakeAuth();
    const { view } = renderApp(auth);
    await ownerSignIn();
    await findOwnerArea();
    tapLogo();
    await findChoice();
    expect(window.history.state).toBeNull();

    fireEvent.click(areaTile('Annahme'));
    await signInWithPin(/Inhaber Test/, PIN);
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    view.unmount();
    renderApp(auth);

    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(screen.queryByRole('heading', { level: 1, name: 'Übersicht' })).toBeNull();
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
    expect(screen.queryByRole('heading', { level: 1, name: 'Übersicht' })).toBeNull();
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
    atOwnerArea();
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
    atOwnerArea();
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
    atOwnerArea();
    renderApp(auth);
    await findOwnerArea();

    tapLogo();

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('nicht geklappt'));
    expect(screen.getByRole('heading', { level: 1, name: 'Übersicht' })).toBeDefined();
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
    atOwnerArea();
    renderApp(auth);
    await findOwnerArea();

    tapLogo();

    await findChoice();
  });

  it('schickt bei doppeltem Tipp nur ein Abmelden ab', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    atOwnerArea();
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
    atOwnerArea();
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
    atOwnerArea();
    renderApp(auth);
    await findOwnerArea();

    auth.session = null;
    window.dispatchEvent(new Event('focus'));

    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    expect(screen.getByText('Bitte neu anmelden.')).toBeDefined();
  });
});

// Die Zurück-Geste wirkt wie der Tipp aufs Logo: Adresse und Ansicht laufen nie auseinander, und niemand bleibt
// still als Inhaber angemeldet (ADR 0050 Punkt 5).
describe('Zurück-Geste im Inhaberbereich', () => {
  async function ownerAreaAfterPin(auth: ReturnType<typeof fakeAuth>): Promise<void> {
    renderApp(auth);
    await ownerSignIn();
    await findOwnerArea();
    expect(window.location.pathname).toBe(OWNER_PATH);
  }

  it('meldet ab und führt zur Wahl, Adresse und Ansicht stimmen überein', async () => {
    const auth = fakeAuth();
    await ownerAreaAfterPin(auth);

    window.history.back();

    await findChoice();
    expect(auth.calls.logout).toBe(1);
    expect(auth.session).toBeNull();
    expect(window.location.pathname).toBe('/');
    expect(window.history.state).toBeNull();
    expect(
      await screen.findByText('Inhaber Test (erfunden) abgemeldet.', { selector: '.toast' }),
    ).toBeDefined();
  });

  it('bleibt, wenn das Abmelden scheitert, mit passender Adresse und „Erneut versuchen“', async () => {
    const auth = fakeAuth();
    auth.logoutReply = { status: 'network' };
    await ownerAreaAfterPin(auth);

    window.history.back();

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('nicht geklappt'));
    expect(screen.getByRole('heading', { level: 1, name: 'Übersicht' })).toBeDefined();
    expect(window.location.pathname).toBe(OWNER_PATH);
    expect(auth.session?.user.role).toBe('owner');

    auth.logoutReply = null;
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    await findChoice();
    expect(window.location.pathname).toBe('/');
    expect(auth.session).toBeNull();
  });

  it('ein Neuladen während des Abmeldens bleibt im Bereich, nicht in der Annahme', async () => {
    const auth = fakeAuth();
    let logouts = 0;
    const api = {
      ...auth.api,
      logout: () => {
        logouts += 1;
        return new Promise<{ readonly status: 'ok' }>(() => undefined);
      },
    };
    renderApp(auth, { api });
    await ownerSignIn();
    await findOwnerArea();

    window.history.back();

    await waitFor(() => expect(logouts).toBe(1));
    expect(window.location.pathname).toBe(OWNER_PATH);
    expect(isOwnerAreaEntryOf(window.history.state, sessionOf(OWNER).signed_in_at)).toBe(true);
  });

  it('schickt bei zweimal Zurück nur ein Abmelden ab', async () => {
    const auth = fakeAuth();
    let logouts = 0;
    let finish: (() => void) | undefined;
    const api = {
      ...auth.api,
      logout: () => {
        logouts += 1;
        return new Promise<{ readonly status: 'ok' }>((resolve) => {
          finish = () => resolve({ status: 'ok' });
        });
      },
    };
    renderApp(auth, { api });
    await ownerSignIn();
    await findOwnerArea();

    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));

    expect(logouts).toBe(1);
    finish?.();
    await findChoice();
  });

  it('außerhalb des Bereichs meldet Zurück niemanden ab', async () => {
    const auth = fakeAuth(sessionOf(ALEX));
    renderApp(auth);
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));

    expect(auth.calls.logout).toBe(0);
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
    let arrive: () => void = () => undefined;
    const second = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const auth = fakeAuth(sessionOf(OWNER));
    atOwnerArea();
    renderApp(auth, {
      loadOwnerShell: () => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error('chunk nicht ladbar'))
          : second.then(() => ({ default: OwnerPages }));
      },
    });

    const heading = await screen.findByRole('heading', {
      name: 'Der Inhaberbereich lädt gerade nicht.',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByRole('button', { name: /Zur Bereichswahl/ })).toBeDefined();
    expect(screen.queryByText('Einen Moment…')).toBeNull();

    expect(screen.getByRole('button', { name: 'App neu laden' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    // Der Knopf mit dem Fokus ist weg: Er geht auf den Ladehinweis, nicht ins Leere.
    const loading = await screen.findByText('Einen Moment…');
    await waitFor(() => expect(document.activeElement).toBe(loading));

    await act(async () => arrive());
    await findOwnerArea();
    expect(attempts).toBe(2);
  });

  it('lässt sich auch im Fehlerzustand über das Logo verlassen', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    atOwnerArea();
    renderApp(auth, { loadOwnerShell: () => Promise.reject(new Error('chunk nicht ladbar')) });

    await screen.findByRole('heading', { name: 'Der Inhaberbereich lädt gerade nicht.' });
    tapLogo();

    await findChoice();
    expect(auth.calls.logout).toBe(1);
  });

  it('zeigt während des Nachladens einen Zwischenstand mit Logo', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    atOwnerArea();
    renderApp(auth, { loadOwnerShell: () => new Promise(() => undefined) });

    expect(await screen.findByText('Einen Moment…')).toBeDefined();
    expect(await screen.findByRole('button', { name: /Zur Bereichswahl/ })).toBeDefined();
  });
});

describe('Seiten des Inhaberbereichs', () => {
  it('wechselt über Kachel und Leiste die Seite; Adresse, Leiste und Titel folgen', async () => {
    renderApp();
    await ownerSignIn();
    await findOwnerArea();
    expect(document.title).toBe('Übersicht · Inhaber · flovu');

    fireEvent.click(menuTile(), { button: 0 });
    const menuHeading = await findMenuPage();
    await waitFor(() => expect(document.activeElement).toBe(menuHeading));
    expect(window.location.pathname).toBe(MENU_PATH);
    expect(
      within(ownerNav()).getByRole('link', { name: 'Speisekarte' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(document.title).toBe('Speisekarte · Inhaber · flovu');

    fireEvent.click(within(ownerNav()).getByRole('link', { name: /^Profil von/ }), { button: 0 });
    const profileHeading = await screen.findByRole('heading', { level: 1, name: 'Profil' });
    await waitFor(() => expect(document.activeElement).toBe(profileHeading));
    expect(window.location.pathname).toBe(PROFILE_PATH);
    expect(document.title).toBe('Profil · Inhaber · flovu');
  });

  it('führt über die Kachel zu Mitarbeitern und Geräten; Adresse und Titel folgen', async () => {
    renderApp();
    await ownerSignIn();
    await findOwnerArea();
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Einstellen' })).getByRole('link', {
        name: /^Mitarbeiter und Geräte/,
      }),
      { button: 0 },
    );
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Mitarbeiter und Geräte',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(window.location.pathname).toBe(pathForOwnerView('staff'));
    expect(document.title).toBe('Mitarbeiter und Geräte · Inhaber · flovu');
  });

  it('führt über die Kachel zu den Angeboten und über „Übersicht“ zurück; Adresse und Titel folgen', async () => {
    const ownerOffersApi: OwnerOffersApi = {
      getOffers: async () => ({
        status: 'ok',
        offers: { offers: [], upcoming_holidays: [], incomplete: [] },
      }),
      setActive: async () => ({ status: 'unclear' }),
      create: async () => ({ status: 'unclear' }),
      update: async () => ({ status: 'unclear' }),
      archive: async () => ({ status: 'unclear' }),
      addHoliday: async () => ({ status: 'unclear' }),
      removeHoliday: async () => ({ status: 'unclear' }),
      getCombos: async () => ({ status: 'ok', combos: { combos: [], unreadable: [] } }),
      createCombo: async () => ({ status: 'unclear' }),
      updateCombo: async () => ({ status: 'unclear' }),
      comboToppings: async () => ({ status: 'failed' }),
    };
    renderApp(fakeAuth(), { ownerOffersApi });
    await ownerSignIn();
    await findOwnerArea();
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Einstellen' })).getByRole('link', {
        name: /^Angebote/,
      }),
      { button: 0 },
    );
    const heading = await screen.findByRole('heading', { level: 1, name: 'Angebote' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(window.location.pathname).toBe(pathForOwnerView('offers'));
    expect(document.title).toBe('Angebote · Inhaber · flovu');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Noch keine Angebote' }),
    ).toBeTruthy();

    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Übersicht' }), {
      button: 0,
    });
    await findOwnerArea();
    expect(window.location.pathname).toBe(OWNER_PATH);
  });

  it('Zurück wechselt zwischen den Seiten und meldet erst hinter der ersten ab', async () => {
    const auth = fakeAuth();
    renderApp(auth);
    await ownerSignIn();
    await findOwnerArea();
    fireEvent.click(menuTile(), { button: 0 });
    await findMenuPage();

    window.history.back();

    await findOwnerArea();
    expect(window.location.pathname).toBe(OWNER_PATH);
    expect(auth.calls.logout).toBe(0);

    window.history.back();

    await findChoice();
    expect(auth.calls.logout).toBe(1);
    expect(window.location.pathname).toBe('/');
  });

  it('nach dem Neuladen auf einer Unterseite führt das erste Zurück zur Übersicht, nicht zum Abmelden', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    // Verlauf wie vor dem Neuladen: Übersicht, darauf die Speisekarte.
    atOwnerArea(OWNER_PATH);
    window.history.pushState(ownerAreaEntry(sessionOf(OWNER).signed_in_at), '', MENU_PATH);
    renderApp(auth);
    await findMenuPage();
    expect(window.location.pathname).toBe(MENU_PATH);

    window.history.back();

    await findOwnerArea();
    expect(window.location.pathname).toBe(OWNER_PATH);
    expect(auth.calls.logout).toBe(0);
  });

  it('bleibt nach dem Neuladen auf derselben Seite', async () => {
    atOwnerArea(PROFILE_PATH);
    renderApp(fakeAuth(sessionOf(OWNER)));

    expect(await screen.findByRole('heading', { level: 1, name: 'Profil' })).toBeDefined();
    expect(window.location.pathname).toBe(PROFILE_PATH);
  });

  it('scheitert das Abmelden per Zurück auf einer Unterseite, bleiben Seite und Adresse beisammen', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    auth.logoutReply = { status: 'network' };
    atOwnerArea(MENU_PATH);
    renderApp(auth);
    await findMenuPage();

    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('nicht geklappt'));
    expect(screen.getByRole('heading', { level: 1, name: 'Speisekarte' })).toBeDefined();
    expect(window.location.pathname).toBe(MENU_PATH);
    expect(isOwnerAreaEntryOf(window.history.state, sessionOf(OWNER).signed_in_at)).toBe(true);
  });

  it('Abmelden im Profil beendet die Sitzung wie das Logo', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    atOwnerArea(PROFILE_PATH);
    renderApp(auth);
    await screen.findByRole('heading', { level: 1, name: 'Profil' });

    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));

    await findChoice();
    expect(auth.calls.logout).toBe(1);
    expect(auth.session).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('sperrt Abmelden und Logo, solange das Abmelden läuft; ein weiterer Tipp schickt nichts', async () => {
    const auth = fakeAuth(sessionOf(OWNER));
    let logouts = 0;
    let finish: (() => void) | undefined;
    const api = {
      ...auth.api,
      logout: () => {
        logouts += 1;
        return new Promise<{ readonly status: 'ok' }>((resolve) => {
          finish = () => resolve({ status: 'ok' });
        });
      },
    };
    atOwnerArea(PROFILE_PATH);
    renderApp(auth, { api });
    await screen.findByRole('heading', { level: 1, name: 'Profil' });

    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));

    const leaveButton = screen.getByRole('button', { name: 'Abmelden' });
    const logo = screen.getByRole('button', { name: /Zur Bereichswahl/ });
    await waitFor(() => expect(leaveButton.getAttribute('aria-disabled')).toBe('true'));
    expect(logo.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(leaveButton);
    fireEvent.click(logo);
    expect(logouts).toBe(1);

    finish?.();
    await findChoice();
  });

  it('führt über die Leiste zu „KI und Annahmestopp“; Adresse, Leiste und Titel folgen', async () => {
    atOwnerArea();
    renderApp(fakeAuth(sessionOf(OWNER)), { aiIntakeApi: fakeAiIntakeApi([ok(ACTIVE)]) });
    await findOwnerArea();

    fireEvent.click(within(ownerNav()).getByRole('link', { name: 'KI und Annahmestopp' }), {
      button: 0,
    });

    const heading = await screen.findByRole('heading', { level: 1, name: 'KI und Annahmestopp' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(await screen.findByText('KI an', { selector: 'b' })).toBeDefined();
    expect(window.location.pathname).toBe('/inhaber/ki');
    expect(
      within(ownerNav())
        .getByRole('link', { name: 'KI und Annahmestopp' })
        .getAttribute('aria-current'),
    ).toBe('page');
    expect(document.title).toBe('KI und Annahmestopp · Inhaber · flovu');
  });

  it('führt über die Leiste zum Tagesabschluss von heute; Adresse, Leiste und Titel folgen', async () => {
    atOwnerArea();
    renderApp(fakeAuth(sessionOf(OWNER)));
    await findOwnerArea();

    fireEvent.click(within(ownerNav()).getByRole('link', { name: 'Tagesabschluss' }), {
      button: 0,
    });

    const heading = await screen.findByRole('heading', { level: 1, name: /^Tagesabschluss/ });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(window.location.pathname).toBe(CLOSING_PATH);
    expect(
      within(ownerNav()).getByRole('link', { name: 'Tagesabschluss' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(document.title).toBe('Tagesabschluss · Inhaber · flovu');
    expect(closingRequests.at(-1)).toBeNull();
  });

  it('führt vom Hinweis der Übersicht zum Vortag, Zurück wieder zur Übersicht', async () => {
    atOwnerArea();
    renderApp(fakeAuth(sessionOf(OWNER)));
    await findOwnerArea();

    fireEvent.click(await screen.findByRole('link', { name: /ansehen$/ }), { button: 0 });

    expect(
      await screen.findByRole('heading', { level: 1, name: /^Tagesabschluss Mo\., 5\.10\./ }),
    ).toBeDefined();
    expect(window.location.pathname).toBe('/inhaber/tagesabschluss/2026-10-05');
    expect(closingRequests.at(-1)).toBe('2026-10-05');

    window.history.back();

    await findOwnerArea();
    expect(window.location.pathname).toBe(OWNER_PATH);
  });

  it('bleibt nach dem Neuladen auf dem Tagesabschluss des Vortags', async () => {
    atOwnerArea('/inhaber/tagesabschluss/2026-10-05');
    renderApp(fakeAuth(sessionOf(OWNER)));

    expect(
      await screen.findByRole('heading', { level: 1, name: /^Tagesabschluss Mo\., 5\.10\./ }),
    ).toBeDefined();
    expect(window.location.pathname).toBe('/inhaber/tagesabschluss/2026-10-05');
  });
});

describe('App: Bestellung aus dem Protokoll', () => {
  const ORDER_ID = 'bbbbbbbb-0000-4000-8000-000000000002';
  const ORDER_PATH = `/inhaber/protokoll/bestellung/${ORDER_ID}`;
  const logWithOrder: OwnerLogApi = {
    readLog: async () => ({
      status: 'ok',
      page: {
        entries: [
          {
            id: 'aaaaaaaa-0000-4000-8000-000000000001',
            at: '2026-10-06T09:34:00.000Z',
            area: 'orders',
            actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
            warning_confirmed: false,
            change: {
              type: 'order.cancelled',
              order: { id: ORDER_ID, number: '0412' },
              reason: 'kunde_abgesagt',
            },
          },
        ],
        next: null,
      },
    }),
  };
  const orderApi: OwnerOrderApi = {
    readOrder: async () => ({
      status: 'ok',
      view: {
        order: {
          id: ORDER_ID,
          order_number: '0412',
          order_type: 'pickup',
          status: 'cancelled',
          channel: 'manual',
          acknowledged: true,
          is_preorder: false,
          is_test: false,
          current_revision: 1,
          business_date: '2026-10-06',
          received_at: '2026-10-06T09:02:00.000Z',
          due_at: null,
          confirmed_minutes: null,
          quoted_minutes: null,
          subtotal_cents: 0,
          total_cents: 0,
          manual_total: null,
          combo_groups: [],
          positions: [],
          customer: null,
          delivery: null,
          delivery_address_pending: false,
          ended_at: '2026-10-06T09:34:00.000Z',
          reason_code: 'kunde_abgesagt',
        },
        history: { entries: [], omitted: 0 },
      },
    }),
  };

  it('öffnet die Bestellung aus dem Protokoll unter eigener Adresse, Zurück führt ins Protokoll', async () => {
    atOwnerArea(pathForOwnerView('log'));
    renderApp(fakeAuth(sessionOf(OWNER)), { ownerLogApi: logWithOrder, ownerOrderApi: orderApi });
    await screen.findByRole('heading', { level: 1, name: 'Protokoll' });

    fireEvent.click(
      await screen.findByRole('link', { name: /Bestellung 0412 storniert: Kunde hat abgesagt/ }),
      { button: 0 },
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' })).toBeDefined();
    expect(window.location.pathname).toBe(ORDER_PATH);
    expect(document.title).toBe('Bestellung · Inhaber · flovu');

    window.history.back();

    expect(await screen.findByRole('heading', { level: 1, name: 'Protokoll' })).toBeDefined();
    expect(window.location.pathname).toBe(pathForOwnerView('log'));
  });

  it('Zurück aus der Bestellung behält den Bereich „Bestellungen“ und setzt den Fokus auf ihre Zeile', async () => {
    atOwnerArea(pathForOwnerView('log'));
    renderApp(fakeAuth(sessionOf(OWNER)), { ownerLogApi: logWithOrder, ownerOrderApi: orderApi });
    await screen.findByRole('heading', { level: 1, name: 'Protokoll' });
    const chips = () => screen.getByRole('group', { name: 'Bereich wählen' });
    fireEvent.click(within(chips()).getByRole('button', { name: 'Bestellungen' }));
    await waitFor(() =>
      expect(
        within(chips()).getByRole('button', { name: 'Bestellungen' }).getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    fireEvent.click(
      await screen.findByRole('link', { name: /Bestellung 0412 storniert: Kunde hat abgesagt/ }),
      { button: 0 },
    );
    await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' });
    const historyLength = window.history.length;

    fireEvent.click(screen.getByRole('link', { name: 'Protokoll' }), { button: 0 });

    await screen.findByRole('heading', { level: 1, name: 'Protokoll' });
    expect(window.location.pathname).toBe(pathForOwnerView('log'));
    // Zurück im Verlauf, kein neuer Eintrag.
    expect(window.history.length).toBe(historyLength);
    expect(
      within(chips()).getByRole('button', { name: 'Bestellungen' }).getAttribute('aria-pressed'),
    ).toBe('true');
    const row = await screen.findByRole('link', {
      name: /Bestellung 0412 storniert: Kunde hat abgesagt/,
    });
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('Zurück aus einer Bestellung der Übersicht führt in die Übersicht und auf ihre Zeile', async () => {
    atOwnerArea();
    renderApp(fakeAuth(sessionOf(OWNER)), { ownerLogApi: logWithOrder, ownerOrderApi: orderApi });
    await findOwnerArea();
    fireEvent.click(
      await screen.findByRole('link', { name: /Bestellung 0412 storniert: Kunde hat abgesagt/ }),
      { button: 0 },
    );
    await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' });
    expect(window.location.pathname).toBe(ORDER_PATH);
    const historyLength = window.history.length;

    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Übersicht' }), {
      button: 0,
    });

    await findOwnerArea();
    expect(window.location.pathname).toBe(OWNER_PATH);
    expect(window.history.length).toBe(historyLength);
    const row = await screen.findByRole('link', {
      name: /Bestellung 0412 storniert: Kunde hat abgesagt/,
    });
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('bleibt nach dem Neuladen auf der Bestellung', async () => {
    atOwnerArea(ORDER_PATH);
    renderApp(fakeAuth(sessionOf(OWNER)), { ownerLogApi: logWithOrder, ownerOrderApi: orderApi });
    expect(await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' })).toBeDefined();
    expect(window.location.pathname).toBe(ORDER_PATH);
  });
});
