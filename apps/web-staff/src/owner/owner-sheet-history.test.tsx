import {
  act,
  configure,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { goBack, historySettled } from '../../test/history-settle';
import {
  openArchiveAsk,
  openCategories,
  openItem,
  openNewItem,
} from './owner-menu-access.test-support';
import { COLA_NAME, FUNGHI_NAME } from './owner-menu-data.test-support';
import {
  mountOwnerArea,
  ownerApis,
  pressEscape,
  renderOwnerArea,
  tapBeside,
  ZONE_NAME,
  zonesApi,
} from './owner-area.test-support';
import { useOwnerSheetHistory } from './owner-sheet-history';
import { answer, question } from './unsaved-question.test-support';

// Zurück-Taste im Inhaber-Bereich: Solange ein Blatt offen ist, gilt sie ihm. Danach verhält sie sich, als wäre es nie
// offen gewesen.

const named = (name: string | RegExp) => screen.queryByRole('dialog', { name });

async function openZone(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${ZONE_NAME}` }));
  const sheet = await screen.findByRole('dialog', { name: ZONE_NAME });
  await historySettled();
  return sheet;
}

function setPostalCode(sheet: HTMLElement, value: string): HTMLInputElement {
  const input = within(sheet).getByLabelText('PLZ');
  if (!(input instanceof HTMLInputElement)) throw new Error('kein Feld');
  input.focus();
  fireEvent.change(input, { target: { value } });
  return input;
}

const closeButton = (sheet: HTMLElement) => within(sheet).getByRole('button', { name: 'Zurück' });

// Mehrere Schritte auf einmal, wie Chrome sie macht, wenn es Einträge überspringt.
async function jumpBack(steps: number): Promise<void> {
  await act(async () => {
    window.history.go(-steps);
    await Promise.resolve();
  });
  await historySettled();
}

describe('Zurück-Taste ohne offenes Blatt', () => {
  it('verlässt den Bereich wie bisher', async () => {
    const { onLeave } = renderOwnerArea('zones');
    await screen.findByRole('button', { name: `Bearbeiten: ${ZONE_NAME}` });
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('braucht nach einem per Knopf geschlossenen Blatt keinen Schritt mehr als vorher', async () => {
    const { onLeave, path } = renderOwnerArea('zones');
    const sheet = await openZone();
    fireEvent.click(closeButton(sheet));
    await historySettled();
    expect(named(ZONE_NAME)).toBeNull();
    expect(window.location.pathname).toBe(path);
    expect(onLeave).not.toHaveBeenCalled();
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('braucht auch nach „Verwerfen“ keinen Schritt mehr', async () => {
    const { onLeave } = renderOwnerArea('zones');
    setPostalCode(await openZone(), '99902');
    await goBack();
    answer('Verwerfen');
    await historySettled();
    expect(onLeave).not.toHaveBeenCalled();
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('Zurück-Taste im Blatt', () => {
  it('heißt auf der Rückfrage „Weiter bearbeiten“', async () => {
    const { onLeave, path } = renderOwnerArea('zones');
    const sheet = await openZone();
    const input = setPostalCode(sheet, '99902');
    await goBack();
    expect(question()).not.toBeNull();
    await goBack();
    expect(question()).toBeNull();
    expect(input.value).toBe('99902');
    expect(document.activeElement).toBe(input);
    expect(window.location.pathname).toBe(path);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('verliert auch bei zweimal schnell Zurück nichts', async () => {
    const { onLeave, path } = renderOwnerArea('zones');
    const input = setPostalCode(await openZone(), '99902');
    await act(async () => {
      window.history.back();
      window.history.back();
      await Promise.resolve();
    });
    await historySettled();
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe('99902');
    expect(window.location.pathname).toBe(path);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('bleibt auf der Seite, wenn der Browser ihren Eintrag überspringt', async () => {
    const { onLeave, path } = renderOwnerArea('zones');
    const input = setPostalCode(await openZone(), '99902');
    await jumpBack(2);
    expect(question()).not.toBeNull();
    expect(window.location.pathname).toBe(path);
    expect(onLeave).not.toHaveBeenCalled();
    answer('Weiter bearbeiten');
    expect(input.value).toBe('99902');
    fireEvent.click(closeButton(screen.getByRole('dialog')));
    answer('Verwerfen');
    await historySettled();
    expect(window.location.pathname).toBe(path);
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('schließt eine Rückfrage ohne Eingabe zuerst, dann das Blatt darunter', async () => {
    const { onLeave, path } = renderOwnerArea('menu');
    await openArchiveAsk();
    await historySettled();
    await goBack();
    expect(named(`${COLA_NAME} von der Karte nehmen?`)).toBeNull();
    expect(named(COLA_NAME)).not.toBeNull();
    await goBack();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.pathname).toBe(path);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('verlässt „Zone entfernen?“ ins Formular und behält dort Getipptes', async () => {
    renderOwnerArea('zones');
    const sheet = await openZone();
    setPostalCode(sheet, '99902');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zone entfernen' }));
    expect(named(`${ZONE_NAME} entfernen?`)).not.toBeNull();
    await goBack();
    expect(question()).toBeNull();
    const input = within(sheet).getByLabelText('PLZ');
    expect(input instanceof HTMLInputElement && input.value).toBe('99902');
  });

  it('bleibt bei Seite und Blatt, wenn erst ein zweites Blatt offen ist', async () => {
    const { onLeave } = renderOwnerArea('menu');
    await openCategories();
    fireEvent.click(closeButton(screen.getByRole('dialog')));
    await openNewItem();
    await historySettled();
    await goBack();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('Seitenwechsel', () => {
  it('direkt nach dem Schließen eines Blatts: Zurück führt auf die Seite davor', async () => {
    const { onLeave, path } = renderOwnerArea('zones');
    const sheet = await openZone();
    fireEvent.click(closeButton(sheet));
    fireEvent.click(screen.getByRole('link', { name: 'Speisekarte' }));
    await historySettled();
    expect(window.location.pathname).not.toBe(path);

    await goBack();

    expect(window.location.pathname).toBe(path);
    expect(await screen.findByRole('button', { name: `Bearbeiten: ${ZONE_NAME}` })).toBeTruthy();
    expect(onLeave).not.toHaveBeenCalled();
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('bei offenem Blatt tritt die Seite an die Stelle seines Eintrags', async () => {
    window.history.pushState(null, '', '/inhaber/davor');
    const { result } = renderHook(() => useOwnerSheetHistory('start', () => '/inhaber/davor'));
    const close: { current: () => void } = { current: () => undefined };
    act(() => {
      close.current = result.current.sheets.open(() => undefined);
    });
    await historySettled();
    const entries = window.history.length;

    act(() => {
      result.current.showPage('/inhaber/danach');
      close.current();
    });
    await historySettled();

    expect(window.location.pathname).toBe('/inhaber/danach');
    expect(window.history.length).toBe(entries);
    await goBack();
    expect(window.location.pathname).toBe('/inhaber/davor');
  });
});

describe('Neuladen mit offenem Blatt', () => {
  it('landet auf der Seite, und Zurück verlässt sie mit einem Schritt', async () => {
    const first = renderOwnerArea('zones');
    await openZone();
    const reloaded: unknown = window.history.state;
    first.unmount();
    await historySettled();
    window.history.pushState(reloaded, '', first.path);

    const { onLeave, path } = mountOwnerArea('zones');
    await screen.findByRole('button', { name: `Bearbeiten: ${ZONE_NAME}` });
    await historySettled();
    expect(window.location.pathname).toBe(path);
    expect(onLeave).not.toHaveBeenCalled();
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('Während gespeichert wird', () => {
  it('schließt das Blatt wie bisher ohne Frage', async () => {
    const pending = new Promise<never>(() => undefined);
    renderOwnerArea('zones', ownerApis({ zonesApi: zonesApi({ updateZone: () => pending }) }));
    const sheet = await openZone();
    setPostalCode(sheet, '99902');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    await within(sheet).findByText('Wird gerade gespeichert.');
    tapBeside();
    expect(question()).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await historySettled();
  });

  it('schließt es nach dem Speichern von selbst, ohne Frage und ohne Verlaufsrest', async () => {
    const { onLeave, path } = renderOwnerArea('zones');
    const sheet = await openZone();
    setPostalCode(sheet, '99902');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettled();
    expect(window.location.pathname).toBe(path);
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('Ein App-Update', () => {
  it('wartet, solange im Blatt etwas Ungespeichertes steht', async () => {
    const { holds } = renderOwnerArea('menu');
    const sheet = await openItem(FUNGHI_NAME);
    await historySettled();
    expect(holds.isHeld()).toBe(false);
    fireEvent.change(within(sheet).getByLabelText('Groß in €'), { target: { value: '12,90' } });
    expect(holds.isHeld()).toBe(true);
    pressEscape();
    answer('Verwerfen');
    expect(holds.isHeld()).toBe(false);
    await historySettled();
  });
});

describe('Im StrictMode', () => {
  afterEach(() => configure({ reactStrictMode: false }));

  it('legt je Blatt nur einen Eintrag an', async () => {
    configure({ reactStrictMode: true });
    const { onLeave } = renderOwnerArea('zones');
    await openZone();
    await goBack();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    await goBack();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});
