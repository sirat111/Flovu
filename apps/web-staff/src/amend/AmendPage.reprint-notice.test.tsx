import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CopyPrintState,
  OrderDetail,
  ReprintDecisionBody,
  ReprintNotice,
} from '@fluvo/schemas';
import { historySettled } from '../../test/history-settle';
import { formatCents } from '../orders/format';
import type { OrderChangedBonApi, ReprintDecisionOutcome } from '../api/order-changed-bon';
import type { GetOrderDetailResult } from '../api/orders';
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

// Pflicht-Hinweis nach dem Speichern (FA-11 3d, ADR 0022 Punkt 9, Prototyp annahme-bestellung `reprintSheet`): Meldet
// der Server ihn, steht ein Dialog über der Bestätigung, der sich nicht wegklicken lässt — keine Schließen-Taste,
// Escape und ein Tipp daneben tun nichts. Er nennt, was sich geändert hat, und fragt „Fahrer-Bon neu drucken?“; die
// Wahl („Drucken“ / „Fahrer anders informiert“) geht einmal an den Server, nur mit Wahl und Schlüssel. Fokus auf dem
// Hinweistext, der den Dialog beschreibt; keine eigene Status-Region für die Frage. Erfundene Testdaten.

afterEach(async () => {
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

const OUT: CopyPrintState[] = [
  { copy_label: 'station', print: 'out' },
  { copy_label: 'fahrer_kunde', print: 'out' },
];
const AMOUNT: ReprintNotice = {
  reason: 'amount',
  from_total_cents: 2450,
  to_total_cents: 3961,
  notice_seq: 6,
};
const NEW_STREET = 'Umzugsweg (erfunden)';
const MOVED = detail({
  total_cents: 2450,
  current_revision: 2,
  customer: {
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: '+49 30 23125 915',
    note: null,
    address: {
      street: NEW_STREET,
      house_number: '9D',
      postal_code: '99901',
      city_district: 'Nordviertel (erfunden)',
      floor: null,
    },
  },
});
const AMOUNT_TEXT = `Der Bon für Bestellung ${NUMBER} ist schon gedruckt, der Fahrer kassiert bar nach dem Bon. Fahrer-Bon neu drucken?`;

function decisionApi(
  answer: (body: ReprintDecisionBody) => Promise<ReprintDecisionOutcome> = async () => ({
    status: 'recorded',
  }),
) {
  const recordReprintDecision = vi.fn((_id: string, body: ReprintDecisionBody) => answer(body));
  const requestChangedBon = vi.fn(async () => ({ status: 'requested' as const }));
  const api: OrderChangedBonApi = { requestChangedBon, recordReprintDecision };
  return { api, recordReprintDecision, requestChangedBon };
}

async function saved(
  notice: ReprintNotice | undefined,
  api: OrderChangedBonApi,
  afterSave = detail({ total_cents: 3961, current_revision: 2 }),
  later: readonly (OrderDetail | GetOrderDetailResult)[] = [],
) {
  const page = renderPage({
    reads: [afterSave, ...later].map((read): GetOrderDetailResult =>
      'order_number' in read ? { status: 'ok', order: read } : read,
    ),
    answers: [
      {
        status: 'ok',
        revision: 2,
        changed: true,
        warnings: [],
        printCopies: OUT,
        ...(notice === undefined ? {} : { reprintNotice: notice }),
      },
    ],
    props: { printer: { state: 'ok' }, changedBon: api },
  });
  const view = await opened();
  fireEvent.click(moreOf(view));
  await within(view).findByText(euro(3961));
  await waitFor(() => expect(saveButton(view).getAttribute('aria-disabled')).toBeNull());
  fireEvent.click(saveButton(view));
  const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
  const done = heading.closest('section');
  if (done === null) throw new Error('Ergebnis fehlt');
  return { page, done, heading };
}

// Die sichtbare Angabe, was sich geändert hat; dieselben Worte sagt die Status-Region des Dialogs an.
const WHAT = '.reprint__what, .reprint__what li';

function textOf(element: HTMLElement): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ');
}

function buttonNames(element: HTMLElement): string[] {
  return within(element)
    .getAllByRole('button')
    .map((button) => textOf(button).trim());
}

describe('AmendPage: mandatory reprint notice after saving', () => {
  it('without a notice from the server there is no dialog', async () => {
    await saved(undefined, decisionApi().api);

    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('a changed amount: names old and new total, asks, focus on the question, read once', async () => {
    const { done } = await saved(AMOUNT, decisionApi().api);

    const dialog = await screen.findByRole('alertdialog', {
      name: `Betrag geändert: von ${formatCents(2450)} auf ${formatCents(3961)}`,
    });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(textOf(dialog)).toContain(AMOUNT_TEXT);
    expect(textOf(dialog)).toContain('Die Wahl wird protokolliert.');
    expect(buttonNames(dialog)).toEqual(['Drucken', 'Fahrer anders informiert']);
    // Der Fokus steht auf der Frage, nicht auf „Drucken“: Ein versehentliches Enter druckt nicht. Gelesen wird sie mit
    // dem Fokus; als Beschreibung käme sie ein zweites Mal.
    await waitFor(() => expect(focused()?.textContent).toBe(AMOUNT_TEXT));
    expect(dialog.getAttribute('aria-describedby')).toBeNull();
    // Er ersetzt die Ansicht zum Bon: kein „Fertig“, kein Angebot darunter.
    expect(within(done).queryByRole('button', { name: 'Fertig' })).toBeNull();
    expect(within(done).queryByRole('button', { name: /Geänderten Bon drucken/ })).toBeNull();
  });

  it('cannot be dismissed: Escape and a tap beside it change nothing, the page behind is inert', async () => {
    const { page, done } = await saved(AMOUNT, decisionApi().api);
    const dialog = await screen.findByRole('alertdialog');
    expect(done.hasAttribute('inert')).toBe(true);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });
    const scrim = document.querySelector('.scrim');
    if (scrim === null) throw new Error('Schleier fehlt');
    fireEvent.click(scrim);
    fireEvent.pointerDown(scrim);

    expect(screen.getByRole('alertdialog')).toBe(dialog);
    expect(page.onDone).not.toHaveBeenCalled();
    expect(page.onLeave).not.toHaveBeenCalled();
  });

  it('„Drucken“: one call with choice and key, then the bon sentence, an announcement and focus on the heading', async () => {
    const { api, recordReprintDecision } = decisionApi();
    const { done, heading } = await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');
    const status = listenToStatus();

    const print = within(dialog).getByRole('button', { name: 'Drucken' });
    fireEvent.click(print);
    fireEvent.click(print);

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(recordReprintDecision).toHaveBeenCalledTimes(1);
    const [id, body] = recordReprintDecision.mock.calls[0] ?? [];
    expect(id).toBe(ORDER_ID);
    expect(body?.decision).toBe('printed');
    expect(body?.idempotency_key).toEqual(expect.any(String));
    expect(body).not.toHaveProperty('reason');
    expect(body).not.toHaveProperty('from_total_cents');
    expect(textOf(done)).toContain(
      'Geänderter Bon ist angefordert, zwei Exemplare: Küche und Fahrer.',
    );
    expect(status.heard()).toContain(
      'Geänderter Bon ist angefordert, zwei Exemplare: Küche und Fahrer.',
    );
    status.stop();
    expect(focused()).toBe(heading);
    expect(within(done).getByRole('button', { name: 'Fertig' })).toBeTruthy();
  });

  it('„Fahrer anders informiert“: logged, then the offer for the kitchen stays', async () => {
    const { api, recordReprintDecision } = decisionApi();
    const { done } = await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');
    const status = listenToStatus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(recordReprintDecision.mock.calls[0]?.[1].decision).toBe('driver_informed');
    expect(textOf(done)).toContain('Fahrer anders informiert, protokolliert.');
    expect(status.heard()).toContain('Fahrer anders informiert, protokolliert.');
    status.stop();
    expect(within(done).getByRole('button', { name: /Geänderten Bon drucken/ })).toBeTruthy();
  });

  it('a second tap while the first is on its way sends nothing more, also on the other choice', async () => {
    let settle: (outcome: ReprintDecisionOutcome) => void = () => undefined;
    const { api, recordReprintDecision } = decisionApi(
      () => new Promise<ReprintDecisionOutcome>((resolve) => (settle = resolve)),
    );
    await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));
    await act(async () => settle({ status: 'recorded' }));

    expect(recordReprintDecision).toHaveBeenCalledTimes(1);
  });

  it('busy: says it like the offer, stays open and retries with the same key', async () => {
    const answers: ReprintDecisionOutcome[] = [
      { status: 'refused', error: 'changed_bon_copy_busy' },
      { status: 'recorded' },
    ];
    const { api, recordReprintDecision } = decisionApi(
      async () => answers.shift() ?? { status: 'recorded' },
    );
    await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');
    const status = listenToStatus();
    const busy =
      'Der Drucker druckt gerade einen Bon dieser Bestellung. Gleich noch einmal tippen.';

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));
    await within(dialog).findByText(busy);
    expect(status.heard()).toContain(busy);
    status.stop();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    const keys = recordReprintDecision.mock.calls.map(([, body]) => body.idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('no printer: says it, no more „Drucken“, the other choice still closes it', async () => {
    const { api } = decisionApi(async (body) =>
      body.decision === 'printed'
        ? { status: 'refused', error: 'no_printer' }
        : { status: 'recorded' },
    );
    await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));

    await within(dialog).findByText(
      'Kein Drucker eingerichtet: den Zettel in der Küche von Hand ergänzen.',
    );
    expect(buttonNames(dialog)).toEqual(['Fahrer anders informiert']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('a changed address: names the new address as stored; the old one is not kept', async () => {
    await saved(
      { reason: 'address', from_total_cents: 2450, to_total_cents: 2450, notice_seq: 6 },
      decisionApi().api,
      MOVED,
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Adresse geändert' });
    // Was dasteht, nicht die Ansage dazu in der Status-Region.
    await within(dialog).findByText(`neu ${NEW_STREET} 9D, Nordviertel (erfunden)`, {
      selector: WHAT,
    });
    expect(textOf(dialog)).toContain(
      `Der Bon für Bestellung ${NUMBER} ist schon gedruckt, auf dem Bon steht noch die alte Adresse. Fahrer-Bon neu drucken?`,
    );
  });

  it('a changed address, then „Drucken“: the page says one copy is requested, for the driver', async () => {
    const { api } = decisionApi();
    const { done } = await saved(
      { reason: 'address', from_total_cents: 2450, to_total_cents: 2450, notice_seq: 6 },
      api,
      MOVED,
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Adresse geändert' });
    const status = listenToStatus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(textOf(done)).toContain('Geänderter Bon ist angefordert, ein Exemplar: Fahrer.');
    expect(textOf(done)).not.toContain('zwei Exemplare');
    expect(status.heard()).toContain('Geänderter Bon ist angefordert, ein Exemplar: Fahrer.');
    status.stop();
  });

  it('amount and address: both named, both reasons in the question', async () => {
    const { api } = decisionApi();
    await saved(
      { reason: 'amount_and_address', from_total_cents: 2450, to_total_cents: 3961, notice_seq: 6 },
      api,
      MOVED,
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Betrag und Adresse geändert' });
    // Was dasteht, nicht die Ansage dazu in der Status-Region.
    await within(dialog).findByText(`Adresse: neu ${NEW_STREET} 9D, Nordviertel (erfunden)`, {
      selector: WHAT,
    });
    // Sichtbar mit Pfeil, vorgelesen „von … auf …“.
    const amountLine = [...dialog.querySelectorAll('.reprint__what li')].find((li) =>
      (li.textContent ?? '').startsWith('Betrag:'),
    );
    expect(amountLine?.textContent).toContain(`${formatCents(2450)} → ${formatCents(3961)}`);
    expect(amountLine?.textContent).toContain(`von ${formatCents(2450)} auf ${formatCents(3961)}`);
    expect(textOf(dialog)).toContain(
      'der Fahrer kassiert bar nach dem Bon, und auf dem Bon steht noch die alte Adresse.',
    );
  });

  it('a newer address notice while choosing: the page reads the order again and shows the new address', async () => {
    const moved: ReprintNotice = {
      reason: 'address',
      from_total_cents: 3961,
      to_total_cents: 3961,
      notice_seq: 9,
    };
    const { api } = decisionApi(async () => ({ status: 'notice_changed', notice: moved }));
    const { page } = await saved(AMOUNT, api, detail({ total_cents: 3961, current_revision: 2 }), [
      { ...MOVED, total_cents: 3961, reprint_notice: moved },
    ]);
    const dialog = await screen.findByRole('alertdialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));

    // Was dasteht, nicht die Ansage dazu in der Status-Region.
    await within(dialog).findByText(`neu ${NEW_STREET} 9D, Nordviertel (erfunden)`, {
      selector: WHAT,
    });
    expect(within(dialog).getByRole('heading').textContent).toBe('Adresse geändert');
    expect(page.reads()).toBe(2);
  });

  it('the order read again carries no notice any more: the dialog closes as settled, not with the old notice', async () => {
    const settled = 'Für diese Bestellung ist schon entschieden.';
    const moved: ReprintNotice = { ...AMOUNT, notice_seq: 9 };
    const { api } = decisionApi(async () => ({ status: 'notice_changed', notice: moved }));
    const { page, done, heading } = await saved(
      AMOUNT,
      api,
      detail({ total_cents: 3961, current_revision: 2 }),
      [detail({ total_cents: 3961, current_revision: 2 })],
    );
    const dialog = await screen.findByRole('alertdialog');
    const status = listenToStatus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(page.reads()).toBe(2);
    expect(textOf(done)).toContain(settled);
    await waitFor(() =>
      expect(status.heard().filter((text) => text.includes(settled))).toHaveLength(1),
    );
    status.stop();
    expect(document.activeElement).toBe(heading);
  });

  it('the order is gone on the re-read: the dialog closes and the page says „Bestellung nicht mehr gefunden.“ once', async () => {
    const gone = 'Bestellung nicht mehr gefunden.';
    const moved: ReprintNotice = { ...AMOUNT, notice_seq: 9 };
    const { api } = decisionApi(async () => ({ status: 'notice_changed', notice: moved }));
    const { done, heading } = await saved(
      AMOUNT,
      api,
      detail({ total_cents: 3961, current_revision: 2 }),
      [{ status: 'not_found' }],
    );
    const dialog = await screen.findByRole('alertdialog');
    const status = listenToStatus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(textOf(done)).toContain(gone);
    expect(textOf(done)).not.toContain('schon entschieden');
    await waitFor(() =>
      expect(status.heard().filter((text) => text.includes(gone))).toHaveLength(1),
    );
    status.stop();
    expect(document.activeElement).toBe(heading);
  });

  it('the back gesture says in the notice what is needed: a choice', async () => {
    await saved(AMOUNT, decisionApi().api);
    const notice = await screen.findByRole('alertdialog');

    await act(async () => {
      window.history.back();
      await historySettled();
    });

    expect(screen.getByRole('alertdialog')).toBe(notice);
    await waitFor(() =>
      expect(within(notice).getByRole('status').textContent).toContain(
        'Erst wählen: Drucken oder Fahrer anders informiert.',
      ),
    );
  });

  it('„Weiter“ after the dialog said the outcome: the page shows it but does not announce it again', async () => {
    const cannot =
      'Die Wahl konnte nicht protokolliert werden. Den Fahrer bitte selbst informieren.';
    const { api } = decisionApi(async () => ({ status: 'not_found' }));
    const { done } = await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');
    const status = listenToStatus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(textOf(done)).toContain(cannot);
    expect(status.heard().filter((text) => text.includes(cannot))).toHaveLength(1);
    status.stop();
  });

  it('no sure answer, then „Weiter“: the page says the choice may not have arrived, not that it surely failed', async () => {
    const { api } = decisionApi(async () => ({ status: 'unclear', cause: 'connection' }));
    const { done } = await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const note = within(done).getByText(
      'Nicht sicher, ob die Wahl angekommen ist. Fahrer bitte selbst informieren.',
    );
    expect(note.className).toBe('warn-note');
    expect(textOf(done)).not.toContain('konnte nicht protokolliert werden');
  });

  it('„Drucken“ without a sure answer: no second offer to print, only „Fertig“, which tells the overview', async () => {
    const { api, requestChangedBon } = decisionApi(async () => ({
      status: 'unclear',
      cause: 'connection',
    }));
    const { page, done } = await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // Vielleicht druckt der geänderte Bon schon: Ein zweites Angebot hieße, ihn doppelt zu drucken.
    expect(buttonNames(done)).toEqual(['Fertig']);
    fireEvent.click(within(done).getByRole('button', { name: 'Fertig' }));
    expect(page.onDone).toHaveBeenCalledWith('unconfirmed');
    expect(requestChangedBon).not.toHaveBeenCalled();
  });

  it('„Fahrer anders informiert“ without a sure answer: the offer for the kitchen stays', async () => {
    const { api } = decisionApi(async () => ({ status: 'unclear', cause: 'connection' }));
    const { done } = await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(within(done).getByRole('button', { name: /Geänderten Bon drucken/ })).toBeTruthy();
  });

  it('a choice surely not recorded: leaving the page tells the overview', async () => {
    const { api } = decisionApi(async () => ({ status: 'not_found' }));
    const { page, done } = await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Weiter' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    fireEvent.click(within(done).getByRole('button', { name: 'Zettel von Hand ergänzen' }));

    expect(page.onDone).toHaveBeenCalledWith(null);
  });

  it('settled elsewhere: after „Weiter“ the page shows it but does not announce it a second time', async () => {
    const settled = 'Für diese Bestellung ist schon entschieden.';
    const { api } = decisionApi(async () => ({ status: 'refused', error: 'nothing_to_decide' }));
    const { done } = await saved(AMOUNT, api);
    const dialog = await screen.findByRole('alertdialog');
    const status = listenToStatus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(textOf(done)).toContain(settled);
    expect(status.heard().filter((text) => text.includes(settled))).toHaveLength(1);
    status.stop();
  });
});
