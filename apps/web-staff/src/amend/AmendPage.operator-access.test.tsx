import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyPrintState, OperatorPermission } from '@fluvo/schemas';
import { historySettled } from '../../test/history-settle';
import type { AmendOrderOutcome } from '../api/orders';
import type { ChangedBonOutcome, OrderChangedBonApi } from '../api/order-changed-bon';
import {
  detail,
  euro,
  moreOf,
  NUMBER,
  opened,
  renderPage,
  saveButton,
  SERVER_TOTAL,
} from './amend-page.test-support';

// „Bestellung ändern“ im Betreiber-Zugriff (ADR 0075): ändern wie das Personal, der geänderte Bon nur mit der Befugnis für
// Bons. Der Betreiber steht nicht in der Küche: Kein Satz verlangt, einen Zettel von Hand zu ergänzen. Erfundene
// Testdaten.

const REASON = 'Im Betreiber-Zugriff gesperrt.';
const BY_HAND = /Papier|von Hand/i;
const OUT: CopyPrintState[] = [
  { copy_label: 'station', print: 'out' },
  { copy_label: 'fahrer_kunde', print: 'out' },
];

afterEach(async () => {
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

function changedBonApi(outcome: ChangedBonOutcome = { status: 'requested' }) {
  const requestChangedBon = vi.fn(async () => outcome);
  const api: OrderChangedBonApi = {
    requestChangedBon,
    recordReprintDecision: async () => ({ status: 'recorded' }),
  };
  return { api, requestChangedBon };
}

async function change(
  options: {
    readonly permissions?: readonly OperatorPermission[];
    readonly answer?: AmendOrderOutcome;
    readonly bon?: OrderChangedBonApi;
    readonly printer?: { readonly state: 'ok' } | { readonly state: 'none' } | null;
  } = {},
) {
  const answer = options.answer ?? {
    status: 'ok',
    revision: 2,
    changed: true,
    warnings: [],
    printCopies: OUT,
  };
  const page = renderPage({
    permissions: options.permissions ?? ['orders', 'receipt'],
    reads: [{ status: 'ok', order: detail({ total_cents: SERVER_TOTAL, current_revision: 2 }) }],
    answers: [answer],
    props: {
      printer: options.printer === undefined ? { state: 'ok' } : options.printer,
      ...(options.bon === undefined ? {} : { changedBon: options.bon }),
    },
  });
  const view = await opened();
  fireEvent.click(moreOf(view));
  await within(view).findByText(euro(SERVER_TOTAL));
  await waitFor(() => expect(saveButton(view).getAttribute('aria-disabled')).toBeNull());
  fireEvent.click(saveButton(view));
  return { page, view };
}

async function doneView(): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
  const done = heading.closest('section');
  if (done === null) throw new Error('Ergebnis fehlt');
  return done;
}

describe('AmendPage in the operator access', () => {
  it('saves once and prints the changed bon with the permission for bons', async () => {
    const { api, requestChangedBon } = changedBonApi();
    const { page } = await change({ bon: api });
    const done = await doneView();
    expect(page.sent).toHaveLength(1);
    expect(done.textContent).not.toMatch(BY_HAND);

    const print = within(done).getByRole('button', { name: 'Geänderten Bon drucken' });
    expect(print.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(print);
    fireEvent.click(print);

    await within(done).findByText(/^Geänderter Bon ist angefordert/);
    expect(requestChangedBon).toHaveBeenCalledTimes(1);
  });

  it('locks the changed bon without that permission, with the reason right above it', async () => {
    const { api, requestChangedBon } = changedBonApi();
    await change({ permissions: ['orders'], bon: api });
    const done = await doneView();

    const print = within(done).getByRole('button', { name: 'Geänderten Bon drucken' });
    expect(print.getAttribute('aria-disabled')).toBe('true');
    const line = print.closest('.access-lock')?.querySelector(':scope > .blocked--info');
    expect(line?.textContent).toBe(REASON);
    expect(print.getAttribute('aria-describedby')?.split(' ')).toContain(line?.id);
    fireEvent.click(print);

    await waitFor(() => expect(within(done).getAllByText(REASON).length).toBeGreaterThan(1));
    expect(requestChangedBon).not.toHaveBeenCalled();
  });

  it.each<ChangedBonOutcome>([
    { status: 'refused', error: 'changed_bon_copy_busy' },
    { status: 'refused', error: 'no_printer' },
    { status: 'refused', error: 'nothing_printed' },
    { status: 'refused', error: 'revision_changed' },
    { status: 'not_found' },
  ])('asks nobody to complete the slip by hand after %o', async (outcome) => {
    await change({ bon: changedBonApi(outcome).api });
    const done = await doneView();

    fireEvent.click(within(done).getByRole('button', { name: 'Geänderten Bon drucken' }));

    await waitFor(() => expect(within(done).queryByText('Wird angefordert …')).toBeNull());
    expect(done.textContent).not.toMatch(BY_HAND);
  });

  it.each([{ state: 'ok' } as const, { state: 'none' } as const, null])(
    'says who informs the kitchen when nothing is known about the print (%o)',
    async (printer) => {
      await change({
        printer,
        answer: { status: 'ok', revision: 2, changed: true, warnings: [] },
      });
      const done = await doneView();

      expect(done.textContent).not.toMatch(BY_HAND);
      expect(done.textContent).toMatch(/dem Restaurant Bescheid geben/i);
    },
  );

  it.each(['offline', 'degraded'] as const)('names no slip while %s', async (connection) => {
    const page = renderPage({ permissions: ['orders', 'receipt'], props: { connection } });
    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} ändern` });
    page.rerender({ connection });

    expect(document.body.textContent).not.toMatch(BY_HAND);
  });

  it('names a missing permission in the ticket and keeps the change', async () => {
    const { view } = await change({
      answer: { status: 'rejected', error: 'forbidden', paths: [] },
    });

    const note = await within(view).findByText('Nicht gespeichert: Das darfst du nicht.');
    expect(note.closest('[role="status"], [role="alert"]')).not.toBeNull();
    expect(saveButton(view)).toBeDefined();
  });

  it('leads from the logo to the owner area', async () => {
    renderPage({ permissions: ['orders', 'receipt'] });
    const view = await opened();

    expect(within(view).getByRole('button', { name: /Zum Inhaber-Bereich/ })).toBeDefined();
  });
});
