import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyPrintState, RequestChangedBonBody } from '@fluvo/schemas';
import { historySettled } from '../../test/history-settle';
import type { ChangedBonOutcome, OrderChangedBonApi } from '../api/order-changed-bon';
import {
  NUMBER,
  ORDER_ID,
  detail,
  euro,
  focused,
  listenToStatus,
  moreOf,
  opened,
  renderPage,
  saveButton,
} from './amend-page.test-support';

// Bestätigung nach dem Ändern (FA-11, Prototyp annahme-bestellung `amendDoneView`): Der geänderte Bon wird nur
// angeboten, nie von selbst gedruckt. Liegt der alte Bon schon in der Küche (ein Exemplar abgeholt oder gedruckt),
// stehen „Geänderten Bon drucken“ und „Zettel von Hand ergänzen“ da; wartet er noch, druckt er ohnehin die neue
// Fassung. Ein Doppeltipp fordert einmal an, Ergebnis und Fehler werden angesagt. Erfundene Testdaten.

afterEach(async () => {
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

const OUT: CopyPrintState[] = [
  { copy_label: 'station', print: 'out' },
  { copy_label: 'fahrer_kunde', print: 'out' },
];
const PENDING: CopyPrintState[] = [
  { copy_label: 'station', print: 'pending' },
  { copy_label: 'fahrer_kunde', print: 'pending' },
];
const OFFER =
  'Der alte Bon ist schon gedruckt. Den geänderten Bon drucken oder den alten Zettel von Hand ergänzen.';
const WAITING = 'Der Bon ist noch nicht gedruckt. Er druckt mit der neuen Fassung.';
const PRINTING =
  'Geänderter Bon ist angefordert, mit „GEÄNDERT“, zwei Exemplare: Küche und Fahrer.';

function changedBonApi(
  answer: (body: RequestChangedBonBody) => Promise<ChangedBonOutcome> = async () => ({
    status: 'requested',
  }),
) {
  const requestChangedBon = vi.fn((_id: string, body: RequestChangedBonBody) => answer(body));
  const api: OrderChangedBonApi = {
    requestChangedBon,
    recordReprintDecision: async () => ({ status: 'recorded' }),
  };
  return { api, requestChangedBon };
}

async function saved(printCopies: CopyPrintState[], api?: OrderChangedBonApi) {
  const page = renderPage({
    reads: [{ status: 'ok', order: detail({ total_cents: 3961, current_revision: 2 }) }],
    answers: [{ status: 'ok', revision: 2, changed: true, warnings: [], printCopies }],
    props: { printer: { state: 'ok' }, ...(api === undefined ? {} : { changedBon: api }) },
  });
  const view = await opened();
  fireEvent.click(moreOf(view));
  await within(view).findByText(euro(3961));
  await waitFor(() => expect(saveButton(view).getAttribute('aria-disabled')).toBeNull());
  fireEvent.click(saveButton(view));
  const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
  const done = heading.closest('section');
  if (done === null) throw new Error('Ergebnis fehlt');
  return { page, done };
}

function textOf(element: HTMLElement): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ');
}

describe('AmendPage: changed bon after saving', () => {
  it('a bon that still waits prints the new revision anyway: no offer, only „Fertig“', async () => {
    const { api } = changedBonApi();
    const { done } = await saved(PENDING, api);

    expect(textOf(done)).toContain(WAITING);
    expect(within(done).queryByRole('button', { name: /Geänderten Bon drucken/ })).toBeNull();
    expect(within(done).getByRole('button', { name: 'Fertig' })).toBeTruthy();
  });

  it('a bon in the kitchen: offers printing the changed bon or completing the slip by hand', async () => {
    const { api } = changedBonApi();
    const { done, page } = await saved(OUT, api);

    expect(textOf(done)).toContain(OFFER);
    expect(within(done).getByRole('button', { name: /Geänderten Bon drucken/ })).toBeTruthy();
    fireEvent.click(within(done).getByRole('button', { name: 'Zettel von Hand ergänzen' }));
    expect(page.onDone).toHaveBeenCalledTimes(1);
  });

  it('one copy out and one waiting still counts as in the kitchen', async () => {
    const { api } = changedBonApi();
    const { done } = await saved(
      [{ copy_label: 'station', print: 'out' }, ...PENDING.slice(1)],
      api,
    );

    expect(textOf(done)).toContain(OFFER);
  });

  it('printing: asks once for the saved revision, says the result and moves focus to „Fertig“', async () => {
    const { api, requestChangedBon } = changedBonApi();
    const { done } = await saved(OUT, api);
    const status = listenToStatus();

    const print = within(done).getByRole('button', { name: /Geänderten Bon drucken/ });
    fireEvent.click(print);
    fireEvent.click(print);

    await within(done).findByText(PRINTING);
    expect(requestChangedBon).toHaveBeenCalledTimes(1);
    const [id, body] = requestChangedBon.mock.calls[0] ?? [];
    expect(id).toBe(ORDER_ID);
    expect(body?.revision).toBe(2);
    expect(body?.idempotency_key).toEqual(expect.any(String));
    expect(status.heard()).toContain(PRINTING);
    status.stop();
    const finish = within(done).getByRole('button', { name: 'Fertig' });
    expect(focused()).toBe(finish);
    expect(within(done).queryByRole('button', { name: /Geänderten Bon drucken/ })).toBeNull();
  });

  it('a second tap while the first is on its way sends nothing more', async () => {
    let settle: (outcome: ChangedBonOutcome) => void = () => undefined;
    const { api, requestChangedBon } = changedBonApi(
      () => new Promise<ChangedBonOutcome>((resolve) => (settle = resolve)),
    );
    const { done } = await saved(OUT, api);

    const print = within(done).getByRole('button', { name: /Geänderten Bon drucken/ });
    fireEvent.click(print);
    fireEvent.click(print);
    fireEvent.click(print);
    await act(async () => settle({ status: 'requested' }));

    expect(requestChangedBon).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'busy',
      { status: 'refused', error: 'changed_bon_copy_busy' },
      'Der Drucker druckt gerade einen Bon dieser Bestellung. Gleich noch einmal tippen oder den Zettel von Hand ergänzen.',
    ],
    [
      'no printer',
      { status: 'refused', error: 'no_printer' },
      'Kein Drucker eingerichtet: den Zettel in der Küche von Hand ergänzen.',
    ],
    [
      'unclear',
      { status: 'unclear', cause: 'connection' },
      'Keine sichere Antwort vom Server. Der Bon kommt womöglich trotzdem. Noch einmal tippen; er druckt nur einmal.',
    ],
  ] as const)('%s: says what to do and announces it', async (_name, outcome, text) => {
    const { api } = changedBonApi(async () => outcome);
    const { done } = await saved(OUT, api);
    const status = listenToStatus();

    fireEvent.click(within(done).getByRole('button', { name: /Geänderten Bon drucken/ }));

    await within(done).findByText(text);
    expect(status.heard()).toContain(text);
    status.stop();
  });

  it('retrying after an unclear answer uses the same key', async () => {
    const answers: ChangedBonOutcome[] = [
      { status: 'unclear', cause: 'connection' },
      { status: 'requested' },
    ];
    const { api, requestChangedBon } = changedBonApi(
      async () => answers.shift() ?? { status: 'requested' },
    );
    const { done } = await saved(OUT, api);

    fireEvent.click(within(done).getByRole('button', { name: /Geänderten Bon drucken/ }));
    await within(done).findByText(/Keine sichere Antwort/);
    fireEvent.click(within(done).getByRole('button', { name: /Geänderten Bon drucken/ }));
    await within(done).findByText(PRINTING);

    const keys = requestChangedBon.mock.calls.map(([, body]) => body.idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('without the print state from the server, the earlier sentence stays', async () => {
    const page = renderPage({
      reads: [{ status: 'ok', order: detail({ total_cents: 3961, current_revision: 2 }) }],
      props: { printer: { state: 'ok' }, changedBon: changedBonApi().api },
    });
    const view = await opened();
    fireEvent.click(moreOf(view));
    await within(view).findByText(euro(3961));
    await waitFor(() => expect(saveButton(view).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(view));
    const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });

    expect(textOf(heading.closest('section') ?? document.body)).toContain(
      'Der geänderte Bon wird nicht von selbst gedruckt',
    );
    expect(page.onDone).not.toHaveBeenCalled();
  });
});
