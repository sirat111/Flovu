import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  comboApi,
  comboRead,
  FAMILIENKOMBI_COMBO,
  openComboEdit,
  openNewCombo,
  partHead,
  PIZZA_TOPPINGS,
} from './owner-combos.test-support';
import {
  deferred,
  dish,
  pick,
  PIZZA,
  press,
  renderOffers,
  search,
  sheetSaid,
  SIZE_28,
  SIZE_32,
  text,
} from './owner-offers.test-support';
import type { ComboToppingsResult } from '../api/owner-offers';
import { TOPPINGS_PAUSE_MS } from './use-combo-toppings';

// Die Beläge zur Auswahl eines Bestandteils (Prototyp kombi.js): Die Seite fragt den Server erst, wenn die Auswahl
// vollständig ist, einmal je Auswahl und nicht je Tipp; ohne Verbindung wartet sie, bis die Verbindung zurück ist. Ein
// Fehlschlag lässt sich wiederholen, der Knopf bleibt dabei stehen. Erfundene Testdaten.

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const READY: ComboToppingsResult = { status: 'ok', toppings: PIZZA_TOPPINGS };

async function pizzaPart(sheet: HTMLElement) {
  pick(sheet, /Ganze Kategorie/);
  pick(sheet, 'Pizza');
}

describe('OwnerOffers: Beläge zur Auswahl', () => {
  it('fragt erst, wenn die Größe gewählt ist, und einmal je Auswahl', async () => {
    const api = comboApi(comboRead([]));
    renderOffers(api);
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    press(sheet, /^Ein Belag mehr/);
    expect(within(sheet).getByText('Erst die Gerichte wählen, dann die Beläge.')).toBeTruthy();
    expect(within(sheet).queryByText('Die Beläge werden geladen…')).toBeNull();
    pick(sheet, '32 cm');
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Extra Käse' }));
    press(sheet, 'Peperoni');
    press(sheet, 'Fertig: Bestandteil 1 zuklappen');
    fireEvent.click(partHead(sheet, 1));
    await within(sheet).findByRole('button', { name: 'Champignons' });
    expect(api.comboToppings).toHaveBeenCalledTimes(1);
    expect(api.comboToppings).toHaveBeenCalledWith({
      selection: { mode: 'category', category_id: PIZZA, size_id: SIZE_32, excluded_item_ids: [] },
    });
  });

  it('fragt nach mehreren Ausnahmen kurz hintereinander nur einmal für die letzte Auswahl', async () => {
    const api = comboApi(comboRead([]));
    renderOffers(api);
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    press(sheet, /^Ein Belag mehr/);
    await within(sheet).findByRole('button', { name: 'Extra Käse' });
    expect(api.comboToppings).toHaveBeenCalledTimes(1);
    search(sheet, 'Pizza');
    press(sheet, 'Ausnehmen: Nr. 10 · Pizza Rustica');
    press(sheet, 'Ausnehmen: Nr. 21 · Pizza Tonno');
    await waitFor(() => expect(api.comboToppings).toHaveBeenCalledTimes(2));
    expect(api.comboToppings).toHaveBeenLastCalledWith({
      selection: {
        mode: 'category',
        category_id: PIZZA,
        size_id: SIZE_32,
        excluded_item_ids: [dish('10'), dish('21')],
      },
    });
    await within(sheet).findByRole('button', { name: 'Extra Käse' });
    expect(api.comboToppings).toHaveBeenCalledTimes(2);
  });

  it('lässt einen Fehlschlag wiederholen: der Knopf bleibt mit „Wird geladen…“, danach geht der Fokus auf den ersten Chip', async () => {
    const api = comboApi(comboRead([]));
    const again = deferred<ComboToppingsResult>();
    api.comboToppings
      .mockResolvedValueOnce({ status: 'failed' })
      .mockReturnValueOnce(again.promise);
    renderOffers(api);
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    press(sheet, /^Ein Belag mehr/);
    pick(sheet, '32 cm');
    const retry = await within(sheet).findByRole('button', { name: 'Beläge erneut laden' });
    fireEvent.click(retry);
    const busy = within(sheet).getByRole('button', { name: /^Wird geladen…/ });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    again.settle(READY);
    const first = await within(sheet).findByRole('button', { name: 'Champignons' });
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it('sagt an, wenn auch das erneute Laden scheitert, und lässt es wieder zu', async () => {
    const api = comboApi(comboRead([]));
    api.comboToppings.mockResolvedValue({ status: 'failed' });
    renderOffers(api);
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Beläge erneut laden' }));
    await waitFor(() => expect(sheetSaid()).toBe('Die Beläge laden gerade nicht.'));
    expect(within(sheet).getByRole('button', { name: 'Beläge erneut laden' })).toBeTruthy();
    expect(api.comboToppings).toHaveBeenCalledTimes(2);
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
    renderOffers(api, { connection: 'degraded' });
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    fireEvent.click(partHead(sheet, 1));
    fireEvent.click(await within(sheet).findByRole('radio', { name: '28 cm' }));
    expect(text(sheet)).toContain(
      'Die Beläge dieser Gerichte laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.',
    );
    expect(text(sheet)).not.toContain('ohne Verbindung');
    expect(api.comboToppings).not.toHaveBeenCalled();
  });

  it('wartet ohne Verbindung und fragt, sobald sie zurück ist', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
    const { setConnection } = renderOffers(api, { connection: 'offline' });
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    fireEvent.click(partHead(sheet, 1));
    fireEvent.click(await within(sheet).findByRole('radio', { name: '28 cm' }));
    expect(text(sheet)).toContain('Die Beläge dieser Gerichte laden ohne Verbindung nicht.');
    expect(api.comboToppings).not.toHaveBeenCalled();
    setConnection('online');
    await within(sheet).findByRole('button', { name: 'Extra Käse' });
    expect(api.comboToppings).toHaveBeenCalledWith({
      selection: {
        mode: 'category',
        category_id: PIZZA,
        size_id: SIZE_28,
        excluded_item_ids: [dish('21')],
      },
    });
  });

  it('fragt nach einem Fehlschlag durch einen Netzabbruch bei Rückkehr der Verbindung neu', async () => {
    const api = comboApi(comboRead([]));
    api.comboToppings.mockResolvedValueOnce({ status: 'failed' }).mockResolvedValue(READY);
    const { setConnection } = renderOffers(api);
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    press(sheet, /^Ein Belag mehr/);
    pick(sheet, '32 cm');
    await within(sheet).findByRole('button', { name: 'Beläge erneut laden' });
    setConnection('offline');
    setConnection('online');
    await within(sheet).findByRole('button', { name: 'Extra Käse' });
    expect(api.comboToppings).toHaveBeenCalledTimes(2);
  });

  it('meldet ab, wenn die Sitzung beim Fragen nach den Belägen abgelaufen ist', async () => {
    const api = comboApi(comboRead([]));
    api.comboToppings.mockResolvedValue({ status: 'session_expired' });
    const { onSessionExpired } = renderOffers(api);
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
  });

  it('fragt nach einer neu geladenen Karte wieder, statt alte Beläge zu zeigen', async () => {
    const api = comboApi(comboRead([]));
    renderOffers(api);
    let sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    press(sheet, /^Ein Belag mehr/);
    await within(sheet).findByRole('button', { name: 'Extra Käse' });
    press(sheet, 'Zurück');
    sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    press(sheet, /^Ein Belag mehr/);
    await within(sheet).findByRole('button', { name: 'Extra Käse' });
    expect(api.comboToppings).toHaveBeenCalledTimes(2);
  });

  it('setzt den Fokus auf „Ein Belag mehr“, wenn die Chips mit dem letzten Belag verschwinden', async () => {
    renderOffers(comboApi(comboRead([])));
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    press(sheet, /^Ein Belag mehr/);
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Peperoni' }));
    press(sheet, /^Ein Belag weniger/);
    press(sheet, 'Peperoni');
    expect(within(sheet).queryByRole('button', { name: 'Peperoni' })).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('button', { name: /^Ein Belag mehr/ }),
      ),
    );
    expect(sheetSaid()).toContain('Peperoni abgewählt.');
  });
});

describe('OwnerOffers: Pause und Reihenfolge der Belag-Anfragen', () => {
  it('fragt erst nach der Pause, genau einmal, und nach einer Änderung erneut', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = comboApi(comboRead([]));
    renderOffers(api);
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOPPINGS_PAUSE_MS / 2);
    });
    expect(api.comboToppings).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOPPINGS_PAUSE_MS);
    });
    expect(api.comboToppings).toHaveBeenCalledTimes(1);
    pick(sheet, '28 cm');
    expect(api.comboToppings).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOPPINGS_PAUSE_MS + 50);
    });
    expect(api.comboToppings).toHaveBeenCalledTimes(2);
    expect(api.comboToppings).toHaveBeenLastCalledWith({
      selection: { mode: 'category', category_id: PIZZA, size_id: SIZE_28, excluded_item_ids: [] },
    });
  });

  it('lässt nur die neueste Antwort je Auswahl gelten, auch wenn eine ältere später kommt', async () => {
    const api = comboApi(comboRead([]));
    const first = deferred<ComboToppingsResult>();
    const second = deferred<ComboToppingsResult>();
    api.comboToppings.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderOffers(api);
    let sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    press(sheet, /^Ein Belag mehr/);
    await waitFor(() => expect(api.comboToppings).toHaveBeenCalledTimes(1));
    press(sheet, 'Zurück');
    // Das neue Blatt lädt die Karte neu; dieselbe Auswahl wird mit ihr neu gefragt.
    sheet = await openNewCombo();
    await pizzaPart(sheet);
    pick(sheet, '32 cm');
    press(sheet, /^Ein Belag mehr/);
    await waitFor(() => expect(api.comboToppings).toHaveBeenCalledTimes(2));
    second.settle(READY);
    await within(sheet).findByRole('button', { name: 'Extra Käse' });
    await act(async () => {
      first.settle({ status: 'failed' });
      await first.promise;
    });
    expect(within(sheet).getByRole('button', { name: 'Extra Käse' })).toBeTruthy();
    expect(within(sheet).queryByText('Die Beläge werden geladen…')).toBeNull();
    expect(within(sheet).queryByText('Die Beläge laden gerade nicht.')).toBeNull();
  });
});

describe('OwnerOffers: Überschriften im Bestandteil', () => {
  it('nennt die Gruppen im Bestandteil ohne eigene Überschrift unter „Bestandteile“', async () => {
    renderOffers(comboApi(comboRead([])));
    const sheet = await openNewCombo();
    await pizzaPart(sheet);
    const part = partHead(sheet, 1).closest('li');
    if (part === null) throw new Error('Bestandteil fehlt');
    expect(within(part).queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    expect(within(part).getByRole('radiogroup', { name: 'Was gehört dazu' })).toBeTruthy();
    expect(within(part).getByRole('radiogroup', { name: 'Kategorie' })).toBeTruthy();
    expect(screen.getByRole('dialog')).toBe(sheet);
  });
});

describe('OwnerOffers: Pfeil am Kopf eines Bestandteils', () => {
  it('zeigt am Kopf den Auf-/Zu-Pfeil des Abschnitts, nicht den eines Auswahlfelds', async () => {
    renderOffers(comboApi(comboRead([FAMILIENKOMBI_COMBO])));
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    const arrow = partHead(sheet, 1).querySelector('svg');
    expect(arrow?.getAttribute('class')).toBe('icon');
  });
});
