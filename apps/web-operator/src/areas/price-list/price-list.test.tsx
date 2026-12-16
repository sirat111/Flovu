import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordLiveEntries, type LiveEntry } from '../../../test/operator-screens';
import { deferred, rawReply, type Reply } from '../../../test/operator-server-double';
import {
  ALL,
  CURRENT,
  EFFECTIVE_PATH,
  effectivePath,
  effectiveReply,
  euro,
  LIST_PATH,
  listReply,
  PAST,
  percent,
  REPLACED,
  serverWith,
  showPriceList,
  TODAY,
  UPCOMING,
} from '../../../test/price-list-app';

// Übersicht und einzelne Fassung der Preisliste: Welche Fassung an einem Tag gilt, sagt immer der Server. Beträge
// stehen nur auf der Seite, nie in Adresse, Fenstertitel oder Ansage.

const FAILED = 'Die Preisliste ist gerade nicht verfügbar.';
const DAY_FAILED = 'Die Preise am Stichtag sind gerade nicht verfügbar.';
const NET = 'Alle Beträge netto, ohne Umsatzsteuer.';

const region = (): HTMLElement => screen.getByRole('region', { name: 'Preise am Stichtag' });
const findRegion = (): Promise<HTMLElement> =>
  screen.findByRole('region', { name: 'Preise am Stichtag' });
const prices = (): HTMLElement =>
  within(region()).getByRole('table', { name: 'Preis je Modul und Monat, netto' });
const versions = (): HTMLElement => screen.getByRole('table', { name: 'Alle Fassungen' });

function rowTexts(table: HTMLElement): string[][] {
  const [, ...rows] = within(table).getAllByRole('row');
  return rows.map((row) =>
    [...within(row).getAllByRole('rowheader'), ...within(row).getAllByRole('cell')].map((cell) =>
      (cell.textContent ?? '').trim(),
    ),
  );
}

function factsOf(container: HTMLElement): string[][] {
  return [...container.querySelectorAll('dl > div')].map((pair) => [
    pair.querySelector('dt')?.textContent ?? '',
    pair.querySelector('dd')?.textContent ?? '',
  ]);
}

function askFor(on: string): void {
  fireEvent.change(within(region()).getByLabelText('Stichtag'), { target: { value: on } });
  fireEvent.click(within(region()).getByRole('button', { name: 'Anzeigen' }));
}

function alerts(live: () => LiveEntry[]): string[] {
  return live()
    .filter((entry) => entry.alert)
    .map((entry) => entry.text);
}

beforeEach(() => {
  document.title = '';
});

describe('price list overview', () => {
  it('says that it is loading while the answer is open, with no other state beside it', async () => {
    const open = deferred();
    serverWith({ [LIST_PATH]: open });
    showPriceList();

    expect(screen.getByRole('heading', { level: 1, name: 'Preisliste' })).toBeTruthy();
    expect(screen.getByText('Preisliste wird geladen …')).toBeTruthy();
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Neue Fassung' })).toBeNull();

    await act(async () => open.resolve(listReply([])));
    expect(await screen.findByText('Noch keine Preisliste.')).toBeTruthy();
    expect(screen.queryByText('Preisliste wird geladen …')).toBeNull();
  });

  it('says in words that there is no version yet and offers to create the first one', async () => {
    serverWith({ [LIST_PATH]: listReply([]) });
    showPriceList();

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Noch keine Preisliste.' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Neue Fassung' }).getAttribute('href')).toBe(
      '/preisliste/neu',
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('lists every version with day, state as a word and German time, in the order of the server', async () => {
    serverWith({ [LIST_PATH]: listReply(ALL) });
    showPriceList();
    await findRegion();

    expect(
      within(versions())
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Gültig ab', 'Zustand', 'Angelegt']);
    expect(rowTexts(versions())).toEqual([
      ['01.02.2027', 'ab 01.02.2027', '16.12.2026, 10:20'],
      ['16.12.2026', 'gültig', '16.12.2026, 10:12'],
      ['16.12.2026, ersetzt, angelegt 16.12.2026, 10:05', 'ersetzt', '16.12.2026, 10:05'],
      ['01.12.2026', 'abgelöst', '01.12.2026, 00:30'],
    ]);
    const links = within(versions()).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      ALL.map((version) => `/preisliste/${version.id}`),
    );
    // Auch zwei Fassungen desselben Tages sind am Namen des Links zu unterscheiden.
    expect(new Set(links.map((link) => link.textContent)).size).toBe(links.length);
  });

  it('keeps both tables tables on narrow screens: every part carries its role', async () => {
    serverWith({ [LIST_PATH]: listReply(ALL) });
    showPriceList();
    await findRegion();

    const tables = [
      { table: versions(), labels: ['Zustand', 'Angelegt'] },
      { table: prices(), labels: ['Preis im Monat'] },
    ];
    for (const { table, labels } of tables) {
      expect(table.getAttribute('role')).toBe('table');
      for (const group of table.querySelectorAll('thead, tbody')) {
        expect(group.getAttribute('role')).toBe('rowgroup');
      }
      for (const row of table.querySelectorAll('tr')) expect(row.getAttribute('role')).toBe('row');
      for (const cell of table.querySelectorAll('thead th')) {
        expect(cell.getAttribute('role')).toBe('columnheader');
        expect(cell.getAttribute('scope')).toBe('col');
      }
      for (const row of table.querySelectorAll('tbody tr')) {
        const header = row.querySelector('th');
        expect(header?.getAttribute('role')).toBe('rowheader');
        expect(header?.getAttribute('scope')).toBe('row');
        const cells = [...row.querySelectorAll('td')];
        expect(cells.map((cell) => cell.getAttribute('role'))).toEqual(labels.map(() => 'cell'));
        expect(cells.map((cell) => cell.getAttribute('data-label'))).toEqual(labels);
      }
    }
  });

  it('starts with the prices of today, taken from the same answer as the list', async () => {
    const server = serverWith({ [LIST_PATH]: listReply(ALL) });
    showPriceList();
    await findRegion();

    const day = within(region()).getByLabelText('Stichtag');
    expect(day.getAttribute('type')).toBe('date');
    expect(day).toHaveProperty('value', TODAY);
    expect(
      within(region()).getByText('Am 16.12.2026 gilt die Fassung ab 16.12.2026.'),
    ).toBeTruthy();
    expect(factsOf(region())).toEqual([
      ['Gültig ab', '16.12.2026'],
      ['Provision KI-Bestellungen', percent('1,23')],
      ['Einrichtung, einmalig', euro('99,99')],
    ]);
    expect(rowTexts(prices())).toEqual([
      ['Basis', euro('11,11')],
      ['Küchenmanager', euro('22,22')],
      ['Weitere Küchenstation', euro('3,33')],
      ['Fahrermanager', euro('44,44')],
      ['Website', euro('55,55')],
      ['KI-Telefon', euro('0,00')],
      ['WhatsApp', euro('0,05')],
    ]);
    expect(within(region()).getByText(NET)).toBeTruthy();
    // Eine einzige Antwort: Liste und Stichtag können sich beim ersten Laden nicht widersprechen.
    expect(server.requests.map((request) => request.path)).toEqual([LIST_PATH]);
    expect(server.requests[0]?.credentials).toBe('same-origin');
  });

  it('says that no version is valid today while the first one is still to come', async () => {
    serverWith({ [LIST_PATH]: listReply([UPCOMING]) });
    showPriceList();
    await findRegion();

    expect(within(region()).getByText('Am 16.12.2026 gilt noch keine Fassung.')).toBeTruthy();
    expect(within(region()).queryByRole('table')).toBeNull();
    expect(rowTexts(versions())).toHaveLength(1);
  });

  it('opens the form for a new version without reloading the page', async () => {
    serverWith({ [LIST_PATH]: listReply(ALL) });
    showPriceList();

    expect(fireEvent.click(await screen.findByRole('link', { name: 'Neue Fassung' }))).toBe(false);

    expect(window.location.pathname).toBe('/preisliste/neu');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Fassung' }));
  });

  it.each<[string, Reply]>([
    ['a server error', 500],
    ['a server that does not know the list', 404],
    ['no network', 'network-error'],
    ['a crash inside the request', 'crash'],
    ['an answer that is no JSON', rawReply(200, '<html>')],
    ['an answer in another shape', rawReply(200, JSON.stringify({ versions: [] }))],
  ])('shows and announces a failure for %s, and loads again on request', async (_label, reply) => {
    const server = serverWith({ [LIST_PATH]: reply });
    const live = recordLiveEntries();
    showPriceList();

    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    await waitFor(() => expect(alerts(live)).toEqual([`${FAILED} Bitte erneut versuchen.`]));

    server.gets.set(LIST_PATH, listReply(ALL));
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Preisliste' }),
    );
    await findRegion();
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(server.to('GET', LIST_PATH)).toHaveLength(2);
  });

  it('hands an expired session to the app instead of showing a failure', async () => {
    serverWith({ [LIST_PATH]: 401 });
    const onSessionLost = vi.fn();
    showPriceList('/preisliste', onSessionLost);

    await waitFor(() => expect(onSessionLost).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(FAILED)).toBeNull();
  });
});

describe('prices on another day', () => {
  it.each([
    {
      on: '2026-12-05',
      found: PAST,
      sentence: 'Am 05.12.2026 galt die Fassung ab 01.12.2026.',
      base: '44,11',
    },
    {
      on: '2027-03-01',
      found: UPCOMING,
      sentence: 'Am 01.03.2027 gilt die Fassung ab 01.02.2027.',
      base: '22,11',
    },
  ])(
    'shows the version the server names for the day $on',
    async ({ on, found, sentence, base }) => {
      const server = serverWith({
        [LIST_PATH]: listReply(ALL),
        [effectivePath(on)]: effectiveReply(on, found),
      });
      showPriceList();
      await findRegion();
      const live = recordLiveEntries();

      askFor(on);

      expect(await within(region()).findByText(sentence)).toBeTruthy();
      expect(rowTexts(prices())[0]).toEqual(['Basis', euro(base)]);
      expect(server.to('GET', EFFECTIVE_PATH).map((request) => request.search)).toEqual([
        `?on=${on}`,
      ]);
      // Vorleser hören den Satz zum neuen Stichtag, aber keinen Betrag.
      const said = live().map((entry) => entry.text);
      expect(said.at(-1)).toBe(sentence);
      expect(said.join(' ')).not.toContain('€');
      // Der Stichtag steht nicht in der Adresse.
      expect(window.location.pathname + window.location.search).toBe('/preisliste');
    },
  );

  it('never decides itself which version is valid: the answer of the server counts', async () => {
    // Nach der Liste wäre es die laufende Fassung; der Server nennt eine andere.
    const on = '2026-12-20';
    serverWith({ [LIST_PATH]: listReply(ALL), [effectivePath(on)]: effectiveReply(on, REPLACED) });
    showPriceList();
    await findRegion();

    askFor(on);

    await within(region()).findByText('Am 20.12.2026 gilt die Fassung ab 16.12.2026.');
    expect(rowTexts(prices())[0]).toEqual(['Basis', euro('33,11')]);
  });

  it.each([
    ['2026-11-30', 'Am 30.11.2026 galt noch keine Fassung.'],
    ['2026-12-17', 'Am 17.12.2026 gilt noch keine Fassung.'],
  ])('says in words that there is no version yet for the day %s', async (on, sentence) => {
    serverWith({ [LIST_PATH]: listReply(ALL), [effectivePath(on)]: effectiveReply(on, null) });
    showPriceList();
    await findRegion();

    askFor(on);

    expect(await within(region()).findByText(sentence)).toBeTruthy();
    expect(within(region()).queryByRole('table')).toBeNull();
    expect(rowTexts(versions())).toHaveLength(ALL.length);
  });

  it('never lets a late answer for an earlier day replace the newer one', async () => {
    const slow = deferred();
    serverWith({
      [LIST_PATH]: listReply(ALL),
      [effectivePath('2026-12-05')]: slow,
      [effectivePath('2027-03-01')]: effectiveReply('2027-03-01', UPCOMING),
    });
    showPriceList();
    await findRegion();
    const live = recordLiveEntries();

    askFor('2026-12-05');
    expect(within(region()).getByText('Preise werden geladen …')).toBeTruthy();
    expect(within(region()).queryByRole('table')).toBeNull();
    askFor('2027-03-01');
    const sentence = 'Am 01.03.2027 gilt die Fassung ab 01.02.2027.';
    expect(await within(region()).findByText(sentence)).toBeTruthy();

    await act(async () => slow.resolve(effectiveReply('2026-12-05', PAST)));

    expect(within(region()).getByText(sentence)).toBeTruthy();
    expect(rowTexts(prices())[0]).toEqual(['Basis', euro('22,11')]);
    // Die abgebrochene Frage gilt auch nicht als Fehler.
    expect(alerts(live)).toEqual([]);
  });

  it('does not trust an answer about another day', async () => {
    serverWith({
      [LIST_PATH]: listReply(ALL),
      [effectivePath('2026-12-05')]: effectiveReply('2026-12-06', PAST),
    });
    showPriceList();
    await findRegion();

    askFor('2026-12-05');

    expect(await within(region()).findByText(DAY_FAILED)).toBeTruthy();
    expect(within(region()).queryByRole('table')).toBeNull();
  });

  it('keeps the list when only the day fails, and asks again for the same day', async () => {
    const on = '2026-12-05';
    const server = serverWith({
      [LIST_PATH]: listReply(ALL),
      [effectivePath(on)]: 'network-error',
    });
    const live = recordLiveEntries();
    showPriceList();
    await findRegion();

    askFor(on);

    expect(await within(region()).findByText(DAY_FAILED)).toBeTruthy();
    await waitFor(() => expect(alerts(live)).toEqual([`${DAY_FAILED} Bitte erneut versuchen.`]));
    expect(rowTexts(versions())).toHaveLength(ALL.length);

    server.gets.set(effectivePath(on), effectiveReply(on, PAST));
    const retry = within(region()).getByRole('button', { name: 'Erneut versuchen' });
    retry.focus();
    fireEvent.click(retry);

    // Der Knopf verschwindet; der Fokus liegt danach auf einem Ziel, das bleibt.
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Preisliste' }),
    );
    expect(
      await within(region()).findByText('Am 05.12.2026 galt die Fassung ab 01.12.2026.'),
    ).toBeTruthy();
    expect(server.to('GET', EFFECTIVE_PATH)).toHaveLength(2);
  });

  it('asks for a day at the field instead of sending an empty one', async () => {
    const server = serverWith({ [LIST_PATH]: listReply(ALL) });
    showPriceList();
    await findRegion();

    askFor('');

    const field = within(region()).getByLabelText('Stichtag');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(within(region()).getByText('Datum fehlt oder ist ungültig.')).toBeTruthy();
    expect(document.activeElement).toBe(field);
    expect(server.to('GET', EFFECTIVE_PATH)).toHaveLength(0);

    fireEvent.change(field, { target: { value: TODAY } });
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('hands an expired session to the app', async () => {
    serverWith({ [LIST_PATH]: listReply(ALL), [effectivePath('2026-12-05')]: 401 });
    const onSessionLost = vi.fn();
    showPriceList('/preisliste', onSessionLost);
    await findRegion();

    askFor('2026-12-05');

    await waitFor(() => expect(onSessionLost).toHaveBeenCalledTimes(1));
    expect(within(region()).queryByText(DAY_FAILED)).toBeNull();
  });
});

describe('page of one version', () => {
  it.each([
    { version: CURRENT, state: 'Gültig', from: '16.12.2026', base: '11,11' },
    { version: UPCOMING, state: 'Ab 01.02.2027', from: '01.02.2027', base: '22,11' },
    { version: REPLACED, state: 'Ersetzt', from: '16.12.2026', base: '33,11' },
    { version: PAST, state: 'Abgelöst', from: '01.12.2026', base: '44,11' },
  ])(
    'shows its terms under the state "$state" as a word',
    async ({ version, state, from, base }) => {
      serverWith({ [LIST_PATH]: listReply(ALL) });
      showPriceList(`/preisliste/${version.id}`);

      expect(screen.getByRole('heading', { level: 1, name: 'Fassung' })).toBeTruthy();
      expect(screen.getByText('Fassung wird geladen …')).toBeTruthy();
      const block = await screen.findByRole('region', { name: state });
      expect(factsOf(block)[0]).toEqual(['Gültig ab', from]);
      expect(rowTexts(within(block).getByRole('table'))[0]).toEqual(['Basis', euro(base)]);
      expect(within(block).getByText(NET)).toBeTruthy();
      expect(document.title).toBe('flovu · Betreiber · Fassung');
      // Nach dem Laden einer Adresse nimmt die Seite den Fokus nicht.
      expect(document.activeElement).toBe(document.body);
    },
  );

  it('opens from the list and leads back to it', async () => {
    serverWith({ [LIST_PATH]: listReply(ALL) });
    showPriceList();
    await findRegion();

    fireEvent.click(within(versions()).getByRole('link', { name: '01.02.2027' }));

    expect(window.location.pathname).toBe(`/preisliste/${UPCOMING.id}`);
    await screen.findByRole('region', { name: 'Ab 01.02.2027' });
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Zur Preisliste' }));

    await findRegion();
    expect(window.location.pathname).toBe('/preisliste');
  });

  it('says calmly that an unknown version does not exist, without repeating the id', async () => {
    const unknown = '7e57e57e-0000-4000-8000-00000000ffff';
    serverWith({ [LIST_PATH]: listReply(ALL) });
    showPriceList(`/preisliste/${unknown}`);

    expect(await screen.findByText('Diese Fassung gibt es nicht.')).toBeTruthy();
    expect(screen.getByRole('main').textContent).not.toContain(unknown);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('link', { name: 'Zur Preisliste' })).toBeTruthy();
  });

  it.each([
    ['a word', '/preisliste/erfunden'],
    ['an id with something appended', `/preisliste/${CURRENT.id}/mehr`],
    ['something below the form', '/preisliste/neu/mehr'],
  ])('shows the same for %s, without asking the server', async (_label, path) => {
    const server = serverWith({ [LIST_PATH]: listReply(ALL) });
    showPriceList(path);

    expect(await screen.findByText('Diese Fassung gibt es nicht.')).toBeTruthy();
    expect(server.requests).toHaveLength(0);
  });

  it('shows and announces a failure, and loads again on request', async () => {
    const server = serverWith({ [LIST_PATH]: 500 });
    const live = recordLiveEntries();
    showPriceList(`/preisliste/${CURRENT.id}`);

    expect(await screen.findByText(FAILED)).toBeTruthy();
    await waitFor(() => expect(alerts(live)).toEqual([`${FAILED} Bitte erneut versuchen.`]));
    server.gets.set(LIST_PATH, listReply(ALL));
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(await screen.findByRole('region', { name: 'Gültig' })).toBeTruthy();
  });

  it('hands an expired session to the app', async () => {
    serverWith({ [LIST_PATH]: 401 });
    const onSessionLost = vi.fn();
    showPriceList(`/preisliste/${CURRENT.id}`, onSessionLost);

    await waitFor(() => expect(onSessionLost).toHaveBeenCalledTimes(1));
  });
});
