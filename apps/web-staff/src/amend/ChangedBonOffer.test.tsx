import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestChangedBonBody } from '@fluvo/schemas';
import type { ChangedBonOutcome, OrderChangedBonApi } from '../api/order-changed-bon';
import { CHANGED_BON_OFFER, ChangedBonOffer, printingText } from './ChangedBonOffer';

// Das Angebot „Geänderten Bon drucken“ als Baustein (FA-11): Während der Anfrage ist auch „Zettel von Hand ergänzen“
// gesperrt und ein Fortschritt steht da; „Fertig“ nennt das Ergebnis; ein wartender Bon und gar keiner haben je einen
// eigenen Satz; die Wartezeit des Servers gilt. Erfundene Testdaten.

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000874';

function offerApi(answers: readonly (ChangedBonOutcome | 'hold')[]) {
  const queue = [...answers];
  const settles: ((outcome: ChangedBonOutcome) => void)[] = [];
  const requestChangedBon = vi.fn((_id: string, _body: RequestChangedBonBody) => {
    const next = queue.shift() ?? { status: 'requested' };
    if (next !== 'hold') return Promise.resolve(next);
    return new Promise<ChangedBonOutcome>((resolve) => settles.push(resolve));
  });
  const api: OrderChangedBonApi = {
    requestChangedBon,
    recordReprintDecision: async () => ({ status: 'recorded' }),
  };
  return { api, requestChangedBon, settle: (o: ChangedBonOutcome) => settles.shift()?.(o) };
}

function show(api: OrderChangedBonApi, strict = false) {
  const onDone = vi.fn();
  const offer = (
    <ChangedBonOffer
      api={api}
      orderId={ORDER_ID}
      revision={2}
      orderType="delivery"
      onDone={onDone}
      onSessionExpired={() => undefined}
    />
  );
  const { container } = render(strict ? <StrictMode>{offer}</StrictMode> : offer);
  return { onDone, container };
}

const PRINT = 'Geänderten Bon drucken';
const BY_HAND = 'Zettel von Hand ergänzen';

describe('ChangedBonOffer', () => {
  it('while asking: busy with a progress text, and „Zettel von Hand ergänzen“ is locked too', async () => {
    const offer = offerApi(['hold']);
    const { onDone, container } = show(offer.api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.textContent).toContain('Wird angefordert …');
    const byHand = screen.getByRole('button', { name: BY_HAND });
    expect(byHand.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(byHand);
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => offer.settle({ status: 'requested' }));
  });

  it('„Fertig“ is not described by the result: the status region says it already, once', async () => {
    show(offerApi([{ status: 'requested' }]).api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    const finish = await screen.findByRole('button', { name: 'Fertig' });
    expect(screen.getByRole('status').textContent).toContain('Geänderter Bon ist angefordert');
    const described = document.getElementById(finish.getAttribute('aria-describedby') ?? '');
    expect(described?.closest('[role="status"]') ?? null).toBeNull();
  });

  it('a waiting bon: it prints with the new revision', async () => {
    show(offerApi([{ status: 'refused', error: 'bon_waiting' }]).api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    expect(
      await screen.findByText('Der Bon ist noch nicht gedruckt. Er druckt mit der neuen Fassung.'),
    ).toBeTruthy();
  });

  it('not acknowledged yet: it names the step that is missing', async () => {
    const { container } = show(offerApi([{ status: 'refused', error: 'not_acknowledged' }]).api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    await screen.findByRole('button', { name: 'Fertig' });
    expect(container.textContent).toContain(
      'Noch nicht quittiert. Erst in der Übersicht quittieren, dann lässt sich der Bon unter „Heute“ neu drucken.',
    );
  });

  it('nothing printed and nothing waiting: a sentence that promises no print', async () => {
    const { container } = show(offerApi([{ status: 'refused', error: 'nothing_printed' }]).api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    await screen.findByRole('button', { name: 'Fertig' });
    expect(container.textContent).toContain(
      'Es liegt kein Bon in der Küche, und es wartet auch keiner: den Zettel in der Küche von Hand ergänzen.',
    );
    expect(container.textContent).not.toContain('druckt mit der neuen Fassung');
  });

  it('an order that has ended meanwhile: says so and promises no print', async () => {
    const { container } = show(offerApi([{ status: 'refused', error: 'order_ended' }]).api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    await screen.findByRole('button', { name: 'Fertig' });
    expect(container.textContent).toContain(
      'Die Bestellung ist inzwischen abgeschlossen. Ein geänderter Bon wird nicht mehr gedruckt.',
    );
    expect(screen.queryByRole('button', { name: PRINT })).toBeNull();
  });

  it('honours the wait the server names before another try', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const offer = offerApi([{ status: 'in_progress', retryAfterSeconds: 3 }]);
    show(offer.api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));
    await screen.findByText(/Keine sichere Antwort/);
    expect(screen.getByRole('button', { name: PRINT }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: PRINT }));
    expect(offer.requestChangedBon).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    fireEvent.click(screen.getByRole('button', { name: PRINT }));
    await waitFor(() => expect(offer.requestChangedBon).toHaveBeenCalledTimes(2));
  });

  it('too many tries (429): nothing was taken, so no „may come anyway“; both buttons stay and the wait holds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const offer = offerApi([{ status: 'rate_limited', retryAfterSeconds: 3 }]);
    show(offer.api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    await screen.findByText('Gerade zu viele Anfragen. In 3 Sekunden noch einmal.');
    expect(document.body.textContent).not.toContain('Keine sichere Antwort');
    expect(screen.getByRole('button', { name: BY_HAND })).toBeTruthy();
    expect(screen.getByRole('button', { name: PRINT }).getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByRole('button', { name: PRINT }).getAttribute('aria-disabled')).toBeNull();
  });

  it('after an unclear answer it says the bon may come anyway', async () => {
    show(offerApi([{ status: 'unclear', cause: 'connection' }]).api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    expect(await screen.findByText(/womöglich trotzdem/)).toBeTruthy();
  });

  it('in StrictMode the answer still arrives', async () => {
    show(offerApi([{ status: 'requested' }]).api, true);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    expect(await screen.findByRole('button', { name: 'Fertig' })).toBeTruthy();
  });

  it('an error while handling the answer leaves the offer to retry, not stuck in progress', async () => {
    render(
      <ChangedBonOffer
        api={offerApi([{ status: 'session_expired' }]).api}
        orderId={ORDER_ID}
        revision={2}
        orderType="delivery"
        onDone={() => undefined}
        onSessionExpired={() => {
          throw new Error('test: sign-in not reachable');
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    await screen.findByText(/Keine sichere Antwort/);
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.getByRole('button', { name: PRINT }).getAttribute('aria-disabled')).toBeNull();
  });
});

// Angefordert, nicht gedruckt: Ob der Drucker druckt, sagt erst sein Zustand.
describe('the offer before the tap', () => {
  // Ob die Küche überhaupt einen neuen Bon bekommt, entscheidet erst der Server: Der Satz davor verspricht nichts über
  // die Küche.
  it('does not claim which bon is where', () => {
    expect(CHANGED_BON_OFFER).not.toContain('Küche');
    expect(CHANGED_BON_OFFER).toContain(
      'Den geänderten Bon drucken oder den alten Zettel von Hand ergänzen.',
    );
  });
});

describe('the sentence after the request', () => {
  it('says the bon is requested, with the copies of the order type', () => {
    expect(printingText('delivery')).toBe(
      'Geänderter Bon ist angefordert, mit „GEÄNDERT“, zwei Exemplare: Küche und Fahrer.',
    );
    expect(printingText('pickup')).toBe('Geänderter Bon ist angefordert, mit „GEÄNDERT“.');
  });

  it('names the driver copy alone when the server requested only that one', () => {
    expect(printingText('delivery', 'fahrer_kunde')).toBe(
      'Geänderter Bon ist angefordert, mit „GEÄNDERT“, ein Exemplar: Fahrer.',
    );
  });

  it('after the tap: the copies the server named, not the copies of the order type', async () => {
    show(offerApi([{ status: 'requested', onlyCopy: 'fahrer_kunde' }]).api);

    fireEvent.click(screen.getByRole('button', { name: PRINT }));

    await screen.findByRole('button', { name: 'Fertig' });
    expect(screen.getByRole('status').textContent).toBe(
      'Geänderter Bon ist angefordert, mit „GEÄNDERT“, ein Exemplar: Fahrer.',
    );
  });
});
