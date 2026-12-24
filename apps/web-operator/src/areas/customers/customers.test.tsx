import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveRegions, useAnnouncer } from '../../announcer';
import { Shell } from '../../Shell';
import {
  deferred,
  rawReply,
  stubOperatorServer,
  type OperatorServerDouble,
  type Reply,
} from '../../../test/operator-server-double';
import { recordLiveEntries } from '../../../test/operator-screens';
import type { AppArea } from '../types';
import { customersArea } from './area';
import type { CustomerBlock } from './blocks';
import { CustomerPage } from './CustomerPage';

// Kundenliste und Kundenseite der Betreiber-App: Die Liste zeigt alle Restaurants aus dem Verzeichnis, eine Zeile
// öffnet die Seite des Kunden unter seiner Kennung. Der Name eines Restaurants gilt als Personendatum und steht nur
// auf der Seite selbst: nie in der Adresse, im Titel des Fensters, in einer Ansage oder einer Fehlermeldung. Namen und
// Kennungen sind erfunden.

const LIST_PATH = '/api/operator/customers';
const ALPHA = '7e57e57e-0000-4000-8000-0000000000a1';
const BETA = '7e57e57e-0000-4000-8000-0000000000b2';
const CLEARED = '7e57e57e-0000-4000-8000-0000000000c3';
const BROKEN = '0bad0bad-0000-4000-8000-0000000000d4';
const NAME_ALPHA = 'Testrestaurant Alpha (erfunden)';
const NAME_BETA = 'Testrestaurant Beta (erfunden)';

const CUSTOMER_ALPHA = {
  entry: 'complete',
  tenant_id: ALPHA,
  name: NAME_ALPHA,
  created_at: '2026-11-03T09:00:00.000Z',
};
// Kurz vor Mitternacht in UTC ist in Deutschland schon der nächste Tag.
const CUSTOMER_BETA = {
  entry: 'complete',
  tenant_id: BETA,
  name: NAME_BETA,
  created_at: '2026-11-23T23:30:00.000Z',
};
const CUSTOMER_CLEARED = {
  entry: 'complete',
  tenant_id: CLEARED,
  name: null,
  created_at: '2026-10-12T09:00:00.000Z',
};
const CUSTOMER_BROKEN = { entry: 'incomplete', tenant_id: BROKEN };
const ALL = [CUSTOMER_ALPHA, CUSTOMER_BETA, CUSTOMER_CLEARED, CUSTOMER_BROKEN];

const list = (customers: readonly unknown[]): Reply => rawReply(200, JSON.stringify({ customers }));
const single = (customer: unknown): Reply => rawReply(200, JSON.stringify({ customer }));
const detailPath = (id: string): string => `${LIST_PATH}/${id}`;

const VISIBLE: AppArea = { ...customersArea, visible: true };

function App({
  area = VISIBLE,
  onSessionLost = () => undefined,
}: {
  readonly area?: AppArea;
  readonly onSessionLost?: () => void;
}) {
  const announcer = useAnnouncer();
  return (
    <>
      <Shell
        focusHeading={false}
        onSignedOut={() => undefined}
        onSessionLost={onSessionLost}
        shout={announcer.shout}
        areas={[area]}
      />
      <LiveRegions announcer={announcer} />
    </>
  );
}

function startAt(path: string): void {
  window.history.replaceState(null, '', path);
}

function serverWith(gets: Record<string, Reply>): OperatorServerDouble {
  const server = stubOperatorServer({ session: 200 });
  for (const [path, reply] of Object.entries(gets)) server.gets.set(path, reply);
  return server;
}

async function findTable(): Promise<HTMLElement> {
  return screen.findByRole('table', { name: 'Alle Restaurants' });
}

function rowTexts(table: HTMLElement): string[][] {
  const [, ...rows] = within(table).getAllByRole('row');
  return rows.map((row) =>
    [...within(row).getAllByRole('rowheader'), ...within(row).getAllByRole('cell')].map(
      (cell) => cell.textContent?.trim() ?? '',
    ),
  );
}

beforeEach(() => {
  startAt('/kunden');
  document.title = '';
});

describe('customer list', () => {
  it('says that it is loading while the answer is open', async () => {
    const open = deferred();
    serverWith({ [LIST_PATH]: open });
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Kunden' })).toBeTruthy();
    expect(screen.getByText('Kunden werden geladen …')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();

    await act(async () => open.resolve(rawReply(200, JSON.stringify({ customers: [] }))));
    await waitFor(() => expect(screen.queryByText('Kunden werden geladen …')).toBeNull());
  });

  it('asks the server once, with the session cookie of its own origin', async () => {
    const server = serverWith({ [LIST_PATH]: list(ALL) });
    render(<App />);
    await findTable();

    const requests = server.to('GET', LIST_PATH);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.credentials).toBe('same-origin');
  });

  it('shows every restaurant with name and the day it became a customer, in the order of the server', async () => {
    serverWith({ [LIST_PATH]: list(ALL) });
    render(<App />);
    const table = await findTable();

    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Name', 'Kunde seit']);
    expect(rowTexts(table)).toEqual([
      [NAME_ALPHA, '03.11.2026'],
      [NAME_BETA, '24.11.2026'],
      ['Name geleert, Kennung 7e57e57e', '12.10.2026'],
      ['Eintrag unvollständig · Kennung 0bad0bad…', 'unbekannt'],
    ]);
  });

  it('keeps the table a table on narrow screens: every part carries its role', async () => {
    serverWith({ [LIST_PATH]: list(ALL) });
    render(<App />);
    const table = await findTable();

    expect(table.getAttribute('role')).toBe('table');
    for (const group of table.querySelectorAll('thead, tbody')) {
      expect(group.getAttribute('role')).toBe('rowgroup');
    }
    for (const row of table.querySelectorAll('tr')) expect(row.getAttribute('role')).toBe('row');
    for (const cell of table.querySelectorAll('thead th')) {
      expect(cell.getAttribute('role')).toBe('columnheader');
      expect(cell.getAttribute('scope')).toBe('col');
    }
    for (const cell of table.querySelectorAll('tbody th')) {
      expect(cell.getAttribute('role')).toBe('rowheader');
      expect(cell.getAttribute('scope')).toBe('row');
    }
    for (const cell of table.querySelectorAll('tbody td')) {
      expect(cell.getAttribute('role')).toBe('cell');
      expect(cell.getAttribute('data-label')).toBe('Kunde seit');
    }
  });

  it('links every row to the page of the customer by its id, never by its name', async () => {
    serverWith({ [LIST_PATH]: list(ALL) });
    render(<App />);
    const table = await findTable();

    const links = within(table).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      `/kunden/${ALPHA}`,
      `/kunden/${BETA}`,
      `/kunden/${CLEARED}`,
      `/kunden/${BROKEN}`,
    ]);
  });

  it('says in words that there is no customer yet', async () => {
    serverWith({ [LIST_PATH]: list([]) });
    render(<App />);

    expect(await screen.findByText('Noch keine Kunden.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  // Ein neuerer Server darf Felder schicken, die diese Fassung nicht kennt (ADR 0025, Nachtrag).
  it('shows the list of a server that sends a field too many, and never the field', async () => {
    serverWith({ [LIST_PATH]: list([{ ...CUSTOMER_ALPHA, street: 'Erfundene Straße 1' }]) });
    render(<App />);

    expect(await screen.findByRole('table')).toBeTruthy();
    expect(screen.queryByText('Die Kundenliste ist gerade nicht verfügbar.')).toBeNull();
    expect(document.body.textContent).not.toContain('Erfundene Straße');
  });

  it.each<[string, Reply]>([
    ['a server error', 500],
    ['a server that does not know the list', 404],
    ['no network', 'network-error'],
    ['an answer that is no JSON', rawReply(200, '<html>')],
    ['an answer in another shape', rawReply(200, JSON.stringify({ customers: [{ name: 'x' }] }))],
  ])('shows and announces a failure for %s, and loads again on request', async (_label, reply) => {
    const server = serverWith({ [LIST_PATH]: reply });
    const live = recordLiveEntries();
    render(<App />);

    expect(await screen.findByText('Die Kundenliste ist gerade nicht verfügbar.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    await waitFor(() =>
      expect(
        live()
          .filter((entry) => entry.alert)
          .map((entry) => entry.text),
      ).toEqual(['Die Kundenliste ist gerade nicht verfügbar. Bitte erneut versuchen.']),
    );
    expect(document.body.textContent).not.toContain('Erfundene Straße');
    // Hülle und Seitenleiste bleiben stehen.
    expect(screen.getByRole('heading', { level: 1, name: 'Kunden' })).toBeTruthy();
    expect(
      within(screen.getByRole('navigation', { name: 'Bereiche' })).getByRole('link', {
        name: 'Kunden',
      }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Abmelden' }),
    ).toBeTruthy();

    server.gets.set(LIST_PATH, list([CUSTOMER_ALPHA]));
    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    retry.focus();
    fireEvent.click(retry);

    // Der Knopf verschwindet; der Fokus liegt danach auf der Überschrift und nicht im Leeren.
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Kunden' }));
    expect(rowTexts(await findTable())).toEqual([[NAME_ALPHA, '03.11.2026']]);
    expect(screen.queryByText('Die Kundenliste ist gerade nicht verfügbar.')).toBeNull();
    expect(server.to('GET', LIST_PATH)).toHaveLength(2);
  });

  it('hands an expired session to the app instead of showing a failure', async () => {
    serverWith({ [LIST_PATH]: 401 });
    const onSessionLost = vi.fn();
    render(<App onSessionLost={onSessionLost} />);

    await waitFor(() => expect(onSessionLost).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Die Kundenliste ist gerade nicht verfügbar.')).toBeNull();
  });

  it('keeps the name out of the window title and announces nothing after loading', async () => {
    serverWith({ [LIST_PATH]: list(ALL) });
    const live = recordLiveEntries();
    render(<App />);
    await findTable();

    expect(document.title).toBe('flovu · Betreiber · Kunden');
    expect(live()).toEqual([]);
  });
});

describe('opening a customer from the list', () => {
  it('changes to the page of the customer without reloading and moves the focus to its heading', async () => {
    const server = serverWith({
      [LIST_PATH]: list(ALL),
      [detailPath(ALPHA)]: single(CUSTOMER_ALPHA),
    });
    render(<App />);
    const table = await findTable();

    const notPrevented = fireEvent.click(within(table).getByRole('link', { name: NAME_ALPHA }));

    expect(notPrevented).toBe(false);
    expect(window.location.pathname).toBe(`/kunden/${ALPHA}`);
    const heading = screen.getByRole('heading', { level: 1, name: 'Kunde' });
    expect(document.activeElement).toBe(heading);
    expect(await screen.findByText(NAME_ALPHA)).toBeTruthy();
    expect(server.to('GET', detailPath(ALPHA))).toHaveLength(1);
  });

  it('returns to the list when the browser goes back', async () => {
    serverWith({ [LIST_PATH]: list(ALL), [detailPath(ALPHA)]: single(CUSTOMER_ALPHA) });
    render(<App />);
    fireEvent.click(within(await findTable()).getByRole('link', { name: NAME_ALPHA }));
    await screen.findByRole('heading', { level: 1, name: 'Kunde' });

    act(() => window.history.back());

    await findTable();
    expect(window.location.pathname).toBe('/kunden');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Kunden' }));
  });
});

describe('customer page', () => {
  it('shows the head of the customer right away on its own address, as after a reload', async () => {
    const server = serverWith({ [detailPath(BETA)]: single(CUSTOMER_BETA) });
    startAt(`/kunden/${BETA}`);
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Kunde' })).toBeTruthy();
    expect(screen.getByText('Kunde wird geladen …')).toBeTruthy();
    const head = await screen.findByRole('group', { name: 'Stammdaten' });
    expect(within(head).getByText('Name').nextElementSibling?.textContent).toBe(NAME_BETA);
    expect(within(head).getByText('Kunde seit').nextElementSibling?.textContent).toBe('24.11.2026');
    expect(within(head).getByText('Kennung').nextElementSibling?.textContent).toBe(BETA);
    expect(server.to('GET', detailPath(BETA))).toHaveLength(1);
    expect(server.to('GET', LIST_PATH)).toHaveLength(0);
    // Nach dem Laden einer Adresse nimmt die Seite den Fokus nicht.
    expect(document.activeElement).toBe(document.body);
  });

  it('keeps the customers area marked in the side navigation and offers the way back to the list', async () => {
    serverWith({ [detailPath(ALPHA)]: single(CUSTOMER_ALPHA), [LIST_PATH]: list(ALL) });
    startAt(`/kunden/${ALPHA}`);
    render(<App />);
    await screen.findByText(NAME_ALPHA);

    const nav = screen.getByRole('navigation', { name: 'Bereiche' });
    expect(within(nav).getByRole('link', { name: 'Kunden' }).getAttribute('aria-current')).toBe(
      'page',
    );
    const back = within(screen.getByRole('main')).getByRole('link', { name: 'Alle Kunden' });
    expect(back.getAttribute('href')).toBe('/kunden');

    fireEvent.click(back);

    await findTable();
    expect(window.location.pathname).toBe('/kunden');
  });

  it('says in words that the name was cleared', async () => {
    serverWith({ [detailPath(CLEARED)]: single(CUSTOMER_CLEARED) });
    startAt(`/kunden/${CLEARED}`);
    render(<App />);

    const head = await screen.findByRole('group', { name: 'Stammdaten' });
    expect(within(head).getByText('Name').nextElementSibling?.textContent).toBe('Name geleert');
    expect(within(head).getByText('Kunde seit').nextElementSibling?.textContent).toBe('12.10.2026');
  });

  it('says in words that an entry is incomplete and still shows its id', async () => {
    serverWith({ [detailPath(BROKEN)]: single(CUSTOMER_BROKEN) });
    startAt(`/kunden/${BROKEN}`);
    render(<App />);

    const head = await screen.findByRole('group', { name: 'Stammdaten' });
    expect(within(head).getByText('Name').nextElementSibling?.textContent).toBe(
      'Eintrag unvollständig',
    );
    expect(within(head).getByText('Kunde seit').nextElementSibling?.textContent).toBe('unbekannt');
    expect(within(head).getByText('Kennung').nextElementSibling?.textContent).toBe(BROKEN);
  });

  it('never names the customer in the window title, an announcement or the address', async () => {
    serverWith({ [detailPath(ALPHA)]: single(CUSTOMER_ALPHA) });
    const live = recordLiveEntries();
    startAt(`/kunden/${ALPHA}`);
    render(<App />);
    await screen.findByText(NAME_ALPHA);

    expect(document.title).toBe('flovu · Betreiber · Kunde');
    expect(live()).toEqual([]);
    expect(decodeURIComponent(window.location.href)).not.toContain('Testrestaurant');
  });

  it('says that an unknown customer was not found, without repeating the id', async () => {
    const unknown = '7e57e57e-0000-4000-8000-00000000ffff';
    const server = serverWith({});
    startAt(`/kunden/${unknown}`);
    render(<App />);

    expect(await screen.findByText('Diesen Kunden gibt es nicht.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Kunde' })).toBeTruthy();
    expect(screen.getByRole('main').textContent).not.toContain(unknown);
    expect(screen.queryByRole('group', { name: 'Stammdaten' })).toBeNull();
    expect(server.to('GET', detailPath(unknown))).toHaveLength(1);
    expect(
      within(screen.getByRole('main'))
        .getByRole('link', { name: 'Alle Kunden' })
        .getAttribute('href'),
    ).toBe('/kunden');
  });

  it.each([
    ['a word instead of an id', '/kunden/pizzeria-erfunden', 'pizzeria-erfunden'],
    ['a name instead of an id', `/kunden/${encodeURIComponent(NAME_ALPHA)}`, 'Testrestaurant'],
    ['an id with something appended', `/kunden/${ALPHA}/erfunden`, 'erfunden'],
    ['an id in upper case', `/kunden/${ALPHA.toUpperCase()}`, ALPHA.toUpperCase()],
  ])(
    'shows the same for %s, without asking the server and without repeating the input',
    async (_label, path, input) => {
      const server = serverWith({ [detailPath(ALPHA)]: single(CUSTOMER_ALPHA) });
      startAt(path);
      render(<App />);

      expect(await screen.findByText('Diesen Kunden gibt es nicht.')).toBeTruthy();
      expect(screen.getByRole('main').textContent).not.toContain(input);
      expect(document.title).toBe('flovu · Betreiber · Kunde');
      expect(server.requests).toHaveLength(0);
    },
  );

  it('does not trust an answer about another customer', async () => {
    serverWith({ [detailPath(ALPHA)]: single(CUSTOMER_BETA) });
    startAt(`/kunden/${ALPHA}`);
    render(<App />);

    expect(await screen.findByText('Der Kunde ist gerade nicht verfügbar.')).toBeTruthy();
    expect(screen.queryByText(NAME_BETA)).toBeNull();
  });

  it.each<[string, Reply]>([
    ['a server error', 500],
    ['no network', 'network-error'],
    ['an answer in another shape', rawReply(200, JSON.stringify({ customers: [] }))],
  ])('shows and announces a failure for %s, and loads again on request', async (_label, reply) => {
    const server = serverWith({ [detailPath(ALPHA)]: reply });
    const live = recordLiveEntries();
    startAt(`/kunden/${ALPHA}`);
    render(<App />);

    expect(await screen.findByText('Der Kunde ist gerade nicht verfügbar.')).toBeTruthy();
    await waitFor(() =>
      expect(
        live()
          .filter((entry) => entry.alert)
          .map((entry) => entry.text),
      ).toEqual(['Der Kunde ist gerade nicht verfügbar. Bitte erneut versuchen.']),
    );

    server.gets.set(detailPath(ALPHA), single(CUSTOMER_ALPHA));
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(await screen.findByText(NAME_ALPHA)).toBeTruthy();
    expect(screen.queryByText('Der Kunde ist gerade nicht verfügbar.')).toBeNull();
  });

  it('hands an expired session to the app', async () => {
    serverWith({ [detailPath(ALPHA)]: 401 });
    const onSessionLost = vi.fn();
    startAt(`/kunden/${ALPHA}`);
    render(<App onSessionLost={onSessionLost} />);

    await waitFor(() => expect(onSessionLost).toHaveBeenCalledTimes(1));
  });

  it('loads the other customer when the address changes to another id', async () => {
    serverWith({
      [detailPath(ALPHA)]: single(CUSTOMER_ALPHA),
      [detailPath(BETA)]: single(CUSTOMER_BETA),
    });
    startAt(`/kunden/${ALPHA}`);
    render(<App />);
    await screen.findByText(NAME_ALPHA);

    act(() => {
      window.history.pushState(null, '', `/kunden/${BETA}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(await screen.findByText(NAME_BETA)).toBeTruthy();
    expect(screen.queryByText(NAME_ALPHA)).toBeNull();
  });

  it('touches no browser storage', async () => {
    const storageCalls = [
      vi.spyOn(Storage.prototype, 'getItem'),
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(Storage.prototype, 'removeItem'),
      vi.spyOn(Storage.prototype, 'clear'),
    ];
    const databases = vi.fn();
    vi.stubGlobal('indexedDB', { open: databases });
    const cacheStorage = { open: vi.fn(), match: vi.fn(), keys: vi.fn(), has: vi.fn() };
    vi.stubGlobal('caches', cacheStorage);
    serverWith({ [LIST_PATH]: list(ALL), [detailPath(ALPHA)]: single(CUSTOMER_ALPHA) });
    render(<App />);
    fireEvent.click(within(await findTable()).getByRole('link', { name: NAME_ALPHA }));
    await screen.findByText(NAME_ALPHA);

    for (const spy of storageCalls) expect(spy).not.toHaveBeenCalled();
    expect(databases).not.toHaveBeenCalled();
    for (const call of Object.values(cacheStorage)) expect(call).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});

// Spätere Teile der Kundenseite (Vertrag, Rechnungsdaten) hängen sich mit je einem Eintrag in die Blockliste ein.
describe('blocks of the customer page', () => {
  function probe(id: string, title: string): CustomerBlock {
    function ProbeBlock({ tenantId }: { readonly tenantId: string }) {
      return (
        <p>
          {title} für {tenantId}
        </p>
      );
    }
    return { id, title, Block: ProbeBlock };
  }
  const BLOCKS = [probe('probe-eins', 'Probe eins'), probe('probe-zwei', 'Probe zwei')];
  function PageWithBlocks({ rest }: { readonly rest: string }) {
    return <CustomerPage rest={rest} blocks={BLOCKS} />;
  }
  const WITH_BLOCKS: AppArea = {
    ...VISIBLE,
    detail: { heading: 'Kunde', Page: PageWithBlocks },
  };

  it('shows every block of the list below the head, in order, each with its own heading', async () => {
    serverWith({ [detailPath(ALPHA)]: single(CUSTOMER_ALPHA) });
    startAt(`/kunden/${ALPHA}`);
    render(<App area={WITH_BLOCKS} />);
    await screen.findByText(NAME_ALPHA);

    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Probe eins',
      'Probe zwei',
    ]);
    const first = screen.getByRole('region', { name: 'Probe eins' });
    expect(within(first).getByText(`Probe eins für ${ALPHA}`)).toBeTruthy();
    const head = screen.getByRole('group', { name: 'Stammdaten' });
    expect(head.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the blocks for an incomplete entry as well, but none for an unknown customer', async () => {
    serverWith({ [detailPath(BROKEN)]: single(CUSTOMER_BROKEN) });
    startAt(`/kunden/${BROKEN}`);
    const view = render(<App area={WITH_BLOCKS} />);
    expect(await screen.findByRole('region', { name: 'Probe eins' })).toBeTruthy();
    view.unmount();

    startAt(`/kunden/${BETA}`);
    render(<App area={WITH_BLOCKS} />);
    await screen.findByText('Diesen Kunden gibt es nicht.');
    expect(screen.queryByRole('region', { name: 'Probe eins' })).toBeNull();
  });

  it('starts with an empty list in the real area', async () => {
    serverWith({ [detailPath(ALPHA)]: single(CUSTOMER_ALPHA) });
    startAt(`/kunden/${ALPHA}`);
    render(<App />);
    await screen.findByText(NAME_ALPHA);

    expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([]);
  });
});
