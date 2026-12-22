import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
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
import { deferred } from '../../../../test/operator-server-double';
import { navigate } from '../../../router';

// Adressen unter `/kunden/<Kennung>/vertrag` und die Seite einer einzelnen Fassung. Die Überschrift steht fest, bevor
// geladen wird; Name, Status und Beträge stehen nie in Adresse oder Titel.

const NO_VERSION = 'Diese Fassung gibt es nicht.';

const HISTORY = [
  version(
    4,
    'upcoming',
    { valid_from: '2027-02-01', status: 'paused' },
    '2026-12-16T09:20:00.000Z',
  ),
  version(3, 'current', {}, '2026-12-16T09:12:00.000Z'),
  version(2, 'superseded', { minimum_cents: null }, '2026-12-16T09:05:00.000Z'),
  version(1, 'past', { valid_from: '2026-12-01' }, '2026-12-03T08:00:00.000Z'),
];

function factsOf(region: HTMLElement): string[][] {
  const list = region.querySelector('dl');
  if (list === null) return [];
  return [...list.querySelectorAll('div')].map((row) => [
    row.querySelector('dt')?.textContent ?? '',
    row.querySelector('dd')?.textContent ?? '',
  ]);
}

beforeEach(() => {
  document.title = '';
});

describe('addresses of the contract', () => {
  it.each([
    [`/kunden/${ALPHA}/vertrag/neu`],
    [`/kunden/${ALPHA}/vertrag/3`],
    [`/kunden/${ALPHA}/vertrag`],
  ])('name the page "Vertrag" before anything is loaded: %s', (path) => {
    serverWith({ [customerPath(ALPHA)]: deferred(), [contractPath(ALPHA)]: deferred() });
    showCustomers(path);

    expect(screen.getByRole('heading', { level: 1, name: 'Vertrag' })).toBeTruthy();
    expect(document.title).toBe('flovu · Betreiber · Vertrag');
  });

  it('keep "Kunde" for the page of the customer', () => {
    serverWith({ [customerPath(ALPHA)]: deferred() });
    showCustomers(`/kunden/${ALPHA}`);
    expect(screen.getByRole('heading', { level: 1, name: 'Kunde' })).toBeTruthy();
    expect(document.title).toBe('flovu · Betreiber · Kunde');
  });

  it.each([
    [`/kunden/${ALPHA}/vertrag`],
    [`/kunden/${ALPHA}/vertrag/0`],
    [`/kunden/${ALPHA}/vertrag/01`],
    [`/kunden/${ALPHA}/vertrag/abc`],
    [`/kunden/${ALPHA}/vertrag/-1`],
    [`/kunden/${ALPHA}/vertrag/99999999999`],
    [`/kunden/${ALPHA}/vertrag/3/neu`],
    [`/kunden/${ALPHA}/vertrag/neu/3`],
  ])('say that an unknown part is no version, without asking the server: %s', (path) => {
    const server = serverWith({});
    showCustomers(path);

    expect(screen.getByText(NO_VERSION)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Zum Kunden' }).getAttribute('href')).toBe(
      `/kunden/${ALPHA}`,
    );
    expect(server.requests.filter((r) => r.path.startsWith('/api/operator/customers'))).toEqual([]);
  });
});

describe('a single version', () => {
  it.each([
    [3, 'Gültige'],
    [4, 'Künftige'],
    [2, 'Ersetzte'],
    [1, 'Abgelöste'],
  ])('shows version %i as "%s Fassung" with its facts and modules', async (no, word) => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY),
    });
    showCustomers(`/kunden/${ALPHA}/vertrag/${no}`);

    const region = await screen.findByRole('region', { name: `${word} Fassung für ${NAME_ALPHA}` });
    const shown = HISTORY.find((v) => v.version_no === no);
    expect(factsOf(region)[0]?.[0]).toBe('Status');
    expect(factsOf(region).map(([term]) => term)).toEqual([
      'Status',
      'Gültig ab',
      'Angelegt',
      'Provision KI-Bestellungen',
      'Mindestbetrag im Monat',
      'Einrichtung, einmalig',
    ]);
    expect(factsOf(region)[1]?.[1]).toBe(shown?.terms.valid_from.split('-').reverse().join('.'));
    expect(
      within(region).getByRole('table', { name: 'Gebuchte Module, Preis je Monat, netto' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Zum Kunden' }).getAttribute('href')).toBe(
      `/kunden/${ALPHA}`,
    );
  });

  it('shows the facts of the version, not those of today', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY),
    });
    showCustomers(`/kunden/${ALPHA}/vertrag/2`);
    const region = await screen.findByRole('region', {
      name: `Ersetzte Fassung für ${NAME_ALPHA}`,
    });

    expect(factsOf(region)).toEqual([
      ['Status', 'aktiv'],
      ['Gültig ab', '16.12.2026'],
      ['Angelegt', '16.12.2026, 10:05'],
      ['Provision KI-Bestellungen', '1,23 %'],
      ['Mindestbetrag im Monat', 'keiner'],
      ['Einrichtung, einmalig', '99,99 €'],
    ]);
  });

  it('names the customer by its id when there is no name', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, null),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY),
    });
    showCustomers(`/kunden/${ALPHA}/vertrag/3`);
    expect(
      await screen.findByRole('region', { name: `Gültige Fassung für Kennung ${ALPHA}` }),
    ).toBeTruthy();
  });

  it('says that a number nobody carries is no version', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY),
    });
    showCustomers(`/kunden/${ALPHA}/vertrag/9`);
    expect(await screen.findByText(NO_VERSION)).toBeTruthy();
  });

  it('never asks for the contract while the server does not offer it', async () => {
    const server = serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA, {}),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY),
    });
    showCustomers(`/kunden/${ALPHA}/vertrag/3`);
    expect(await screen.findByText(NO_VERSION)).toBeTruthy();
    expect(server.to('GET', contractPath(ALPHA))).toHaveLength(0);
  });

  it('says that an unknown customer was not found', async () => {
    serverWith({ [customerPath(ALPHA)]: 404 });
    showCustomers(`/kunden/${ALPHA}/vertrag/3`);
    expect(await screen.findByText('Diesen Kunden gibt es nicht.')).toBeTruthy();
  });

  it('does not show an answer about another customer', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(BETA, HISTORY),
    });
    showCustomers(`/kunden/${ALPHA}/vertrag/3`);
    expect(await screen.findByText('Der Vertrag ist gerade nicht verfügbar.')).toBeTruthy();
    expect(screen.queryByText('1,23 %')).toBeNull();
  });

  it('never shows the version of the customer before', async () => {
    const later = deferred();
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY),
      [customerPath(BETA)]: customerReply(BETA, NAME_BETA),
      [contractPath(BETA)]: later,
    });
    showCustomers(`/kunden/${ALPHA}/vertrag/3`);
    await screen.findByRole('region', { name: `Gültige Fassung für ${NAME_ALPHA}` });

    act(() => navigate(`/kunden/${BETA}/vertrag/3`));
    expect(await screen.findByText('Fassung wird geladen …')).toBeTruthy();
    expect(screen.queryByText(NAME_ALPHA)).toBeNull();
    expect(screen.queryByText('1,23 %')).toBeNull();
    await act(async () => later.resolve(contractReply(BETA, [])));
    expect(await screen.findByText(NO_VERSION)).toBeTruthy();
  });

  it('keeps name, status and amounts out of the title and the address', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, HISTORY),
    });
    showCustomers(`/kunden/${ALPHA}/vertrag/3`);
    await screen.findByRole('region', { name: `Gültige Fassung für ${NAME_ALPHA}` });
    expect(document.title).toBe('flovu · Betreiber · Vertrag');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      `/kunden/${ALPHA}/vertrag/3`,
    );
  });
});
