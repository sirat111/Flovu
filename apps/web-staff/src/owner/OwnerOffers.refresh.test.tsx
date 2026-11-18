import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GetOffersResult, OfferCommandOutcome } from '../api/owner-offers';
import {
  card,
  deferred,
  errorsOf,
  fakeApi,
  PIZZATAG,
  pressSwitchOff,
  READ,
  READ_PIZZATAG_OFF,
  readOf,
  renderOffers,
  said,
  SWITCH_OFF,
  text,
  toastText,
} from './owner-offers.test-support';

// Seite „Angebote“: Schalten und Laden im Zusammenspiel — Hinweise, die sich auf einen alten Stand beziehen, Sperren
// zwischen Schalten und „Erneut versuchen“, ein Angebot, das nach dem Neuladen fehlt, und das Verlassen der Seite.
// Erfundene Testdaten.

const OFF = { status: 'ok', offers: READ_PIZZATAG_OFF } as const;
const WITHOUT_PIZZATAG = readOf(READ.offers.filter((offer) => offer.id !== PIZZATAG));
const STALE_NOTE = 'Neu laden hat nicht geklappt';

afterEach(() => {
  vi.restoreAllMocks();
});

function staleNote(): HTMLElement {
  const note = screen.getByText(STALE_NOTE).closest('.note');
  if (!(note instanceof HTMLElement)) throw new Error('stale note missing');
  return note;
}

describe('OwnerOffers: Hinweise zu einem alten Stand', () => {
  it('nimmt „zeigt noch den alten“ weg, sobald der neue Stand von selbst geladen ist', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'failed' }, OFF);
    const { reconnect } = renderOffers(api);
    await pressSwitchOff();
    await screen.findByText(STALE_NOTE);
    const pizzatag = await card('Pizzatag (erfunden)');
    expect(errorsOf(pizzatag)).toEqual([
      'Pizzatag (erfunden) ist jetzt aus. Der neue Stand ließ sich nicht laden: Die Karte zeigt noch den alten.',
    ]);
    reconnect();
    await waitFor(() => expect(screen.queryByText(STALE_NOTE)).toBeNull());
    expect(await screen.findByRole('button', { name: /^Einschalten: Pizzatag/ })).toBeTruthy();
    expect(errorsOf(await card('Pizzatag (erfunden)'))).toEqual([]);
    // Was auf der Seite steht; die Live-Region behält nur die letzte Ansage, sie ist kein Hinweis.
    expect(screen.getByRole('main').textContent).not.toContain('zeigt noch den alten');
  });

  it('wechselt bei unklarem Ausgang und gescheitertem Neuladen auf „bitte prüfen“, sobald der Stand frisch ist', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'failed' }, OFF);
    api.setActive.mockResolvedValue({ status: 'unclear' });
    const { reconnect } = renderOffers(api);
    await pressSwitchOff();
    const stale =
      'Keine sichere Antwort, und der Stand ließ sich nicht neu laden. Bitte erneut laden und prüfen, ob das Angebot an oder aus ist.';
    await waitFor(() => expect(said()).toBe(stale));
    expect(errorsOf(await card('Pizzatag (erfunden)'))).toEqual([stale]);
    expect(screen.getByText(STALE_NOTE)).toBeTruthy();
    reconnect();
    await waitFor(() => expect(screen.queryByText(STALE_NOTE)).toBeNull());
    expect(errorsOf(await card('Pizzatag (erfunden)'))).toEqual([
      'Keine sichere Antwort. Der Stand ist neu geladen — bitte prüfen, ob das Angebot an oder aus ist.',
    ]);
  });
});

describe('OwnerOffers: Schalten und „Erneut versuchen“', () => {
  it('sperrt die Schalter mit eigenem Grund, solange „Erneut versuchen“ läuft', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'failed' });
    const { reconnect } = renderOffers(api);
    await card('Pizzatag (erfunden)');
    reconnect();
    await screen.findByText(STALE_NOTE);
    const later = deferred<GetOffersResult>();
    api.getOffers.mockReturnValueOnce(later.promise);
    fireEvent.click(within(staleNote()).getByRole('button', { name: 'Erneut versuchen' }));
    const toggle = await screen.findByRole('button', { name: /^Ausschalten: Pizzatag/ });
    await waitFor(() => expect(toggle.getAttribute('aria-disabled')).toBe('true'));
    expect(toggle.textContent).toContain('Wird gerade geladen.');
    fireEvent.click(toggle);
    expect(api.setActive).not.toHaveBeenCalled();
    expect(said()).toBe('Wird gerade geladen.');
    later.settle(OFF);
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: /^Einschalten: Pizzatag/ })
          .getAttribute('aria-disabled'),
      ).toBeNull(),
    );
  });

  it('sperrt „Erneut versuchen“ mit eigenem Grund, solange ein Schalten läuft', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'failed' });
    renderOffers(api);
    await pressSwitchOff();
    await screen.findByText(STALE_NOTE);
    const answer = deferred<OfferCommandOutcome>();
    api.setActive.mockReturnValueOnce(answer.promise);
    const toggle = screen.getByRole('button', { name: SWITCH_OFF });
    await waitFor(() => expect(toggle.getAttribute('aria-busy')).toBeNull());
    fireEvent.click(toggle);
    const retry = within(staleNote()).getByRole('button', { name: /^Erneut versuchen/ });
    await waitFor(() => expect(retry.getAttribute('aria-disabled')).toBe('true'));
    expect(retry.textContent).toContain('Wird gerade gespeichert.');
    const calls = api.getOffers.mock.calls.length;
    fireEvent.click(retry);
    expect(api.getOffers).toHaveBeenCalledTimes(calls);
    expect(said()).toBe('Wird gerade gespeichert.');
    answer.settle({ status: 'ok', changed: true });
    await waitFor(() => expect(toggle.getAttribute('aria-busy')).toBeNull());
  });

  it('schließt einen Versuch ab, wenn während des Wartens die Verbindung zurückkommt und neu lädt', async () => {
    const api = fakeApi({ status: 'failed' }, { status: 'ok', offers: READ });
    const { reconnect } = renderOffers(api);
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    const later = deferred<GetOffersResult>();
    api.getOffers.mockReturnValueOnce(later.promise);
    fireEvent.click(retry);
    await waitFor(() => expect(retry.textContent).toContain('Wird geladen…'));
    reconnect();
    const list = await screen.findByRole('heading', { level: 2, name: 'Tagespreise · 4' });
    later.settle({ status: 'failed' });
    await waitFor(() => expect(document.activeElement).toBe(list));
    expect(said()).not.toBe('Die Angebote laden gerade nicht.');
    expect(screen.queryByRole('button', { name: /Erneut versuchen|Wird geladen/ })).toBeNull();
  });
});

describe('OwnerOffers: Angebot fehlt nach dem Neuladen', () => {
  it('meldet einen Erfolg oben und setzt den Fokus auf den Seitentitel, wenn das Angebot nicht mehr in der Liste steht', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, WITHOUT_PIZZATAG);
    renderOffers(api);
    await pressSwitchOff();
    const message =
      'Pizzatag (erfunden) ist jetzt aus. In der neu geladenen Liste steht es nicht mehr.';
    await waitFor(() => expect(said()).toBe(message));
    expect(screen.queryByRole('heading', { level: 3, name: 'Pizzatag (erfunden)' })).toBeNull();
    expect(text(document.querySelector('.notes .note--error'))).toBe(message);
    expect(toastText()).toBe('');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 1, name: 'Angebote' }),
      ),
    );
  });

  it.each([
    [{ status: 'forbidden' } as const, 'Das darf nur der Inhaber.'],
    [{ status: 'unclear' } as const, 'Keine sichere Antwort.'],
    [{ status: 'invalid', paths: [] } as const, 'Das ließ sich so nicht schalten.'],
    [
      { status: 'rate_limited', retryAfterSeconds: 30 } as const,
      'Gerade zu viele Änderungen. In 30 Sekunden noch einmal versuchen.',
    ],
  ])('zeigt bei %j den Hinweis oben statt an der fehlenden Karte', async (outcome, base) => {
    const api = fakeApi({ status: 'ok', offers: READ }, WITHOUT_PIZZATAG);
    api.setActive.mockResolvedValue(outcome);
    renderOffers(api);
    await pressSwitchOff();
    const message = `Pizzatag (erfunden): ${base} In der neu geladenen Liste steht es nicht mehr.`;
    await waitFor(() => expect(said()).toBe(message));
    expect(text(document.querySelector('.notes .note--error'))).toBe(message);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 1, name: 'Angebote' }),
      ),
    );
  });
});

describe('OwnerOffers: Sitzung und Verlassen', () => {
  it('führt zur Anmeldung, wenn das Neuladen nach dem Schalten eine abgelaufene Sitzung findet, ohne Erfolg zu melden', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'session_expired' });
    const { onSessionExpired } = renderOffers(api);
    const button = await pressSwitchOff();
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBeNull());
    expect(said()).toBe('');
    expect(toastText()).toBe('');
    expect(document.querySelectorAll('.note--error')).toHaveLength(0);
    expect(api.setActive).toHaveBeenCalledTimes(1);
  });

  it('lädt nach dem Verlassen der Seite nicht mehr neu und warnt nicht', async () => {
    const errors = vi.spyOn(console, 'error');
    const api = fakeApi();
    const answer = deferred<OfferCommandOutcome>();
    api.setActive.mockReturnValue(answer.promise);
    const { unmount } = renderOffers(api);
    await pressSwitchOff();
    await waitFor(() => expect(api.setActive).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => {
      answer.settle({ status: 'ok', changed: true });
      await answer.promise;
    });
    expect(api.getOffers).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
  });
});
