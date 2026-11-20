import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GetOffersResult, OfferCommandOutcome } from '../api/owner-offers';
import { recordLiveTexts } from '../../test/live-regions';
import { TOAST_MS } from '../orders/Toast';
import {
  card,
  deferred,
  errorsOf,
  fakeApi,
  PIZZATAG,
  pressSwitchOff,
  READ,
  READ_PIZZATAG_OFF,
  renderOffers,
  said,
  SCHNITZELTAG,
  stateOf,
  SWITCH_OFF,
  text,
  toastText,
} from './owner-offers.test-support';

// An und aus an der Karte der Seite „Angebote“: nur online, eins zur Zeit, danach immer neu laden. Erfolg erst mit dem
// neuen Stand des Servers; was eine Handlung verlangt, bleibt als Hinweis stehen. Erfundene Testdaten.

const OFF = READ_PIZZATAG_OFF;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('OwnerOffers: an und aus', () => {
  it('schaltet aus, lädt neu, sagt es an und lässt den Fokus auf dem Knopf mit neuer Beschriftung', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'ok', offers: OFF });
    renderOffers(api);
    await pressSwitchOff();
    await waitFor(() => expect(api.setActive).toHaveBeenCalledWith(PIZZATAG, false));
    const again = await screen.findByRole('button', { name: 'Einschalten: Pizzatag (erfunden)' });
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    expect(stateOf(await card('Pizzatag (erfunden)'))).toBe('aus');
    expect(screen.getByText(/^1 von 4 an\./)).toBeTruthy();
    expect(said()).toBe('Pizzatag (erfunden) ist jetzt aus. Gilt ab der nächsten Bestellung.');
    expect(toastText()).toBe('Pizzatag (erfunden) ist jetzt aus. Gilt ab der nächsten Bestellung.');
    await waitFor(() => expect(document.activeElement).toBe(again));
  });

  it('schaltet ein und sagt es an', async () => {
    const api = fakeApi();
    renderOffers(api);
    await card('Schnitzeltag (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Einschalten: Schnitzeltag (erfunden)' }));
    await waitFor(() => expect(api.setActive).toHaveBeenCalledWith(SCHNITZELTAG, true));
    await waitFor(() =>
      expect(said()).toBe('Schnitzeltag (erfunden) ist jetzt an. Gilt ab der nächsten Bestellung.'),
    );
  });

  it('zeigt am gedrückten Knopf „Wird gespeichert…“, sperrt die übrigen mit Grund und nimmt keinen zweiten Tipp an', async () => {
    const api = fakeApi();
    const answer = deferred<OfferCommandOutcome>();
    api.setActive.mockReturnValue(answer.promise);
    renderOffers(api);
    const button = await pressSwitchOff();
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
    expect(button.textContent).toContain('Wird gespeichert…');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const other = screen.getByRole('button', { name: /^Ausschalten: Nudeltag \(erfunden\)/ });
    expect(other.getAttribute('aria-disabled')).toBe('true');
    expect(other.textContent).toContain('Wird gerade gespeichert.');
    fireEvent.click(other);
    fireEvent.click(button);
    expect(api.setActive).toHaveBeenCalledTimes(1);
    expect(said()).toBe('Wird gerade gespeichert.');
    answer.settle({ status: 'ok', changed: true });
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBeNull());
  });

  it('hält den Knopf gesperrt, bis der neue Stand da ist, und meldet den Erfolg erst damit', async () => {
    const api = fakeApi();
    const fresh = deferred<GetOffersResult>();
    renderOffers(api);
    const pizzatag = await card('Pizzatag (erfunden)');
    api.getOffers.mockReturnValueOnce(fresh.promise);
    const button = await pressSwitchOff();
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toContain('Wird gespeichert…');
    expect(said()).toBe('');
    expect(toastText()).toBe('');
    fireEvent.click(button);
    expect(api.setActive).toHaveBeenCalledTimes(1);
    expect(said()).toBe('Wird gerade gespeichert.');
    expect(stateOf(pizzatag)).toBe('an');
    fresh.settle({ status: 'ok', offers: OFF });
    await waitFor(() => expect(stateOf(pizzatag)).toBe('aus'));
    expect(said()).toBe('Pizzatag (erfunden) ist jetzt aus. Gilt ab der nächsten Bestellung.');
    expect(button.getAttribute('aria-busy')).toBeNull();
  });

  it('meldet sichtbar und bleibend, wenn nach dem Schalten das Neuladen scheitert, und lädt auf Wunsch erneut', async () => {
    const api = fakeApi(
      { status: 'ok', offers: READ },
      { status: 'failed' },
      { status: 'ok', offers: OFF },
    );
    renderOffers(api);
    await pressSwitchOff();
    const stale = (await screen.findByText('Neu laden hat nicht geklappt')).closest('.note');
    expect(text(stale)).toContain('Angezeigt ist der Stand von 12:00.');
    const pizzatag = await card('Pizzatag (erfunden)');
    expect(errorsOf(pizzatag)).toEqual([
      'Pizzatag (erfunden) ist jetzt aus. Der neue Stand ließ sich nicht laden: Die Karte zeigt noch den alten.',
    ]);
    expect(toastText()).toBe('');
    fireEvent.click(within(stale as HTMLElement).getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(stateOf(pizzatag)).toBe('aus'));
    expect(screen.queryByText('Neu laden hat nicht geklappt')).toBeNull();
    expect(errorsOf(pizzatag)).toEqual([]);
  });

  it('lädt neu und sagt ehrlich, wenn es das Angebot nicht mehr gibt', async () => {
    const withoutPizzatag = { ...READ, offers: READ.offers.filter((o) => o.id !== PIZZATAG) };
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'ok', offers: withoutPizzatag });
    api.setActive.mockResolvedValue({ status: 'not_found' });
    renderOffers(api);
    await pressSwitchOff();
    await waitFor(() =>
      expect(said()).toBe('Dieses Angebot gibt es nicht mehr. Die Liste ist neu geladen.'),
    );
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 3, name: 'Pizzatag (erfunden)' })).toBeNull(),
    );
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    expect(text(document.querySelector('.notes .note--error'))).toBe(
      'Dieses Angebot gibt es nicht mehr. Die Liste ist neu geladen.',
    );
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Angebote' }),
    );
  });

  it('sagt bei unklarem Ausgang nicht, dass noch einmal Schalten nichts schadet, und zeigt den Stand des Servers', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'ok', offers: OFF });
    api.setActive.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    await pressSwitchOff();
    const message =
      'Keine sichere Antwort. Der Stand ist neu geladen — bitte prüfen, ob das Angebot an oder aus ist.';
    await waitFor(() => expect(said()).toBe(message));
    const pizzatag = await card('Pizzatag (erfunden)');
    expect(stateOf(pizzatag)).toBe('aus');
    expect(within(pizzatag).getByRole('button', { name: /^Einschalten/ })).toBeTruthy();
    expect(errorsOf(pizzatag)).toEqual([message]);
    expect(document.body.textContent).not.toContain('schadet nicht');
  });

  it.each([
    [{ status: 'forbidden' } as const, 'Das darf nur der Inhaber.'],
    [
      { status: 'rate_limited', retryAfterSeconds: 30 } as const,
      'Gerade zu viele Änderungen. In 30 Sekunden noch einmal versuchen.',
    ],
    [
      { status: 'invalid', paths: [] } as const,
      'Das ließ sich so nicht schalten. Der Stand ist neu geladen.',
    ],
  ])(
    'lässt bei %j den Hinweis an der Karte stehen, bis zur nächsten Handlung',
    async (outcome, message) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const api = fakeApi();
      api.setActive.mockResolvedValueOnce(outcome);
      renderOffers(api);
      await pressSwitchOff();
      await waitFor(() => expect(said()).toBe(message));
      await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
      const pizzatag = await card('Pizzatag (erfunden)');
      expect(errorsOf(pizzatag)).toEqual([message]);
      expect(toastText()).toBe('');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TOAST_MS + 1000);
      });
      expect(errorsOf(pizzatag)).toEqual([message]);
      fireEvent.click(within(pizzatag).getByRole('button', { name: SWITCH_OFF }));
      await waitFor(() => expect(errorsOf(pizzatag)).toEqual([]));
    },
  );

  it('sagt denselben Fehler beim zweiten Mal wieder an', async () => {
    const api = fakeApi();
    api.setActive.mockResolvedValue({ status: 'rate_limited', retryAfterSeconds: 30 });
    renderOffers(api);
    const live = recordLiveTexts();
    await pressSwitchOff();
    const message = 'Gerade zu viele Änderungen. In 30 Sekunden noch einmal versuchen.';
    await waitFor(() => expect(live().filter((t) => t === message)).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: SWITCH_OFF }).getAttribute('aria-busy')).toBeNull(),
    );
    fireEvent.click(screen.getByRole('button', { name: SWITCH_OFF }));
    await waitFor(() => expect(live().filter((t) => t === message)).toHaveLength(2));
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung, ohne noch einmal zu laden', async () => {
    const api = fakeApi();
    api.setActive.mockResolvedValue({ status: 'session_expired' });
    const { onSessionExpired } = renderOffers(api);
    await pressSwitchOff();
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.getOffers).toHaveBeenCalledTimes(1);
  });

  it('sagt ehrlich, wenn das Angebot schon in dem Zustand war, ohne „Gilt ab der nächsten Bestellung“', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'ok', offers: OFF });
    api.setActive.mockResolvedValue({ status: 'ok', changed: false });
    renderOffers(api);
    await pressSwitchOff();
    await waitFor(() => expect(said()).toBe('Pizzatag (erfunden) war schon aus.'));
    expect(toastText()).toBe('Pizzatag (erfunden) war schon aus.');
    expect(document.body.textContent).not.toContain('Gilt ab der nächsten Bestellung');
    const again = screen.getByRole('button', { name: 'Einschalten: Pizzatag (erfunden)' });
    await waitFor(() => expect(document.activeElement).toBe(again));
  });

  it('ersetzt die Meldung unten durch den Grund eines gesperrten Knopfs und lässt ihn seine Zeit stehen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'ok', offers: OFF });
    const { setConnection } = renderOffers(api);
    await pressSwitchOff();
    const success = 'Pizzatag (erfunden) ist jetzt aus. Gilt ab der nächsten Bestellung.';
    await waitFor(() => expect(toastText()).toBe(success));
    setConnection('offline');
    fireEvent.click(screen.getByRole('button', { name: /^Einschalten: Pizzatag \(erfunden\)/ }));
    expect(said()).toBe('Keine Verbindung: Ändern geht erst wieder mit Verbindung.');
    expect(toastText()).toBe('Keine Verbindung: Ändern geht erst wieder mit Verbindung.');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOAST_MS + 1000);
    });
    expect(toastText()).toBe('');
    expect(said()).toBe('Keine Verbindung: Ändern geht erst wieder mit Verbindung.');
  });

  it('rollt den fokussierten Knopf über die Meldung unten, wenn sie erscheint', async () => {
    const scrolled: Element[] = [];
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: function (this: HTMLElement) {
        scrolled.push(this);
      },
    });
    try {
      const api = fakeApi({ status: 'ok', offers: READ }, { status: 'ok', offers: OFF });
      renderOffers(api);
      const button = await pressSwitchOff();
      await waitFor(() => expect(toastText()).not.toBe(''));
      await waitFor(() => expect(scrolled).toContain(button));
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  });
});

describe('OwnerOffers: offline', () => {
  it('lässt die Angebote sehen, nennt den Stand und sperrt Schalten sichtbar mit Grund', async () => {
    const api = fakeApi();
    renderOffers(api, { connection: 'offline' });
    await card('Pizzatag (erfunden)');
    const note = screen.getByText('Keine Verbindung').closest('.note');
    expect(text(note)).toContain(
      'Angezeigt ist der Stand von 12:00. Ändern geht erst wieder mit Verbindung.',
    );
    const button = screen.getByRole('button', { name: /^Ausschalten: Pizzatag \(erfunden\)/ });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.textContent).toContain(
      'Keine Verbindung: Ändern geht erst wieder mit Verbindung.',
    );
    fireEvent.click(button);
    expect(api.setActive).not.toHaveBeenCalled();
    expect(said()).toBe('Keine Verbindung: Ändern geht erst wieder mit Verbindung.');
  });

  it('sperrt bei gestörtem Server mit eigenem Grund', async () => {
    const api = fakeApi();
    renderOffers(api, { connection: 'degraded' });
    await card('Pizzatag (erfunden)');
    const button = screen.getByRole('button', { name: /^Ausschalten: Pizzatag \(erfunden\)/ });
    expect(button.textContent).toContain(
      'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.',
    );
    fireEvent.click(button);
    expect(api.setActive).not.toHaveBeenCalled();
  });
});
