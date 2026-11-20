import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  comboApi,
  comboRead,
  FAMILIENKOMBI,
  FAMILIENKOMBI_COMBO,
  fillCombo,
  NEW_COMBO,
  openComboEdit,
  openNewCombo,
  partHead,
  topNote,
} from './owner-combos.test-support';
import {
  deferred,
  dish,
  fakeApi,
  openEdit,
  press,
  renderOffers,
  said,
  sheetSaid,
  text,
  toastText,
  type,
} from './owner-offers.test-support';
import type { CreateComboOutcome } from '../api/owner-offers';

// Antworten des Servers im Blatt „Kombi“ (Prototyp kombi.js): Der Hinweis oben nennt den Bestandteil mit der Nummer,
// die er gerade hat, auch nach Entfernen und Zurückholen; „gespeichert“ nur, wenn die Liste es zeigt; unklare Ausgänge
// beim Entfernen und Schalten bleiben als Hinweis im Blatt. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const describedText = (element: HTMLElement) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
    .replace(/ /g, ' ');

describe('OwnerOffers: Hinweis oben zu einem Bestandteil', () => {
  it('nennt nach Entfernen und Zurückholen die Nummer, die der Bestandteil gerade hat', async () => {
    const api = comboApi(comboRead([]));
    api.createCombo.mockResolvedValue({
      status: 'conflict',
      error: 'toppings_missing',
      componentIndex: 1,
      itemIds: [],
    });
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(topNote(sheet)).toContain('Bestandteil 2 prüfen.'));
    expect(within(sheet).getByRole('button', { name: 'Zur Stelle: Bestandteil 2' })).toBeTruthy();

    fireEvent.click(partHead(sheet, 1));
    press(sheet, 'Bestandteil entfernen: Bestandteil 1');
    expect(topNote(sheet)).toContain('Bestandteil 1 prüfen.');
    expect(within(sheet).getByRole('button', { name: 'Zur Stelle: Bestandteil 1' })).toBeTruthy();

    press(sheet, /^Rückgängig/);
    expect(topNote(sheet)).toContain('Bestandteil 2 prüfen.');

    fireEvent.click(partHead(sheet, 2));
    press(sheet, 'Bestandteil entfernen: Bestandteil 2');
    expect(topNote(sheet)).toBe('');
    press(sheet, /^Rückgängig/);
    expect(topNote(sheet)).toContain('Bestandteil 2 prüfen.');
    expect(within(sheet).getByRole('button', { name: 'Zur Stelle: Bestandteil 2' })).toBeTruthy();
  });

  it('nimmt einen allgemeinen Hinweis beim Entfernen eines Bestandteils weg wie bei jeder Eingabe', async () => {
    const api = comboApi(comboRead([]));
    api.createCombo.mockResolvedValue({ status: 'rate_limited', retryAfterSeconds: 30 });
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(topNote(sheet)).toContain('Gerade zu viele Änderungen.'));
    // Bestandteil 2 ist vom Ausfüllen noch aufgeklappt.
    press(sheet, 'Bestandteil entfernen: Bestandteil 2');
    expect(topNote(sheet)).toBe('');
  });

  it('nennt einen Fehler des ganzen Bestandteils am aufgeklappten Kopf', async () => {
    const api = comboApi(comboRead([]));
    api.createCombo.mockResolvedValue({
      status: 'conflict',
      error: 'size_not_priced',
      componentIndex: 0,
      itemIds: [dish('999')],
    });
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    fireEvent.click(
      await within(sheet).findByRole('button', { name: 'Zur Stelle: Bestandteil 1' }),
    );
    await waitFor(() => expect(partHead(sheet, 1).getAttribute('aria-expanded')).toBe('true'));
    expect(describedText(partHead(sheet, 1))).toContain(
      'Für diese Größe hat ein Gericht keinen Preis',
    );
  });

  it('nennt ein doppeltes Gericht mit einem Text für die Kombi', async () => {
    const api = comboApi(comboRead([]));
    api.createCombo.mockResolvedValue({
      status: 'conflict',
      error: 'item_duplicate',
      componentIndex: 1,
      itemIds: [dish('125')],
    });
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    fireEvent.click(
      await within(sheet).findByRole('button', { name: 'Zur Stelle: Bestandteil 2' }),
    );
    const row = await within(sheet).findByRole('button', {
      name: /^Entfernen: Nr\. 125 · Spaghetti Napoli/,
    });
    expect(text(row.closest('li'))).toContain('Steht doppelt in diesem Bestandteil.');
    expect(text(sheet)).not.toContain('im Angebot');
  });

  it('sagt eine Ablehnung am Namensfeld nicht zusätzlich an: Der Fokus liest sie vor', async () => {
    const api = comboApi(comboRead([]));
    api.createCombo.mockResolvedValue({ status: 'invalid', paths: ['name'] });
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    const name = within(sheet).getByLabelText('Name');
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(describedText(name)).toContain('Dieser Name lässt sich so nicht speichern.');
    expect(sheetSaid()).not.toContain('Dieser Name lässt sich so nicht speichern.');
  });
});

describe('OwnerOffers: was nach dem Speichern dasteht', () => {
  it('lädt nicht zum erneuten Anlegen ein, wenn die neue Kombi nur nicht lesbar ist', async () => {
    const api = comboApi(comboRead([]), comboRead([], [NEW_COMBO]));
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said()).toContain('angelegt, lässt sich aber nicht lesen');
    expect(api.createCombo).toHaveBeenCalledTimes(1);
  });

  it('schließt beim Ändern, wenn die Kombi danach nicht mehr in der Liste steht', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]), comboRead([]));
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    type(sheet, 'Kombipreis in €', '24,90');
    press(sheet, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(text(await screen.findByRole('region', { name: 'Noch keine Kombis' }))).toContain(
      'Die Kombi gibt es nicht mehr. Die Liste ist neu geladen.',
    );
  });

  it('sagt „Nichts geändert.“, wenn der Server nichts geändert hat', async () => {
    // Hat der Server nichts geändert, zeigt auch die Liste schon den gewünschten Stand.
    const same = { ...FAMILIENKOMBI_COMBO, name: 'Familienkombi neu (erfunden)' };
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]), comboRead([same]));
    api.updateCombo.mockResolvedValue({ status: 'ok', changed: false });
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    type(sheet, 'Name', 'Familienkombi neu (erfunden)');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.updateCombo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toastText()).toBe('Nichts geändert.'));
  });

  it('lässt „Auf- und Zuklappen“ auch während des Speicherns zu', async () => {
    const api = comboApi(comboRead([]));
    const later = deferred<CreateComboOutcome>();
    api.createCombo.mockReturnValue(later.promise);
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    fireEvent.click(partHead(sheet, 1));
    expect(partHead(sheet, 1).getAttribute('aria-expanded')).toBe('true');
    expect(sheetSaid()).not.toBe('Wird gerade gespeichert.');
    later.settle({ status: 'unclear' });
    await within(sheet).findByText('Nicht sicher, ob die Kombi angelegt ist');
  });
});

describe('OwnerOffers: Entfernen und Schalten aus dem Blatt', () => {
  it('nennt in der Rückfrage einen unklaren Ausgang beim Entfernen und setzt den Fokus dorthin', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
    api.archive.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    press(sheet, 'Kombi entfernen');
    const ask = screen.getByRole('dialog', { name: 'Familienkombi (erfunden) entfernen?' });
    press(ask, 'Kombi entfernen');
    const note = await within(ask).findByText(/bitte prüfen, ob die Kombi noch dasteht/);
    await waitFor(() => expect(document.activeElement).toBe(note));
  });

  it('nennt einen abgelehnten Aufruf beim Entfernen in Worten', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
    api.archive.mockResolvedValue({ status: 'invalid', paths: [] });
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    press(sheet, 'Kombi entfernen');
    const ask = screen.getByRole('dialog', { name: 'Familienkombi (erfunden) entfernen?' });
    press(ask, 'Kombi entfernen');
    expect(await within(ask).findByText('Das ließ sich so nicht entfernen.')).toBeTruthy();
  });

  it('verknüpft „Kombi entfernen“ mit den Folgen', async () => {
    renderOffers(comboApi(comboRead([FAMILIENKOMBI_COMBO])));
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    press(sheet, 'Kombi entfernen');
    const ask = screen.getByRole('dialog', { name: 'Familienkombi (erfunden) entfernen?' });
    expect(describedText(within(ask).getByRole('button', { name: 'Kombi entfernen' }))).toContain(
      'Zurückholen geht nicht',
    );
  });

  it('verknüpft auch „Angebot entfernen“ im Blatt des Tagespreises mit den Folgen', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit('Pizzatag (erfunden)');
    press(sheet, 'Angebot entfernen');
    const ask = screen.getByRole('dialog', { name: 'Pizzatag (erfunden) entfernen?' });
    expect(describedText(within(ask).getByRole('button', { name: 'Angebot entfernen' }))).toContain(
      'Ein entferntes Angebot kommt nicht zurück.',
    );
  });

  it('nennt im Blatt einen unklaren Ausgang beim Schalten', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
    api.setActive.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    press(sheet, 'Ausschalten');
    await waitFor(() => expect(api.setActive).toHaveBeenCalledWith(FAMILIENKOMBI, false));
    expect(
      await within(sheet).findByText(/Keine sichere Antwort/, { selector: 'p.blocked' }),
    ).toBeTruthy();
  });

  it('nennt „Einzeln laut Karte“ am Kombipreis', async () => {
    renderOffers(comboApi(comboRead([FAMILIENKOMBI_COMBO])));
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    expect(describedText(within(sheet).getByLabelText('Kombipreis in €'))).toContain(
      'Einzeln laut Karte: ab 32,50 €',
    );
  });
});
