import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALPHA,
  BETA,
  contractPath,
  contractReply,
  customerPath,
  customerReply,
  NAME_ALPHA,
  NAME_BETA,
  serverWith,
  showCustomers,
  version,
} from '../../../../test/contract-app';
import { recordLiveEntries } from '../../../../test/operator-screens';
import { deferred, rawReply } from '../../../../test/operator-server-double';
import { navigate } from '../../../router';

// Block „Vertrag“ auf der Kundenseite: Er erscheint nur, wenn der Server den Vertrag anbietet, lädt selbst und sagt,
// was heute gilt. Beträge, Datum und Status stehen nur auf der Seite, nie in Adresse, Titel, Ansage oder Speicher.

const NOTHING_YET = 'Noch kein Vertrag. Die erste Fassung wird aus der Preisliste vorausgefüllt.';
const FAILED = 'Der Vertrag ist gerade nicht verfügbar.';
const NET = 'Alle Beträge netto, ohne Umsatzsteuer.';
const EXPLAINED =
  'Abgelöst: Eine Fassung mit späterem Datum gilt. Ersetzt: am selben Tag durch eine neuere berichtigt.';

const block = (): Promise<HTMLElement> => screen.findByRole('region', { name: 'Vertrag' });

function factsOf(region: HTMLElement): string[][] {
  const list = region.querySelector('dl');
  if (list === null) return [];
  return [...list.querySelectorAll('div')].map((row) => [
    row.querySelector('dt')?.textContent ?? '',
    row.querySelector('dd')?.textContent ?? '',
  ]);
}

// Was ein Vorleser liest: der Text ohne Teile, die für ihn verborgen sind.
function spoken(element: Element): string {
  const copy = element.cloneNode(true);
  if (!(copy instanceof Element)) return '';
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? '';
}

function rowsOf(table: HTMLElement): string[][] {
  const [, ...rows] = within(table).getAllByRole('row');
  return rows.map((row) =>
    [...within(row).getAllByRole('rowheader'), ...within(row).getAllByRole('cell')].map(spoken),
  );
}

// Was sichtbar dasteht: ohne die Teile nur für Vorleser.
function shown(element: Element): string {
  const copy = element.cloneNode(true);
  if (!(copy instanceof Element)) return '';
  for (const hidden of copy.querySelectorAll('.visually-hidden')) hidden.remove();
  return copy.textContent ?? '';
}

// Heute gültig, eine ersetzte am selben Tag, eine abgelöste davor, eine künftige danach.
const HISTORY = [
  version(
    5,
    'upcoming',
    { valid_from: '2027-02-01', status: 'paused' },
    '2026-12-16T09:20:00.000Z',
  ),
  version(4, 'current', {}, '2026-12-16T09:12:00.000Z'),
  version(3, 'superseded', { setup_fee_cents: 1 }, '2026-12-16T09:05:00.000Z'),
  version(2, 'past', { valid_from: '2026-12-01' }, '2026-12-03T08:00:00.000Z'),
  version(1, 'past', { valid_from: '2026-11-03', status: 'setup' }, '2026-11-03T08:00:00.000Z'),
];

beforeEach(() => {
  document.title = '';
});

describe('the contract block', () => {
  it('is missing, and the contract is never asked for, while the server does not offer it', async () => {
    const server = serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA, {}),
      [contractPath(ALPHA)]: contractReply(ALPHA, []),
    });
    showCustomers(`/kunden/${ALPHA}`);
    await screen.findByText(NAME_ALPHA);

    expect(screen.queryByRole('region', { name: 'Vertrag' })).toBeNull();
    expect(screen.queryByText('Vertrag wird geladen …')).toBeNull();
    expect(server.to('GET', contractPath(ALPHA))).toHaveLength(0);
  });

  it('says that it is loading, then offers to create the first version', async () => {
    const open = deferred();
    const server = serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: open,
    });
    showCustomers(`/kunden/${ALPHA}`);
    const region = await block();
    expect(within(region).getByText('Vertrag wird geladen …')).toBeTruthy();

    await act(async () => open.resolve(contractReply(ALPHA, [])));
    expect(await within(region).findByText(NOTHING_YET)).toBeTruthy();
    const create = within(region).getByRole('link', { name: 'Vertrag anlegen' });
    expect(create.getAttribute('href')).toBe(`/kunden/${ALPHA}/vertrag/neu`);
    expect(within(region).queryByRole('table')).toBeNull();
    expect(server.to('GET', contractPath(ALPHA))).toHaveLength(1);
  });

  it('shows the facts of today, the booked modules, what comes next and the history', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY, { contractStart: '2026-12-01' }),
    });
    showCustomers(`/kunden/${ALPHA}`);
    const region = await block();
    await within(region).findByRole('table', { name: 'Verlauf' });

    expect(factsOf(region)).toEqual([
      ['Status', 'aktiv'],
      ['Vertragsbeginn', '01.12.2026'],
      ['Gültig ab', '16.12.2026'],
      ['Provision KI-Bestellungen', '1,23 %'],
      ['Mindestbetrag im Monat', '12,34 €'],
      ['Einrichtung, einmalig', '99,99 €'],
    ]);
    expect(
      within(region).getByText('Ab 01.02.2027 gilt eine neue Fassung: pausiert.'),
    ).toBeTruthy();
    const booked = within(region).getByRole('table', {
      name: 'Gebuchte Module, Preis je Monat, netto',
    });
    expect(rowsOf(booked)).toEqual([
      ['Basis', '11,11 €'],
      ['Küchenmanager', '20,00 €'],
      ['Weitere Küchenstation', '2 Stationen je 3,33 €'],
      ['KI-Telefon', '0,00 €'],
    ]);
    const stations = within(booked).getByRole('row', { name: /^Weitere Küchenstation/ });
    expect(shown(stations)).toBe('Weitere Küchenstation2 × 3,33 €');
    expect(
      within(region).getByText(`Nicht gebucht: Fahrermanager, Website, WhatsApp. ${NET}`),
    ).toBeTruthy();
    expect(within(region).getByRole('link', { name: 'Neue Fassung' }).getAttribute('href')).toBe(
      `/kunden/${ALPHA}/vertrag/neu`,
    );

    const history = within(region).getByRole('table', { name: 'Verlauf' });
    expect(
      within(history)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Gültig ab', 'Status', 'Gültigkeit', 'Angelegt']);
    expect(rowsOf(history).map((row) => row.slice(1))).toEqual([
      ['pausiert', 'ab 01.02.2027', '16.12.2026, 10:20'],
      ['aktiv', 'gültig', '16.12.2026, 10:12'],
      ['aktiv', 'ersetzt', '16.12.2026, 10:05'],
      ['aktiv', 'abgelöst', '03.12.2026, 09:00'],
      ['in Einrichtung', 'abgelöst', '03.11.2026, 09:00'],
    ]);
    const links = within(history).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      [5, 4, 3, 2, 1].map((no) => `/kunden/${ALPHA}/vertrag/${no}`),
    );
    // Die ersetzte teilt ihr Datum mit der gültigen; für Vorleser unterscheidet sie der Zusatz.
    expect(links[2]?.textContent).toBe('16.12.2026, ersetzt, angelegt 16.12.2026, 10:05');
    expect(links[1]?.textContent).toBe('16.12.2026');
    expect(within(region).getByText(EXPLAINED)).toBeTruthy();
  });

  it('says "still open" and "none" and leaves out what is not missing', async () => {
    const all = version(1, 'current', {
      status: 'paused',
      minimum_cents: null,
      modules: {
        base: { price_cents: 1111 },
        kitchen: { price_cents: 2222 },
        kitchen_station: { price_cents: 333, count: 1 },
        driver: { price_cents: 4444 },
        website: { price_cents: 5555 },
        phone_ai: { price_cents: 0 },
        whatsapp: { price_cents: 0 },
      },
    });
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, [all], { contractStart: null }),
    });
    showCustomers(`/kunden/${ALPHA}`);
    const region = await block();
    await within(region).findByRole('table', { name: 'Verlauf' });

    expect(factsOf(region).slice(0, 2)).toEqual([
      ['Status', 'pausiert'],
      ['Vertragsbeginn', 'noch offen'],
    ]);
    expect(factsOf(region)[4]).toEqual(['Mindestbetrag im Monat', 'keiner']);
    const booked = within(region).getByRole('table', { name: /^Gebuchte Module/ });
    expect(rowsOf(booked)[2]).toEqual(['Weitere Küchenstation', '1 Station je 3,33 €']);
    expect(within(region).queryByText(/^Nicht gebucht/)).toBeNull();
    expect(within(region).getByText(NET)).toBeTruthy();
    expect(within(region).queryByText(EXPLAINED)).toBeNull();
    expect(within(region).queryByText(/gilt eine neue Fassung/)).toBeNull();
  });

  it('says when the first version will apply if none applies today', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, [
        version(2, 'upcoming', { valid_from: '2027-03-01', status: 'active' }),
        version(1, 'upcoming', { valid_from: '2027-02-01', status: 'setup' }),
      ]),
    });
    showCustomers(`/kunden/${ALPHA}`);
    const region = await block();

    expect(
      await within(region).findByText(
        'Heute gilt noch keine Fassung. Die erste gilt ab 01.02.2027.',
      ),
    ).toBeTruthy();
    expect(factsOf(region)).toEqual([]);
    expect(within(region).queryByRole('table', { name: /Gebuchte Module/ })).toBeNull();
    expect(within(region).getByRole('link', { name: 'Neue Fassung' })).toBeTruthy();
    expect(within(region).getByRole('table', { name: 'Verlauf' })).toBeTruthy();
  });

  it('says since when there is no contract, with what comes next above it', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, [
        version(4, 'upcoming', { valid_from: '2027-01-01', status: 'active' }),
        version(3, 'current', { valid_from: '2026-12-10', status: 'cancelled' }),
        version(2, 'past', { valid_from: '2026-12-01', status: 'cancelled' }),
        version(1, 'past', { valid_from: '2026-11-03', status: 'active' }),
      ]),
    });
    showCustomers(`/kunden/${ALPHA}`);
    const region = await block();

    const cancelled = await within(region).findByText(
      'Gekündigt: Seit 01.12.2026 besteht kein Vertrag mehr.',
    );
    const next = within(region).getByText('Ab 01.01.2027 gilt eine neue Fassung: aktiv.');
    expect(next.compareDocumentPosition(cancelled) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(factsOf(region)).toEqual([]);
    expect(within(region).getByRole('link', { name: 'Neue Fassung' })).toBeTruthy();
    expect(within(region).getByRole('table', { name: 'Verlauf' })).toBeTruthy();
  });

  it('names no new version when what comes next is cancelled as well', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, [
        version(4, 'upcoming', { valid_from: '2027-03-01', status: 'cancelled' }),
        version(3, 'current', { valid_from: '2026-12-10', status: 'cancelled' }),
        version(2, 'superseded', { valid_from: '2027-03-01', status: 'active' }),
        version(1, 'past', { valid_from: '2026-11-03', status: 'active' }),
      ]),
    });
    showCustomers(`/kunden/${ALPHA}`);
    const region = await block();
    await within(region).findByText('Gekündigt: Seit 10.12.2026 besteht kein Vertrag mehr.');
    expect(within(region).queryByText(/gilt eine neue Fassung/)).toBeNull();
  });

  it.each([
    ['a server failure', 500],
    ['a missing way', 404],
    ['a broken answer', rawReply(200, '{"tenant_id":"nein"}')],
    ['an answer about another customer', contractReply(BETA, [version(1, 'current')])],
  ])('shows a failure after %s and loads again', async (_label, reply) => {
    const server = serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: reply,
    });
    const said = recordLiveEntries();
    showCustomers(`/kunden/${ALPHA}`);
    const region = await block();
    expect(await within(region).findByText(FAILED)).toBeTruthy();
    expect(within(region).queryByText('11,11 €')).toBeNull();
    expect(said()).toContainEqual({ text: `${FAILED} Bitte erneut versuchen.`, alert: true });

    server.gets.set(contractPath(ALPHA), contractReply(ALPHA, []));
    fireEvent.click(within(region).getByRole('button', { name: 'Erneut versuchen' }));
    expect(await within(region).findByText(NOTHING_YET)).toBeTruthy();
  });

  it('hands an expired session to the app', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: 401,
    });
    const lost = vi.fn();
    showCustomers(`/kunden/${ALPHA}`, lost);
    await waitFor(() => expect(lost).toHaveBeenCalledTimes(1));
  });

  it('never shows the contract of the customer before', async () => {
    const later = deferred();
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, [version(1, 'current')]),
      [customerPath(BETA)]: customerReply(BETA, NAME_BETA),
      [contractPath(BETA)]: later,
    });
    showCustomers(`/kunden/${ALPHA}`);
    expect(await screen.findByText('1,23 %')).toBeTruthy();

    act(() => navigate(`/kunden/${BETA}`));
    const region = await block();
    await screen.findByText(NAME_BETA);
    expect(within(region).getByText('Vertrag wird geladen …')).toBeTruthy();
    expect(screen.queryByText('1,23 %')).toBeNull();
    await act(async () => later.resolve(contractReply(BETA, [])));
    expect(await within(region).findByText(NOTHING_YET)).toBeTruthy();
  });

  it('keeps amounts, days and status out of title, address, announcements, console and storage', async () => {
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const warn = vi.spyOn(console, 'warn');
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY),
    });
    const said = recordLiveEntries();
    showCustomers(`/kunden/${ALPHA}`);
    await within(await block()).findByRole('table', { name: 'Verlauf' });

    expect(document.title).toBe('flovu · Betreiber · Kunde');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      `/kunden/${ALPHA}`,
    );
    expect(said()).toEqual([]);
    for (const spy of [log, error, warn]) expect(spy).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
});
