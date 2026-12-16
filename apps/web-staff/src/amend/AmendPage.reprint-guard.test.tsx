import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyPrintState, ReprintNotice } from '@fluvo/schemas';
import { historySettled } from '../../test/history-settle';
import type { OrderChangedBonApi } from '../api/order-changed-bon';
import {
  NUMBER,
  detail,
  euro,
  listenToStatus,
  moreOf,
  opened,
  renderPage,
  saveButton,
} from './amend-page.test-support';

// Die Ansicht „Ändern“ mit offenem Pflicht-Hinweis (ADR 0022 Punkt 9): Kopf, Zurück-Geste und Logo schließen nichts,
// solange er steht; die Zurück-Geste legt ihren Eintrag neu an. Die Ansage nach der Wahl steht in einer Region, die nie
// inert ist, mit denselben Worten wie sichtbar. Ohne Zugang für die Wahl verschwindet der Hinweis nicht still, und ein
// gescheiterter Bon hat seinen eigenen Satz. Erfundene Testdaten.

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
  copies: 'both',
  from_total_cents: 2450,
  to_total_cents: 3961,
  notice_seq: 4,
};
const PRINTING = 'Geänderter Bon ist angefordert, zwei Exemplare: Küche und Fahrer.';

function decisionApi(): OrderChangedBonApi {
  return {
    requestChangedBon: vi.fn(async () => ({ status: 'requested' as const })),
    recordReprintDecision: vi.fn(async () => ({ status: 'recorded' as const })),
  };
}

async function saved(options: {
  readonly notice?: ReprintNotice;
  readonly changedBon?: OrderChangedBonApi;
  readonly copies?: CopyPrintState[];
  readonly acknowledged?: boolean;
}) {
  const acknowledged = options.acknowledged ?? true;
  const page = renderPage({
    order: detail({ acknowledged }),
    reads: [
      { status: 'ok', order: detail({ acknowledged, total_cents: 3961, current_revision: 2 }) },
    ],
    answers: [
      {
        status: 'ok',
        revision: 2,
        changed: true,
        warnings: [],
        printCopies: options.copies ?? OUT,
        ...(options.notice === undefined ? {} : { reprintNotice: options.notice }),
      },
    ],
    props: {
      printer: { state: 'ok' },
      ...(options.changedBon === undefined ? {} : { changedBon: options.changedBon }),
    },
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

function header(): HTMLElement {
  const back = document.querySelector('[data-amend-back]');
  const top = back?.closest('header');
  if (!(top instanceof HTMLElement)) throw new Error('Kopf fehlt');
  return top;
}

describe('AmendPage with an open reprint notice', () => {
  it('the header is out of reach while the notice is open, and back again after the choice', async () => {
    await saved({ notice: AMOUNT, changedBon: decisionApi() });
    const dialog = await screen.findByRole('alertdialog');

    expect(header().hasAttribute('inert')).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fahrer anders informiert' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(header().hasAttribute('inert')).toBe(false);
  });

  it('the back gesture closes nothing while the notice is open, also a second time', async () => {
    const { page } = await saved({ notice: AMOUNT, changedBon: decisionApi() });
    const dialog = await screen.findByRole('alertdialog');

    act(() => window.history.back());
    await historySettled();
    act(() => window.history.back());
    await historySettled();

    expect(screen.getByRole('alertdialog')).toBe(dialog);
    expect(page.onLeave).not.toHaveBeenCalled();
    expect(page.onDone).not.toHaveBeenCalled();
  });

  it('after „Drucken“ the page shows and announces the same words, from a region that is never inert', async () => {
    const { done } = await saved({ notice: AMOUNT, changedBon: decisionApi() });
    const dialog = await screen.findByRole('alertdialog');
    const status = listenToStatus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(done.textContent).toContain(PRINTING);
    expect(status.heard()).toContain(PRINTING);
    status.stop();
    const regions = Array.from(document.querySelectorAll('[role="status"]')).filter((region) =>
      (region.textContent ?? '').includes(PRINTING),
    );
    expect(regions.length).toBeGreaterThan(0);
    for (const region of regions) expect(done.contains(region)).toBe(false);
  });

  it('without a way to record the choice the notice does not vanish silently', async () => {
    const { done } = await saved({ notice: AMOUNT });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(done.textContent).toContain(
      'Der Bon des Fahrers ist schon gedruckt und stimmt nicht mehr. Den Fahrer bitte selbst informieren.',
    );
  });

  it('without a way to record the choice the page says the request once, in a region that was there before', async () => {
    const { done } = await saved({ notice: AMOUNT });

    await waitFor(() => {
      const saying = Array.from(document.querySelectorAll('[role="status"]')).filter((region) =>
        (region.textContent ?? '').includes(
          'Der Bon des Fahrers ist schon gedruckt und stimmt nicht mehr.',
        ),
      );
      expect(saying).toHaveLength(1);
      expect(saying.every((region) => !done.contains(region))).toBe(true);
    });
  });

  it('a bon that failed before any fetch has its own sentence', async () => {
    const { done } = await saved({
      changedBon: decisionApi(),
      copies: [{ copy_label: 'single', print: 'failed' }],
    });

    expect(done.textContent).toContain(
      'Bon nicht gedruckt — erneut drucken unter „Heute“, Detailblatt der Bestellung, Abschnitt „Ausdrucken“.',
    );
  });

  it('one copy failed and the other still waits: the failure is named', async () => {
    const { done } = await saved({
      changedBon: decisionApi(),
      copies: [
        { copy_label: 'station', print: 'failed' },
        { copy_label: 'fahrer_kunde', print: 'pending' },
      ],
    });

    expect(done.textContent).toContain(
      'Bon nicht gedruckt — erneut drucken unter „Heute“, Detailblatt der Bestellung, Abschnitt „Ausdrucken“.',
    );
  });

  it('the station bon is out but the driver bon failed: the failed one is named, the offer stays', async () => {
    const { done } = await saved({
      changedBon: decisionApi(),
      copies: [
        { copy_label: 'station', print: 'out' },
        { copy_label: 'fahrer_kunde', print: 'failed' },
      ],
    });

    expect(done.textContent).toContain(
      'Bon „Fahrer/Kunde“ nicht gedruckt — erneut drucken unter „Heute“, Detailblatt der Bestellung, Abschnitt „Ausdrucken“.',
    );
    expect(within(done).getByRole('button', { name: /Geänderten Bon drucken/ })).toBeTruthy();
  });

  it.each([
    ['Bon', 'failed'],
    ['Bon „Fahrer/Kunde“', 'out'],
  ] as const)(
    'nobody acknowledged yet, %s failed (station: %s): names it and the step before printing again',
    async (named, station) => {
      const { done } = await saved({
        changedBon: decisionApi(),
        acknowledged: false,
        copies: [
          { copy_label: 'station', print: station },
          { copy_label: 'fahrer_kunde', print: 'failed' },
        ],
      });

      expect(done.textContent).toContain(
        `${named} nicht gedruckt — erst in der Übersicht quittieren, dann erneut drucken unter „Heute“`,
      );
    },
  );

  it('a failing hand-over after the re-read still settles the page instead of loading forever', async () => {
    renderPage({
      reads: [{ status: 'session_expired' }],
      answers: [{ status: 'ok', revision: 2, changed: true, warnings: [], printCopies: OUT }],
      props: {
        printer: { state: 'ok' },
        changedBon: decisionApi(),
        onSessionExpired: () => {
          throw new Error('test: sign-in not reachable');
        },
      },
    });
    const view = await opened();
    fireEvent.click(moreOf(view));
    await within(view).findByText(euro(3961));
    await waitFor(() => expect(saveButton(view).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(view));
    const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    const done = heading.closest('section');

    await waitFor(() =>
      expect(done?.textContent).toContain('Summe gerade nicht abrufbar; sie steht im Detailblatt.'),
    );
  });
});
