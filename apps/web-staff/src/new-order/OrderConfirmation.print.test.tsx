import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderDetailSchema, type PrintingStatusResponse } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { GetPrintingStatusResult, PrintingStatusApi } from '../api/printing';
import { recordLiveEntries } from '../../test/live-regions';
import { OrderConfirmation } from './OrderConfirmation';
import { POSITION_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Satz zum Bon in der Bestätigung nach dem Anlegen: nach dem Druckerzustand, einmal beim Erscheinen gelesen; die
// Ursache einer Störung in denselben Worten wie überall. Trifft der Satz erst nach dem Erscheinen ein, wird er
// angesagt. Solange der Zustand unbekannt ist oder das Lesen scheitert, behauptet die Bestätigung nichts zum Druck.
// Erfundene Testdaten.

const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000873';
const ORDER = { orderId: ORDER_ID, orderNumber: '0873' };

const DETAIL = OrderDetailSchema.parse({
  id: ORDER_ID,
  order_number: '0873',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T10:05:00.000Z',
  due_at: null,
  subtotal_cents: 1250,
  total_cents: 1250,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 1,
      item_number: '23',
      item_name: 'Pizza Funghi (erfunden)',
      variant_name: null,
      unit_price_cents: 1250,
      line_total_cents: 1250,
      options: [],
      ...POSITION_WITHOUT_REMOVALS,
      note: null,
    },
  ],
  customer: null,
  delivery: null,
  ended_at: null,
  reason_code: null,
});

const api: NewOrderApi = {
  getMenu: async () => ({ status: 'error' }),
  getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
  searchMenu: async () => ({ status: 'ok', suggestions: [] }),
  searchStreets: async () => ({ status: 'ok', suggestions: [] }),
  previewOrder: async () => ({ status: 'error' }),
  createOrder: async () => ({ status: 'unclear' }),
  getOrderDetail: async () => ({ status: 'ok', order: DETAIL }),
};

function statusApi(answer: GetPrintingStatusResult | Promise<GetPrintingStatusResult>) {
  const getPrintingStatus = vi.fn(() => Promise.resolve(answer));
  const printingApi: PrintingStatusApi = { getPrintingStatus };
  return { printingApi, getPrintingStatus };
}

function withPrinter(printer: PrintingStatusResponse['printer']): GetPrintingStatusResult {
  return {
    status: 'ok',
    printing: { printer, waiting: [], waiting_more: 0, checked_at: '2026-10-06T10:05:01.000Z' },
  };
}

async function renderConfirmation(printingApi: PrintingStatusApi | undefined): Promise<void> {
  await act(async () => {
    render(
      <OrderConfirmation
        api={api}
        order={ORDER}
        focusHeading
        previewTotalCents={null}
        onSessionExpired={vi.fn()}
        onNewOrder={vi.fn()}
        onShowOverview={vi.fn()}
        printingApi={printingApi}
      />,
    );
    await Promise.resolve();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function regionText(): string {
  const region = screen.getByRole('region', { name: 'Bestellung 0873 angelegt' });
  return (region.textContent ?? '').replace(/\s+/g, ' ').trim();
}

const NO_PRINT_CLAIM = 'Bestellung steht in der Übersicht.';

describe('OrderConfirmation: Satz zum Bon nach dem Druckerzustand', () => {
  it.each([
    [{ state: 'none' }, 'Kein Drucker eingerichtet — Bestellung steht in der Übersicht.'],
    [{ state: 'ok' }, 'Bon kommt gleich aus dem Drucker.'],
    [
      { state: 'silent', last_seen_at: '2026-10-06T10:00:00.000Z' },
      'Drucker antwortet nicht — der Bon druckt von selbst, sobald er wieder läuft.',
    ],
    [
      { state: 'fault', cause: 'paper_out', since: '2026-10-06T10:00:00.000Z' },
      'Papier leer — der Bon druckt von selbst, sobald das behoben ist.',
    ],
    [
      { state: 'fault', cause: 'cover_open', since: '2026-10-06T10:00:00.000Z' },
      'Deckel offen — der Bon druckt von selbst, sobald das behoben ist.',
    ],
    [
      { state: 'fault', cause: 'other', since: '2026-10-06T10:00:00.000Z' },
      'Drucker meldet eine Störung — der Bon druckt von selbst, sobald das behoben ist.',
    ],
  ] satisfies [PrintingStatusResponse['printer'], string][])(
    'nennt beim Drucker %j den passenden Satz',
    async (printer, text) => {
      await renderConfirmation(statusApi(withPrinter(printer)).printingApi);

      expect(regionText()).toContain(text);
      expect(regionText()).not.toContain('Bon-Druck ist noch nicht eingerichtet');
    },
  );

  it('liest den Druckerzustand beim Erscheinen genau einmal', async () => {
    const { printingApi, getPrintingStatus } = statusApi(withPrinter({ state: 'ok' }));

    await renderConfirmation(printingApi);

    expect(getPrintingStatus).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['ohne Schnittstelle', undefined],
    [
      'solange gelesen wird',
      statusApi(new Promise<GetPrintingStatusResult>(() => undefined)).printingApi,
    ],
    ['wenn das Lesen scheitert', statusApi({ status: 'network' }).printingApi],
  ])('behauptet %s nichts zum Druck', async (_name, printingApi) => {
    await renderConfirmation(printingApi);

    const text = regionText();
    expect(text).toContain(NO_PRINT_CLAIM);
    expect(text).not.toMatch(/Bon-Druck|Drucker|Bon kommt/);
  });
});

describe('OrderConfirmation: Ansage des Satzes zum Bon', () => {
  it('sagt den Satz an, sobald der Druckerzustand nach dem Erscheinen eintrifft', async () => {
    let answer: (value: GetPrintingStatusResult) => void = () => undefined;
    const pending = new Promise<GetPrintingStatusResult>((resolve) => {
      answer = resolve;
    });
    await renderConfirmation(statusApi(pending).printingApi);
    const said = recordLiveEntries();

    await act(async () => {
      answer(
        withPrinter({ state: 'fault', cause: 'paper_out', since: '2026-10-06T10:00:00.000Z' }),
      );
      await pending;
    });

    expect(
      said()
        .map((entry) => entry.text)
        .join(' '),
    ).toContain('Papier leer — der Bon druckt von selbst, sobald das behoben ist.');
  });
});
