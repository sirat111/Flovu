import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordLiveTexts } from '../../test/live-regions';
import type { OfferCommandOutcome, UpdateOfferOutcome } from '../api/owner-offers';
import { defaultWait } from './use-offer-send';
import {
  deferred,
  fakeApi,
  openEdit,
  PIZZATAG,
  press,
  renderOffers,
  sheetSaid,
  type,
  type Wait,
  asInput,
} from './owner-offers.test-support';

// Eine laufende Sendung gehört zu ihrem Blatt: Schließen, Wechsel und Eingaben sind gesperrt, bis die Antwort da ist;
// Speichern, Entfernen und Schalten sperren sich gegenseitig. Beim Aushängen bricht die Wiederholschleife ab. Erfundene
// Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const PIZZATAG_NAME = 'Pizzatag (erfunden)';
const BUSY = 'Wird gerade gespeichert.';

async function savingPizzatag() {
  const api = fakeApi();
  const answer = deferred<UpdateOfferOutcome>();
  api.update.mockReturnValue(answer.promise);
  const view = renderOffers(api);
  const sheet = await openEdit(PIZZATAG_NAME);
  type(sheet, 'Preis je Gericht in €', '5,50');
  press(sheet, 'Speichern');
  await within(sheet).findByRole('button', { name: /^Wird gespeichert/ });
  return { api, sheet, answer, ...view };
}

describe('OwnerOffers: Blatt während des Speicherns', () => {
  it('lässt sich weder mit „Zurück“ noch mit Escape oder dem Schleier schließen und nennt den Grund', async () => {
    const { sheet, answer } = await savingPizzatag();
    press(sheet, 'Zurück');
    await waitFor(() => expect(sheetSaid()).toBe(BUSY));
    expect(screen.getByRole('dialog')).toBe(sheet);
    fireEvent.keyDown(within(sheet).getByLabelText('Name'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBe(sheet);
    const scrim = document.querySelector('.scrim');
    if (scrim === null) throw new Error('scrim missing');
    fireEvent.click(scrim);
    expect(screen.getByRole('dialog')).toBe(sheet);
    answer.settle({ status: 'ok', changed: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('hält die Eingaben fest, fokussierbar und mit Grund, bis die Antwort da ist', async () => {
    const { sheet, answer } = await savingPizzatag();
    const name = asInput(within(sheet).getByLabelText('Name'));
    expect(name.readOnly).toBe(true);
    const described = (name.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '');
    expect(described).toContain(BUSY);
    const tuesday = press(sheet, 'Dienstag');
    expect(tuesday.getAttribute('aria-pressed')).toBe('false');
    await waitFor(() => expect(sheetSaid()).toBe(BUSY));
    answer.settle({ status: 'unclear' });
    await waitFor(() => expect(name.readOnly).toBe(false));
  });

  it('sperrt Speichern, solange der Schalter im Blatt schaltet', async () => {
    const api = fakeApi();
    const switched = deferred<OfferCommandOutcome>();
    api.setActive.mockReturnValue(switched.promise);
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Ausschalten');
    await waitFor(() => expect(api.setActive).toHaveBeenCalledWith(PIZZATAG, false));
    press(sheet, /^Speichern/);
    await waitFor(() => expect(sheetSaid()).toBe(BUSY));
    expect(api.update).not.toHaveBeenCalled();
    switched.settle({ status: 'ok', changed: true });
    await waitFor(() =>
      expect(
        within(sheet)
          .getByRole('button', { name: /^Speichern/ })
          .getAttribute('aria-disabled'),
      ).toBeNull(),
    );
  });

  it('sperrt den Schalter im Blatt, solange gespeichert wird', async () => {
    const { api, sheet, answer } = await savingPizzatag();
    press(sheet, /^Ausschalten/);
    await waitFor(() => expect(sheetSaid()).toBe(BUSY));
    expect(api.setActive).not.toHaveBeenCalled();
    answer.settle({ status: 'ok', changed: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('OwnerOffers: Warten auf eine Wiederholung', () => {
  it('sagt einmal an, dass gewartet wird', async () => {
    const api = fakeApi();
    api.update
      .mockResolvedValueOnce({ status: 'in_progress', retryAfterSeconds: 1 })
      .mockResolvedValueOnce({ status: 'in_progress', retryAfterSeconds: 1 })
      .mockResolvedValueOnce({ status: 'ok', changed: true });
    const first = deferred<undefined>();
    const second = deferred<undefined>();
    const wait = vi
      .fn<Wait>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    renderOffers(api, { wait });
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    const live = recordLiveTexts();
    press(sheet, 'Speichern');
    const waiting = 'Der Server arbeitet noch daran. Es wird kurz gewartet.';
    await waitFor(() => expect(sheetSaid()).toBe(waiting));
    first.settle(undefined);
    await waitFor(() => expect(wait).toHaveBeenCalledTimes(2));
    second.settle(undefined);
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(3));
    expect(live().filter((said) => said === waiting)).toHaveLength(1);
  });

  it('bricht beim Aushängen der Seite ab: keine weitere Anfrage, die Wartezeit ist abgebrochen', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue({ status: 'in_progress', retryAfterSeconds: 5 });
    const pause = deferred<undefined>();
    const wait = vi.fn<Wait>(() => pause.promise);
    const { unmount } = renderOffers(api, { wait });
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(wait).toHaveBeenCalledTimes(1));
    const signal = wait.mock.calls[0]?.[1];
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      pause.settle(undefined);
      await Promise.resolve();
    });
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.getOffers).toHaveBeenCalledTimes(1);
  });

  it('räumt die Wartezeit ab, sobald abgebrochen wird', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const waited = defaultWait(5000, controller.signal);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await waited;
    expect(vi.getTimerCount()).toBe(0);
  });
});
