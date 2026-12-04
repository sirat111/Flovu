import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import type { OrderPrintCopiesApi, PrintingStatusApi } from '../api/printing';
import { usePrintCopies } from './use-print-copies';
import { usePrinterOnce } from './use-printer-once';

// Die Lesewege des Druckzustands werfen vertragsgemäß nicht. Tut es einer doch, ist das ein Fehler auf unserer Seite:
// Er geht über den Meldeweg der App (ADR 0060) mit Routen-Muster, nie still verschluckt. Erfundene Testdaten.

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000879';

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
});

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('Unerwartete Würfe der Druck-Lesewege', () => {
  it('meldet einen Wurf beim Laden der Exemplare mit dem Routen-Muster', async () => {
    const api: OrderPrintCopiesApi = {
      getOrderPrintCopies: () => Promise.reject(new TypeError('kaputt')),
    };

    const { result } = renderHook(() => usePrintCopies(api, ORDER_ID, null, () => undefined));
    await flush();

    expect(report).toHaveBeenCalledWith(
      'client.unexpected',
      expect.objectContaining({ route: '/api/orders/:id/print-copies' }),
    );
    expect(result.current.copies).toBeNull();
  });

  it('meldet einen Wurf beim einmaligen Lesen des Druckers mit dem Routen-Muster', async () => {
    const api: PrintingStatusApi = {
      getPrintingStatus: () => Promise.reject(new TypeError('kaputt')),
    };

    const { result } = renderHook(() => usePrinterOnce(api, () => undefined));
    await flush();

    expect(report).toHaveBeenCalledWith(
      'client.unexpected',
      expect.objectContaining({ route: '/api/printing/status' }),
    );
    expect(result.current).toBeNull();
  });
});
