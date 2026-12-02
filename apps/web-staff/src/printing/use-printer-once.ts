import { useEffect, useRef, useState } from 'react';
import type { PrinterState } from '@fluvo/schemas';
import type { PrintingStatusApi } from '../api/printing';
import { reportClientError } from '../error-report/client-error-report';

// Druckerzustand, einmal beim Einhängen gelesen (Bestätigung nach dem Anlegen). `null`, solange gelesen wird, ohne
// Schnittstelle oder wenn das Lesen scheitert: dann behauptet die Seite nichts zum Druck. Eine abgelaufene Sitzung
// geht nach oben.
export function usePrinterOnce(
  api: PrintingStatusApi | undefined,
  onSessionExpired: () => void,
): PrinterState | null {
  const [printer, setPrinter] = useState<PrinterState | null>(null);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  useEffect(() => {
    if (api === undefined) return undefined;
    let current = true;
    api.getPrintingStatus().then(
      (result) => {
        if (!current) return;
        if (result.status === 'ok') setPrinter(result.printing.printer);
        else if (result.status === 'session_expired') onExpiredRef.current();
      },
      (error: unknown) => {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt der Zustand unbekannt, gemeldet wird es (ADR 0060).
        reportClientError('client.unexpected', { error, route: '/api/printing/status' });
      },
    );
    return () => {
      current = false;
    };
  }, [api]);

  return printer;
}
