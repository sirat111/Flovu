import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  comboApi,
  comboRead,
  combosRegion,
  FAMILIENKOMBI,
  FAMILIENKOMBI_COMBO,
  GROSSER_ABEND_COMBO,
  PIZZA_ABEND_COMBO,
} from './owner-combos.test-support';
import {
  card,
  renderOffers,
  said,
  stateOf,
  text,
  toastText,
  valueOf,
} from './owner-offers.test-support';

// Kombis in der Liste der Seite „Angebote“ (Prototyp inhaber-angebote, Zustände „Kombis: laden“, „Fehler beim Laden“,
// „leer“, „Warnungen“): ein eigener Abschnitt unter den Tagespreisen mit eigenem „Kombi anlegen“. Je Kombi eine Karte
// mit Name, Zustand als Wort, Preis, Tagen, Bestellarten und den Bestandteilen in Kurzform aus den Namen des Servers;
// die Warnungen des Servers je Bestandteil zusammengefasst. Gerechnet wird nichts. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const ALL = [FAMILIENKOMBI_COMBO, GROSSER_ABEND_COMBO, PIZZA_ABEND_COMBO];

describe('OwnerOffers: Kombis in der Liste', () => {
  it('zeigt die Kombis in einem eigenen Abschnitt unter den Tagespreisen, mit „Kombi anlegen“', async () => {
    renderOffers(comboApi(comboRead(ALL)));
    const region = await combosRegion('Kombis · 3');
    const offers = await screen.findByRole('region', { name: 'Noch keine Angebote' });
    // Unter den Tagespreisen: Der Abschnitt der Kombis folgt im Dokument.
    expect(offers.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(region).getByRole('button', { name: 'Kombi anlegen' })).toBeTruthy();
    expect(text(region.querySelector('.panel__hint'))).toBe(
      '2 von 3 an. Passt eine Bestellung, bekommt die Annahme die Kombi vorgeschlagen und wählt sie aus; es zählt der Tag, an dem das Essen rausgeht.',
    );
  });

  it('zeigt je Kombi Name, Zustand als Wort, Preis, Tage, Bestellarten und die Bestandteile in Kurzform', async () => {
    renderOffers(comboApi(comboRead(ALL)));
    const scope = await card('Familienkombi (erfunden)');
    expect(stateOf(scope)).toBe('an · gilt heute nicht');
    expect(text(scope.querySelector('.ocard__price'))).toBe('25,90 € für alles');
    expect(valueOf(scope, 'Tage')).toBe('Fr, Sa, So, Feiertage · Gilt heute nicht');
    expect(valueOf(scope, 'Bestellarten')).toBe('Alle Bestellarten');
    expect(valueOf(scope, 'Bestandteile · 3 Stück')).toBe(
      '2× Pizza 32 cm außer Nr. 21 (2 Beläge inkl.) · Spaghetti Napoli',
    );
    expect(valueOf(scope, 'Einzeln laut Karte')).toBe('ab 32,50 € ohne Extras');
    expect(
      within(scope).getByRole('button', { name: 'Ausschalten: Familienkombi (erfunden)' }),
    ).toBeTruthy();
    expect(
      within(scope).getByRole('button', { name: 'Bearbeiten: Familienkombi (erfunden)' }),
    ).toBeTruthy();
  });

  it('stellt unvollständige Kombis nach vorn und fasst die Warnungen je Bestandteil zusammen', async () => {
    renderOffers(comboApi(comboRead(ALL)));
    const region = await combosRegion('Kombis · 3');
    expect(
      within(region)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Großer Abend (erfunden)', 'Pizza-Abend (erfunden)', 'Familienkombi (erfunden)']);
    const scope = await card('Großer Abend (erfunden)');
    expect(stateOf(scope)).toBe('unvollständig · aus');
    const lines = [...scope.querySelectorAll('details.kwarn')];
    expect(lines.map((line) => text(line.querySelector('summary')))).toEqual([
      'Bestandteil 1: Weniger Beläge gewählt als inklusive · 1 weiterer Hinweis',
      'Bestandteil 2: Unvollständig: Nicht mehr auf der Karte: Nr. 127',
    ]);
    expect(text(lines[0]?.querySelector('ul'))).toContain(
      '„oliven“ gibt es bei keinem Gericht dieses Bestandteils',
    );
    expect(text(lines[0]?.querySelector('ul'))).toContain(
      '4 inklusive, aber nur 1 gewählt: Der Gast bekommt höchstens 1 gratis.',
    );
    // Bei einer unvollständigen Kombi sagen schon die Hinweise, warum sie nicht wirkt.
    expect(text(scope)).not.toContain('Nicht bei jeder Wahl günstiger');
  });

  it('sagt an der Karte, wenn die Kombi für die günstigste Wahl nicht günstiger ist als die Karte', async () => {
    renderOffers(comboApi(comboRead(ALL)));
    const scope = await card('Pizza-Abend (erfunden)');
    expect(stateOf(scope)).toBe('an');
    const note = scope.querySelector('.note--warning');
    expect(text(note)).toBe(
      'Nicht bei jeder Wahl günstigerDie günstigste Wahl kostet einzeln 23,00 € ohne Extras. Kostet die Wahl einzeln nicht mehr als 22,90 €, lässt sich die Kombi nicht wählen.',
    );
  });

  it('erklärt Kombis, solange es keine gibt', async () => {
    renderOffers(comboApi(comboRead([])));
    const region = await combosRegion('Noch keine Kombis');
    expect(within(region).getByRole('button', { name: 'Kombi anlegen' })).toBeTruthy();
    expect(text(region)).toContain(
      'Eine Kombi bündelt mehrere Gerichte zu einem Preis, zum Beispiel zwei große Pizzen, einen Salat und eine Cola für 25,90 €.',
    );
  });

  it('nennt nicht lesbare Kombis mit ihrer Zahl', async () => {
    renderOffers(
      comboApi(comboRead([FAMILIENKOMBI_COMBO], ['88888888-8888-4888-8888-0000000000aa'])),
    );
    const region = await combosRegion('Kombis · 1');
    expect(text(region)).toContain('Eine nicht lesbare Kombi');
  });

  it('meldet, solange die Kombis laden, und nach einem Fehler mit „Erneut versuchen“', async () => {
    const api = comboApi({ status: 'failed' }, comboRead([FAMILIENKOMBI_COMBO]));
    renderOffers(api);
    const region = await combosRegion('Kombis');
    expect(text(region)).toContain('Kombis nicht geladen');
    // „Kombi anlegen“ ist gesperrt und sagt warum.
    fireEvent.click(within(region).getByRole('button', { name: /^Kombi anlegen/ }));
    expect(said()).toBe('Die Kombis sind nicht geladen. Erst erneut versuchen, dann ändern.');
    fireEvent.click(within(region).getByRole('button', { name: 'Erneut versuchen' }));
    expect(await card('Familienkombi (erfunden)')).toBeTruthy();
    expect(api.getCombos).toHaveBeenCalledTimes(2);
  });

  it('schaltet eine Kombi an der Karte aus und lädt danach neu', async () => {
    const off = { ...FAMILIENKOMBI_COMBO, active: false };
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]), comboRead([off]));
    renderOffers(api);
    const scope = await card('Familienkombi (erfunden)');
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ausschalten: Familienkombi (erfunden)' }),
    );
    await waitFor(() => expect(stateOf(scope)).toBe('aus'));
    expect(api.setActive).toHaveBeenCalledWith(FAMILIENKOMBI, false);
    expect(toastText()).toBe(
      'Familienkombi (erfunden) ist jetzt aus. Gilt ab der nächsten Bestellung.',
    );
  });
});

describe('OwnerOffers, Kombis: Laden bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', async () => {
    renderOffers(comboApi({ status: 'failed' }), { connection: 'offline' });
    expect(
      await screen.findByText(
        'Die Kombis laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderOffers(comboApi({ status: 'failed' }), { connection: 'degraded' });
    expect(
      await screen.findByText(
        'Die Kombis laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
