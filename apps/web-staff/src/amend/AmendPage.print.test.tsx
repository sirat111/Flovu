import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PrinterState } from '@fluvo/schemas';
import { historySettled } from '../../test/history-settle';
import {
  NUMBER,
  detail,
  euro,
  moreOf,
  opened,
  renderPage,
  saveButton,
} from './amend-page.test-support';

// Satz zum Küchenzettel nach dem Speichern einer Änderung: Ein geänderter Bon druckt nicht von selbst; was dasteht,
// richtet sich danach, ob ein Drucker eingerichtet ist. Ist der Zustand unbekannt, steht nur der Handgriff da.
// Erfundene Testdaten.

afterEach(async () => {
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

async function saveOnce(printer: PrinterState | null | undefined): Promise<HTMLElement> {
  renderPage({
    reads: [{ status: 'ok', order: detail({ total_cents: 3961, current_revision: 2 }) }],
    props: { printer },
  });
  const view = await opened();
  fireEvent.click(moreOf(view));
  await within(view).findByText(euro(3961));
  await waitFor(() => expect(saveButton(view).getAttribute('aria-disabled')).toBeNull());
  fireEvent.click(saveButton(view));
  const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
  const done = heading.closest('section');
  if (done === null) throw new Error('Ergebnis fehlt');
  return done;
}

function textOf(element: HTMLElement): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ');
}

const WITH_PRINTER =
  'Der geänderte Bon wird nicht von selbst gedruckt: den Zettel in der Küche von Hand ergänzen.';
const WITHOUT_PRINTER = 'Kein Drucker eingerichtet: den Zettel in der Küche von Hand ergänzen.';
const UNKNOWN = 'Den Zettel in der Küche von Hand ergänzen.';

describe('AmendPage: Satz zum Küchenzettel nach dem Speichern', () => {
  it.each([
    ['läuft', { state: 'ok' }],
    ['schweigt', { state: 'silent', last_seen_at: null }],
    ['gestört ist', { state: 'fault', cause: 'paper_out', since: '2026-10-06T16:00:00.000Z' }],
  ] satisfies [string, PrinterState][])(
    'sagt bei einem Drucker, der %s, dass der geänderte Bon nicht von selbst druckt',
    async (_name, printer) => {
      const done = await saveOnce(printer);

      expect(textOf(done)).toContain(WITH_PRINTER);
      expect(textOf(done)).not.toContain('Bon-Druck');
    },
  );

  it('sagt ohne Drucker, dass keiner eingerichtet ist', async () => {
    const done = await saveOnce({ state: 'none' });

    expect(textOf(done)).toContain(WITHOUT_PRINTER);
    expect(textOf(done)).not.toContain('Bon-Druck');
  });

  it('verbindet den Satz zum Küchenzettel per aria-describedby mit „Fertig“', async () => {
    const done = await saveOnce({ state: 'ok' });

    const button = within(done).getByRole('button', { name: 'Fertig' });
    const ids = (button.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    const described = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(described).toContain(WITH_PRINTER);
  });

  it.each([
    ['ohne Angabe', undefined],
    ['solange kein Stand da ist', null],
  ] as const)('nennt %s nur den Handgriff', async (_name, printer) => {
    const done = await saveOnce(printer);

    expect(textOf(done)).toContain(UNKNOWN);
    expect(textOf(done)).not.toMatch(/Bon-Druck|Drucker|gedruckt:/);
  });
});
