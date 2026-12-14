import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutageSnapshot, SessionInfo } from '@fluvo/schemas';
import type { GetSessionResult } from './api/auth';
import type { GetOutageOrdersResult, ListOrdersResult, OutageOrdersApi } from './api/orders';
import { App, type AppProps } from './App';
import {
  ALEX,
  emptyOrdersApi,
  fakeAuth,
  findChoice,
  newOrderApi,
  OWNER,
  sessionOf,
  signInWithPin,
  tapLogo,
  type FakeAuth,
} from './area/area.test-support';
import { fakeCallbacksApi, listOf } from './callbacks/callback.test-support';
import { createTransportSignal, type TransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import {
  BINDING,
  CAPTURED_AT,
  DELIVERY,
  fakeMarker,
  fakeStorage,
  PICKUP,
  RESPONSE,
  SNAPSHOT,
  UNACKNOWLEDGED,
  type FakeStorage,
} from './outage/fixtures.test-support';
import { OwnerPages } from './owner/OwnerPages';
import { fakeHealth } from '../test/health-doubles';
import { OWNER_PATH, ownerAreaEntry } from './view-url';

// Stand für den Internetausfall in der App (ADR 0013, Q10, Q75): Die Hülle schreibt ihn nach jedem Laden der
// Übersicht und im Takt der Sitzungsprüfung; Abmelden, Neu-Einrichten, neuer Geschäftstag und Sitzungsverlust
// löschen ihn, ein Personenwechsel nicht. Startet die App ohne Netz und liegt ein gültiger Stand da, zeigt sie
// ihn nur zum Lesen, in einem eigenen Zustand ohne Sitzung; ohne Stand bleibt es bei der Meldung vor der
// Anmeldung. Kommt das Netz zurück, entscheidet die echte Sitzungsprüfung. Speicher, Uhr, Bindung und APIs
// hereingereicht, echte Ablage und Neustart belegt der Ende-zu-Ende-Test. Erfundene Testdaten.

const NOW = new Date('2026-10-06T17:00:00.000Z');
const NOT_SAVED = 'Stand für den Ausfall nicht gesichert.';
const NOT_DELETED = 'Alter Stand ließ sich nicht löschen.';
const PIN = ['1', '3', '5', '7'];

interface Harness {
  readonly auth: FakeAuth;
  readonly storage: FakeStorage;
  readonly health: ReturnType<typeof fakeHealth>;
  readonly outage: { calls: number; reply: GetOutageOrdersResult | Promise<GetOutageOrdersResult> };
  readonly transport: TransportSignal;
  // Wechselt die Antwort auf die Sitzungsprüfung; `null`: wie der Server im Speicher.
  sessionReply: GetSessionResult | null;
  readonly tickSession: () => Promise<void>;
  readonly tickConnectivity: () => Promise<void>;
}

function harness(options: {
  readonly session?: SessionInfo | null;
  readonly sessionReply?: GetSessionResult | null;
  readonly stored?: unknown;
  readonly health?: 'reachable' | 'unreachable' | 'server_error';
  // Das Gerät meldet beim Start kein Netz.
  readonly deviceOffline?: boolean;
  readonly extra?: Partial<AppProps>;
}): Harness {
  if (options.deviceOffline === true) vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const transport = createTransportSignal();
  const auth = fakeAuth(options.session ?? null);
  const storage = fakeStorage(options.stored);
  const health = fakeHealth(options.health ?? 'unreachable');
  const onTicks: { session: () => void; connectivity: () => void } = {
    session: () => undefined,
    connectivity: () => undefined,
  };
  const h: Harness = {
    auth,
    storage,
    health,
    outage: { calls: 0, reply: { status: 'ok', outage: RESPONSE } },
    transport,
    sessionReply: options.sessionReply ?? null,
    tickSession: () => act(async () => onTicks.session()),
    tickConnectivity: () => act(async () => onTicks.connectivity()),
  };
  const outageOrdersApi: OutageOrdersApi = {
    getOutageOrders: async () => {
      h.outage.calls += 1;
      return h.outage.reply;
    },
  };
  render(
    <App
      api={{
        ...auth.api,
        getSession: () =>
          h.sessionReply === null ? auth.api.getSession() : Promise.resolve(h.sessionReply),
      }}
      ordersApi={emptyOrdersApi}
      newOrderApi={newOrderApi}
      healthApi={health.api}
      transport={transport}
      outageOrdersApi={outageOrdersApi}
      callbackTicketsApi={fakeCallbacksApi([listOf([])]).api}
      snapshotStorage={storage}
      snapshotBinding={async () => BINDING}
      snapshotClock={() => NOW}
      sessionTicker={(onTick) => {
        onTicks.session = onTick;
        return () => undefined;
      }}
      connectivityTicker={(onTick) => {
        onTicks.connectivity = onTick;
        return () => undefined;
      }}
      outageSayDelayMs={0}
      loadOwnerShell={() => Promise.resolve({ default: OwnerPages })}
      {...options.extra}
    />,
  );
  return h;
}

const SIGNED_IN = sessionOf(ALEX);

async function findOverview(): Promise<void> {
  await screen.findByRole('heading', { name: 'Offene Bestellungen' });
}

// Start ohne Netz, wie nach einem Neustart im Ausfall.
function coldStart(stored: unknown, session: SessionInfo | null = null): Harness {
  return harness({ session, sessionReply: NETWORK, stored, deviceOffline: true });
}

// Der Stand wird im Hintergrund geschrieben; die Oberfläche wartet nicht darauf.
async function snapshotWritten(storage: FakeStorage, times = 1): Promise<void> {
  await waitFor(() => expect(storage.writes).toBeGreaterThanOrEqual(times));
}

async function findReadOnly(): Promise<HTMLElement> {
  return screen.findByRole('heading', { name: /nur zum Lesen/ });
}

const NETWORK: GetSessionResult = { status: 'network' };

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('Schreiben des Stands', () => {
  it('schreibt nach dem Laden der Übersicht, mit den Gerichten und ohne Name', async () => {
    const { storage } = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(storage);

    expect(storage.value).toMatchObject({
      capturedAt: NOW.toISOString(),
      signed_in_at: SIGNED_IN.signed_in_at,
      device_binding: BINDING,
      orders: [{ id: DELIVERY.id, positions: DELIVERY.positions }, { id: PICKUP.id }],
    });
    expect(JSON.stringify(storage.value)).not.toContain(ALEX.display_name);
    expect(JSON.stringify(storage.value)).not.toContain('Pizzeria');
  });

  it('schreibt beim Neuladen neu, eine leere Liste als leeren Stand', async () => {
    const { storage, outage } = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(storage);
    outage.reply = { status: 'ok', outage: { ...RESPONSE, orders: [] } };

    fireEvent.click(await screen.findByRole('button', { name: 'Neu laden' }));

    await snapshotWritten(storage, 2);
    await waitFor(() => expect(storage.value).toMatchObject({ orders: [] }));
  });

  it('schreibt auch im Takt der Sitzungsprüfung, in jeder Ansicht', async () => {
    const h = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(h.storage);

    await h.tickSession();

    await snapshotWritten(h.storage, 2);
  });

  it('die Übersicht wartet nicht auf den Stand', async () => {
    const h = harness({ session: SIGNED_IN });
    h.outage.reply = new Promise(() => undefined);

    await screen.findByText('Alles im Fluss. Noch keine Bestellung heute.', { selector: 'h2' });

    expect(h.storage.writes).toBe(0);
  });

  it('sagt sichtbar, wenn sich der Stand nicht sichern lässt; die Übersicht bleibt', async () => {
    const { storage, outage } = harness({ session: SIGNED_IN });
    storage.failNext.write = true;
    await findOverview();

    expect(await screen.findByRole('group', { name: NOT_SAVED })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Offene Bestellungen' })).toBeTruthy();
    expect(document.querySelector('.shell__sr')?.textContent).toBe(NOT_SAVED);

    outage.reply = { status: 'ok', outage: RESPONSE };
    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: NOT_SAVED })).toBeNull());
  });

  it('kein Alarm, wenn nur das Netz fehlt: der alte Stand gilt weiter', async () => {
    const { outage, storage } = harness({ session: SIGNED_IN, stored: SNAPSHOT });
    outage.reply = { status: 'network' };
    await findOverview();
    await waitFor(() => expect(outage.calls).toBeGreaterThan(0));

    expect(screen.queryByRole('group', { name: NOT_SAVED })).toBeNull();
    expect(storage.value).toEqual(SNAPSHOT);
  });

  it('ohne Ablage gibt es keinen Stand und keinen Abruf', async () => {
    const getOutageOrders = vi.fn<OutageOrdersApi['getOutageOrders']>();
    const auth = fakeAuth(SIGNED_IN);
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        healthApi={fakeHealth().api}
        transport={createTransportSignal()}
        outageOrdersApi={{ getOutageOrders }}
      />,
    );
    await findOverview();

    expect(getOutageOrders).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: NOT_SAVED })).toBeNull();
  });

  it('der Inhaberbereich fragt den Stand nicht ab', async () => {
    window.history.replaceState(ownerAreaEntry(sessionOf(OWNER).signed_in_at), '', OWNER_PATH);
    const { outage } = harness({ session: sessionOf(OWNER) });
    await screen.findByRole('heading', { level: 1, name: 'Übersicht' });

    expect(outage.calls).toBe(0);
  });
});

describe('Löschen des Stands', () => {
  it('Abmelden löscht ihn', async () => {
    const { storage } = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(storage);

    fireEvent.click(screen.getByRole('button', { name: /Person wechseln|Aushilfe Alex/ }));
    fireEvent.click(await screen.findByRole('button', { name: `${ALEX.display_name} abmelden` }));

    await screen.findByText(`${ALEX.display_name} abgemeldet.`);
    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('ein gescheitertes Abmelden löscht ihn nicht: die Person ist noch angemeldet', async () => {
    const { storage, auth } = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(storage);
    auth.logoutReply = { status: 'network' };

    fireEvent.click(screen.getByRole('button', { name: /Person wechseln|Aushilfe Alex/ }));
    fireEvent.click(await screen.findByRole('button', { name: `${ALEX.display_name} abmelden` }));

    await screen.findByText('Abmelden hat nicht geklappt.');
    expect(storage.value).toBeDefined();
  });

  it('ein Personenwechsel lässt ihn stehen', async () => {
    const { storage } = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(storage);
    const removesBefore = storage.removes;

    fireEvent.click(screen.getByRole('button', { name: /Person wechseln|Aushilfe Alex/ }));
    await screen.findByRole('heading', { name: 'Wer arbeitet jetzt?' });
    await signInWithPin(/Inhaber Test/, PIN);

    await findOverview();
    await snapshotWritten(storage, 2);
    expect(storage.removes).toBe(removesBefore);
    expect(storage.value).toBeDefined();
  });

  it('das Verlassen des Inhaberbereichs beendet die Sitzung und löscht ihn', async () => {
    window.history.replaceState(ownerAreaEntry(sessionOf(OWNER).signed_in_at), '', OWNER_PATH);
    const { storage } = harness({ session: sessionOf(OWNER), stored: SNAPSHOT });
    await screen.findByRole('heading', { level: 1, name: 'Übersicht' });

    tapLogo();

    await findChoice();
    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('eine 401 im Inhaberbereich löscht ihn', async () => {
    window.history.replaceState(ownerAreaEntry(sessionOf(OWNER).signed_in_at), '', OWNER_PATH);
    const { storage } = harness({
      session: sessionOf(OWNER),
      stored: SNAPSHOT,
      extra: {
        ownerMenuApi: {
          getMenu: async () => ({ status: 'session_expired' }),
          createIngredient: async () => ({ status: 'session_expired' }),
          updateIngredient: async () => ({ status: 'session_expired' }),
          archiveIngredient: async () => ({ status: 'session_expired' }),
          createOption: async () => ({ status: 'session_expired' }),
          changeOptionPrices: async () => ({ status: 'session_expired' }),
          archiveOption: async () => ({ status: 'session_expired' }),
          restoreOption: async () => ({ status: 'session_expired' }),
          createCategory: async () => ({ status: 'session_expired' }),
          renameCategory: async () => ({ status: 'session_expired' }),
          moveCategory: async () => ({ status: 'session_expired' }),
          removeCategory: async () => ({ status: 'session_expired' }),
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
          getMaintenance: async () => ({ status: 'session_expired' }),
          createItem: async () => ({ status: 'session_expired' }),
          changePrices: async () => ({ status: 'session_expired' }),
          setAvailability: async () => ({ status: 'session_expired' }),
          archiveItem: async () => ({ status: 'session_expired' }),
          restoreItem: async () => ({ status: 'session_expired' }),
          changeDetails: async () => ({ status: 'session_expired' }),
          changeLegal: async () => ({ status: 'session_expired' }),
        },
      },
    });

    await screen.findByText('Bitte neu anmelden.');

    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('eine 401 der Übersicht löscht ihn', async () => {
    const list: ListOrdersResult = { status: 'session_expired' };
    const { storage } = harness({
      session: SIGNED_IN,
      stored: SNAPSHOT,
      extra: { ordersApi: { ...emptyOrdersApi, listOrders: async () => list } },
    });

    await screen.findByText('Bitte neu anmelden.');

    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('eine 401 der Sitzungsprüfung löscht ihn', async () => {
    const h = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(h.storage);
    h.auth.session = null;

    await h.tickSession();

    await screen.findByText('Bitte neu anmelden.');
    await waitFor(() => expect(h.storage.value).toBeUndefined());
  });

  it('eine 401 des Stands selbst löscht ihn und führt zur Anmeldung', async () => {
    const { storage, outage } = harness({ session: SIGNED_IN, stored: SNAPSHOT });
    outage.reply = { status: 'session_expired' };

    await screen.findByText('Bitte neu anmelden.');

    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('ein Start ohne Sitzung löscht ihn', async () => {
    const { storage } = harness({ session: null, stored: SNAPSHOT });

    await findChoice();

    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('Neu-Einrichten löscht ihn: Gerät ohne Code', async () => {
    localStorage.clear();
    const { storage } = harness({ session: null, stored: SNAPSHOT });

    await screen.findByRole('heading', { name: 'Tablet einrichten' });

    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('Neu-Einrichten löscht ihn: Gerät nicht mehr bekannt', async () => {
    const auth = fakeAuth(null);
    const storage = fakeStorage(SNAPSHOT);
    render(
      <App
        api={{ ...auth.api, listPeople: async () => ({ status: 'device_unknown' }) }}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        healthApi={fakeHealth().api}
        transport={createTransportSignal()}
        snapshotStorage={storage}
        snapshotBinding={async () => BINDING}
        snapshotClock={() => NOW}
      />,
    );
    await findChoice();
    fireEvent.click(screen.getByRole('button', { name: /^Annahme/ }));

    await screen.findByText(/nicht als Annahme-Gerät eingerichtet/);

    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('Neu-Einrichten löscht ihn: Einrichtungslink mit anderem Code', async () => {
    window.history.replaceState(null, '', '/#token=anderer-code-erfunden');
    const { storage } = harness({ session: null, stored: SNAPSHOT });

    await screen.findByRole('heading', { name: 'Neuen Geräte-Code übernehmen?' });

    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('ein neuer Geschäftstag löscht ihn, schon beim Start', async () => {
    const { storage, outage } = harness({
      session: { ...SIGNED_IN, business_day: '2026-10-07' },
      stored: SNAPSHOT,
    });
    outage.reply = { status: 'network' };
    await findOverview();

    await waitFor(() => expect(storage.value).toBeUndefined());
  });

  it('ein neuer Geschäftstag löscht ihn, auch wenn die Sitzungsprüfung ihn meldet', async () => {
    const h = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(h.storage);
    h.outage.reply = { status: 'network' };
    h.auth.session = { ...SIGNED_IN, business_day: '2026-10-07' };

    await h.tickSession();

    await waitFor(() => expect(h.storage.value).toBeUndefined());
  });
});

describe('Start ohne Netz', () => {
  it('zeigt die laufenden Bestellungen mit Gerichten, Stand und Papier-Hinweis', async () => {
    coldStart(SNAPSHOT);

    const heading = await findReadOnly();
    await waitFor(() => expect(document.activeElement).toBe(heading));

    const main = within(screen.getByRole('main'));
    expect(main.getByText('0419')).toBeTruthy();
    expect(
      main.getByText(/Musterstraße \(erfunden\) 12, Testviertel-Nord \(erfunden\)/),
    ).toBeTruthy();
    // Die Pflicht-Auswahl nur mit ihrem Namen hinter Gericht und Größe (ADR 0055).
    expect(
      main.getByText(/23 Pizza Funghi \(erfunden\), groß, Dünner Teig \(erfunden\)/),
    ).toBeTruthy();
    expect(main.getByText('2×')).toBeTruthy();
    expect(main.getByText(/Extra Käse \(erfunden\)/)).toBeTruthy();
    expect(main.getByText(/− Zwiebeln \(erfunden\)/)).toBeTruthy();
    expect(main.getByText('Notiz: gut durchgebacken (erfunden)')).toBeTruthy();
    expect(main.getByText('Notiz: Hinterhaus, bitte klingeln (erfunden)')).toBeTruthy();
    expect(main.getByText(/23,40\s€/)).toBeTruthy();
    expect(main.getAllByText(/Stand von 18:00/).length).toBeGreaterThan(0);
    expect(main.getByText(/Neue Bestellungen auf Papier aufnehmen/)).toBeTruthy();
    expect(main.getByText('Keine Verbindung.')).toBeTruthy();
  });

  it('nennt das eingefrorene Angebot unter dem Gericht, nur mit Namen', async () => {
    const offered = DELIVERY.positions.map((position) => ({
      ...position,
      offer_name: 'Pizzatag (erfunden)',
    }));
    coldStart({ ...SNAPSHOT, orders: [{ ...DELIVERY, positions: offered }, PICKUP] });
    await findReadOnly();

    const main = within(screen.getByRole('main'));
    expect(main.getByText('Angebot Pizzatag (erfunden)')).toBeTruthy();
    // Nur an der Position mit Angebot; die Limonade hat keins.
    expect(main.getAllByText(/^Angebot /)).toHaveLength(1);
  });

  it('nennt ohne Angebot nichts davon', async () => {
    coldStart(SNAPSHOT);
    await findReadOnly();

    expect(within(screen.getByRole('main')).queryByText(/^Angebot /)).toBeNull();
  });

  it('nennt das Merkmal des Gesamtpreises, den Vortag und die fehlende Adresse', async () => {
    const pendingAddress = {
      ...DELIVERY,
      delivery_address: {
        street: null,
        house_number: null,
        city_district: 'Testviertel (erfunden)',
      },
      delivery_address_pending: true,
    };
    coldStart({ ...SNAPSHOT, orders: [PICKUP, pendingAddress] });
    await findReadOnly();

    expect(screen.getByText('Preis von Hand')).toBeTruthy();
    expect(screen.getByText(/Vortag/)).toBeTruthy();
    expect(screen.getByText('Adresse nachtragen')).toBeTruthy();
  });

  it('ordnet wie die Übersicht: erst Quittieren, dann nach Bestellart', async () => {
    coldStart({ ...SNAPSHOT, orders: [DELIVERY, PICKUP, UNACKNOWLEDGED] });
    await findReadOnly();

    const ack = screen.getByRole('region', { name: /^Quittieren/ });
    const counter = screen.getByRole('region', { name: /^Abholung und Mitnehmen/ });
    const deliveries = screen.getByRole('region', { name: /^Lieferungen/ });
    expect(within(ack).getByText('0421')).toBeTruthy();
    expect(within(counter).getByText('0420')).toBeTruthy();
    expect(within(deliveries).getByText('0419')).toBeTruthy();
  });

  it('Aktionen sind gesperrt, nennen den Grund und tun nichts', async () => {
    const list = vi.fn(emptyOrdersApi.listOrders);
    const advanceOrder = vi.fn(emptyOrdersApi.advanceOrder);
    harness({
      sessionReply: NETWORK,
      deviceOffline: true,
      stored: { ...SNAPSHOT, orders: [DELIVERY, PICKUP, UNACKNOWLEDGED] },
      extra: { ordersApi: { ...emptyOrdersApi, listOrders: list, advanceOrder } },
    });
    await findReadOnly();

    const delivered = screen.getByRole('button', { name: /Geliefert, Bestellung 0419/ });
    const ack = screen.getByRole('button', { name: /Quittieren, Bestellung 0421/ });
    for (const button of [delivered, ack]) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('disabled')).toBe(false);
      const reason = button.getAttribute('aria-describedby');
      expect(document.getElementById(reason ?? '')?.textContent).toMatch(/gehen gerade nicht/);
    }

    fireEvent.click(delivered);

    expect(await screen.findByRole('status', { name: 'Grund' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Grund' }).textContent).toMatch(/gehen gerade nicht/);
    expect(advanceOrder).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it('behauptet nicht, jemand sei angemeldet, und zeigt keinen Weg in eine Sitzung', async () => {
    coldStart(SNAPSHOT);
    await findReadOnly();

    expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull();
    expect(screen.queryByText(/angemeldet seit/)).toBeNull();
    expect(screen.queryByText(ALEX.display_name)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Neue Bestellung' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Zur Bereichswahl/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Neu laden' })).toBeNull();
  });

  it('nennt nie einen Namen, auch wenn einer im Speicher stünde: der Satz wird verworfen', async () => {
    const storage: OutageSnapshot & { readonly contact_name: string } = {
      ...SNAPSHOT,
      contact_name: 'Erika (erfunden)',
    };
    const h = coldStart(storage);

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });

    expect(screen.queryByText(/Erika/)).toBeNull();
    expect(h.storage.value).toBeUndefined();
  });

  it('sagt es, wenn beim letzten Stand nichts offen war', async () => {
    coldStart({ ...SNAPSHOT, orders: [] });
    await findReadOnly();

    expect(screen.getByText('Beim letzten Stand war keine Bestellung offen.')).toBeTruthy();
    expect(screen.getAllByText(/Stand von 18:00/).length).toBeGreaterThan(0);
  });

  it('nennt gekürzte Listen und unvollständige Belege, diese ohne Nummer', async () => {
    coldStart({
      ...SNAPSHOT,
      truncated: true,
      incomplete: [
        {
          id: '77777777-7777-4777-8777-777777777777',
          order_number: '0422',
          business_date: '2026-10-06',
          problem: 'invalid_list_row',
        },
      ],
    });
    await findReadOnly();

    expect(screen.getByText('Liste gekürzt.')).toBeTruthy();
    expect(
      screen.getByText('Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'),
    ).toBeTruthy();
    expect(document.body.textContent ?? '').not.toContain('0422');
  });

  it('zeigt ohne Stand die Meldung vor der Anmeldung', async () => {
    coldStart(undefined);

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });

    expect(screen.queryByRole('heading', { name: /nur zum Lesen/ })).toBeNull();
  });

  it('zeigt ohne lesbaren Speicher die Meldung vor der Anmeldung, ohne abzustürzen', async () => {
    const auth = fakeAuth(null);
    const storage = fakeStorage(SNAPSHOT);
    storage.failNext.read = true;
    render(
      <App
        api={{ ...auth.api, getSession: async () => NETWORK }}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        healthApi={fakeHealth().api}
        transport={createTransportSignal()}
        snapshotStorage={storage}
        snapshotBinding={async () => BINDING}
        snapshotClock={() => NOW}
      />,
    );

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });
  });

  it('verwirft einen überalterten Stand und zeigt die Meldung vor der Anmeldung', async () => {
    const old = new Date(Date.parse(CAPTURED_AT) - 16 * 60 * 60 * 1000).toISOString();
    const h = coldStart({ ...SNAPSHOT, capturedAt: old });

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });

    expect(h.storage.value).toBeUndefined();
  });

  it('zeigt den Stand im Inhaberbereich nicht', async () => {
    window.history.replaceState(ownerAreaEntry(sessionOf(OWNER).signed_in_at), '', OWNER_PATH);
    const h = coldStart(SNAPSHOT);

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });

    expect(screen.queryByText('0419')).toBeNull();
    expect(h.storage.value).toEqual(SNAPSHOT);
  });

  it('zeigt den Stand auch bei gestörtem Server, mit dessen Titel', async () => {
    const h = harness({
      sessionReply: { status: 'error' },
      stored: SNAPSHOT,
      health: 'server_error',
    });
    await findReadOnly();

    await act(async () => h.transport.report('server_error'));

    await screen.findByText('Server gestört.');
    expect(screen.getByText('0419')).toBeTruthy();
  });
});

describe('Notizen', () => {
  it('stehen nie in der Konsole, auch wenn Schreiben, Lesen und Löschen scheitern', async () => {
    const consoleCalls = vi.mocked(console.error);
    const h = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(h.storage);
    h.storage.failNext.write = true;
    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    await screen.findByRole('group', { name: NOT_SAVED });
    h.storage.failNext.remove = true;
    fireEvent.click(screen.getByRole('button', { name: /Person wechseln|Aushilfe Alex/ }));
    fireEvent.click(await screen.findByRole('button', { name: `${ALEX.display_name} abmelden` }));
    await screen.findByRole('group', { name: NOT_DELETED });

    const logged = JSON.stringify(consoleCalls.mock.calls);
    expect(consoleCalls).toHaveBeenCalled();
    for (const free of [DELIVERY.note ?? '', DELIVERY.positions[0]?.note ?? '']) {
      expect(free).not.toBe('');
      expect(logged).not.toContain(free);
    }
  });
});

describe('Gescheitertes Löschen', () => {
  it('Abmelden, Löschen scheitert: sichtbar gesagt, und ein Neustart ohne Netz zeigt nichts', async () => {
    const storage = fakeStorage();
    const auth = fakeAuth(SIGNED_IN);
    const first = render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        healthApi={fakeHealth().api}
        transport={createTransportSignal()}
        outageOrdersApi={{ getOutageOrders: async () => ({ status: 'ok', outage: RESPONSE }) }}
        snapshotStorage={storage}
        snapshotBinding={async () => BINDING}
        snapshotClock={() => NOW}
      />,
    );
    await findOverview();
    await snapshotWritten(storage);
    storage.failNext.remove = true;
    fireEvent.click(screen.getByRole('button', { name: /Person wechseln|Aushilfe Alex/ }));
    fireEvent.click(await screen.findByRole('button', { name: `${ALEX.display_name} abmelden` }));

    expect(await screen.findByRole('group', { name: NOT_DELETED })).toBeTruthy();
    expect(storage.value).toBeDefined();
    first.unmount();

    // Neustart ohne Netz: dieselbe Ablage, derselbe Merker im Speicher des Browsers.
    harness({ sessionReply: NETWORK, stored: storage.value, deviceOffline: true });

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });
    expect(screen.queryByText('0419')).toBeNull();
  });

  it('der Merker liegt im Speicher des Browsers, nicht im Arbeitsspeicher', async () => {
    const h = harness({ session: SIGNED_IN });
    await findOverview();
    await snapshotWritten(h.storage);
    h.storage.failNext.remove = true;
    fireEvent.click(screen.getByRole('button', { name: /Person wechseln|Aushilfe Alex/ }));
    fireEvent.click(await screen.findByRole('button', { name: `${ALEX.display_name} abmelden` }));
    await screen.findByRole('group', { name: NOT_DELETED });

    expect(localStorage.length).toBeGreaterThan(1);
  });
});

describe('Gescheitertes Löschen beim Start', () => {
  it('zeigt den Hinweis auch auf der Meldung ohne Verbindung', async () => {
    localStorage.setItem('fluvo.outage-snapshot.removal-owed', '1');
    const storage = fakeStorage(SNAPSHOT);
    storage.failNext.remove = true;
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const auth = fakeAuth(null);
    render(
      <App
        api={{ ...auth.api, getSession: async () => NETWORK }}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi}
        healthApi={fakeHealth().api}
        transport={createTransportSignal()}
        snapshotStorage={storage}
        snapshotBinding={async () => BINDING}
        snapshotClock={() => NOW}
      />,
    );

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });

    expect(await screen.findByRole('group', { name: NOT_DELETED })).toBeTruthy();
    expect(screen.queryByText('0419')).toBeNull();
  });
});

describe('Unerwartete Fehler der Ablage', () => {
  it('ein Wurf beim Auffrischen wird mit dem Fehlernamen gemeldet, die Übersicht bleibt', async () => {
    const consoleCalls = vi.mocked(console.error);
    harness({
      session: SIGNED_IN,
      extra: {
        snapshotClock: () => {
          throw new RangeError('Uhr kaputt');
        },
      },
    });
    await findOverview();

    await waitFor(() =>
      expect(consoleCalls).toHaveBeenCalledWith('outage-snapshot-error', 'RangeError'),
    );
    expect(screen.getByRole('heading', { name: 'Offene Bestellungen' })).toBeTruthy();
    expect(JSON.stringify(consoleCalls.mock.calls)).not.toContain('Uhr kaputt');
  });

  it('ein Wurf bei der Prüfung des gezeigten Stands wird gemeldet, nichts hängt', async () => {
    const consoleCalls = vi.mocked(console.error);
    let broken = false;
    const h = harness({
      sessionReply: NETWORK,
      deviceOffline: true,
      stored: SNAPSHOT,
      extra: {
        snapshotClock: () => {
          if (broken) throw new RangeError('Uhr kaputt');
          return NOW;
        },
      },
    });
    await findReadOnly();
    broken = true;

    await h.tickSession();

    await waitFor(() =>
      expect(consoleCalls).toHaveBeenCalledWith('outage-snapshot-error', 'RangeError'),
    );
  });
});

describe('Tenant der Sitzung', () => {
  it('ein Stand eines anderen Tenants wird gelöscht, sobald die Sitzung bekannt ist', async () => {
    const { storage, outage } = harness({
      session: { ...SIGNED_IN, tenant_id: '0d0d0d0d-0000-4000-8000-0000000000b2' },
      stored: SNAPSHOT,
    });
    outage.reply = { status: 'network' };
    await findOverview();

    await waitFor(() => expect(storage.value).toBeUndefined());
  });
});

describe('Lange Ausfälle', () => {
  it('läuft der Stand ab, während das Netz da ist, entscheidet die Sitzungsprüfung', async () => {
    let now = NOW;
    const h = harness({
      session: SIGNED_IN,
      sessionReply: NETWORK,
      stored: SNAPSHOT,
      health: 'reachable',
      extra: { snapshotClock: () => now },
    });
    await findReadOnly();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    h.sessionReply = null;

    now = new Date(Date.parse(SNAPSHOT.business_day_ends_at));
    await h.tickSession();

    await findOverview();
    expect(screen.queryByRole('heading', { name: 'Keine Verbindung.' })).toBeNull();
  });

  it('nimmt den Stand vom Bildschirm und löscht ihn, wenn er während des Lesens abläuft', async () => {
    let now = NOW;
    const h = harness({
      sessionReply: NETWORK,
      deviceOffline: true,
      stored: SNAPSHOT,
      extra: { snapshotClock: () => now },
    });
    await findReadOnly();

    now = new Date(Date.parse(SNAPSHOT.business_day_ends_at));
    await h.tickSession();

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });
    expect(screen.queryByText('0419')).toBeNull();
    expect(h.storage.value).toBeUndefined();
  });

  it('der Stand bleibt zum Lesen stehen, solange er gilt', async () => {
    const h = coldStart(SNAPSHOT);
    await findReadOnly();

    await h.tickSession();

    expect(screen.getByText('0419')).toBeTruthy();
    expect(h.storage.value).toEqual(SNAPSHOT);
  });

  it('löscht ihn auch bei offener Hülle ohne Netz, wenn er abläuft', async () => {
    let now = NOW;
    const h = harness({ session: SIGNED_IN, extra: { snapshotClock: () => now } });
    await findOverview();
    await snapshotWritten(h.storage);
    h.sessionReply = NETWORK;

    now = new Date(Date.parse(SNAPSHOT.business_day_ends_at));
    await h.tickSession();

    await waitFor(() => expect(h.storage.value).toBeUndefined());
  });
});

describe('Rückkehr des Netzes aus dem Stand', () => {
  it('Sitzung gültig: stiller Wechsel in die normale Ansicht', async () => {
    const h = coldStart(SNAPSHOT, SIGNED_IN);
    await findReadOnly();
    h.sessionReply = null;
    h.health.set('reachable');

    await act(async () => window.dispatchEvent(new Event('online')));

    await findOverview();
    expect(screen.queryByRole('heading', { name: /nur zum Lesen/ })).toBeNull();
    expect(h.auth.calls.login).toEqual([]);
  });

  it('keine Sitzung mehr: Stand löschen und zur Wahl', async () => {
    const h = coldStart(SNAPSHOT);
    await findReadOnly();
    h.sessionReply = null;
    h.health.set('reachable');

    await act(async () => window.dispatchEvent(new Event('online')));

    await findChoice();
    await waitFor(() => expect(h.storage.value).toBeUndefined());
  });

  it('Prüfung gelang, aber die Sitzungsprüfung nicht: der Stand bleibt, mit Knopf für den neuen Versuch', async () => {
    const h = harness({
      session: SIGNED_IN,
      sessionReply: NETWORK,
      stored: SNAPSHOT,
      health: 'reachable',
    });
    await findReadOnly();

    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    expect(screen.getByText('0419')).toBeTruthy();
    const calls = h.auth.calls.getSession;
    h.sessionReply = null;

    fireEvent.click(retry);

    await findOverview();
    expect(h.auth.calls.getSession).toBe(calls + 1);
  });

  it('„Erneut versuchen“ lässt den Fokus nicht ins Leere fallen', async () => {
    harness({ sessionReply: NETWORK, stored: SNAPSHOT, health: 'reachable' });
    const heading = await findReadOnly();
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    retry.focus();

    fireEvent.click(retry);

    expect(document.activeElement).toBe(heading);
    await screen.findByRole('button', { name: 'Erneut versuchen' });
  });

  it('die Sitzungsprüfung läuft bei gesundem Netz je Anlass einmal, nicht in einer Schleife', async () => {
    let checks = 0;
    const h = harness({
      sessionReply: NETWORK,
      stored: SNAPSHOT,
      health: 'reachable',
      extra: {
        api: {
          ...fakeAuth(null).api,
          getSession: async () => {
            checks += 1;
            return NETWORK;
          },
        },
      },
    });
    await findReadOnly();
    await screen.findByRole('button', { name: 'Erneut versuchen' });

    await h.tickConnectivity();
    await h.tickSession();

    // Der Start und genau eine Prüfung danach.
    expect(checks).toBe(2);
  });
});
