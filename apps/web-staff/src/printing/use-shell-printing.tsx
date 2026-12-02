import type { ReactNode } from 'react';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import type { PrintingStatusApi } from '../api/printing';
import type { ShellView } from '../view-url';
import { PrintStatusAlert } from './PrintStatusNotes';
import type { PrintNotePage } from './print-status-texts';
import { usePrintStatus, type PrintStatusView } from './use-print-status';

// Druckzustand einmal für die ganze Hülle: ein Seitenwechsel zwischen Übersicht und „Heute“ fragt nicht neu und sagt
// nichts doppelt an. Ohne Verbindung (Verbindungszustand der App) und auf „Neue Bestellung“ (dort steht kein Hinweis)
// ruht die Abfrage. `view` ist `undefined` ohne Schnittstelle: dann steht nirgends ein Hinweis zum Druck.

export interface ShellPrinting {
  readonly view: PrintStatusView | undefined;
  readonly paused: boolean;
  // Seite, deren Wortlaut die Ansage nimmt.
  readonly page: PrintNotePage;
}

export function useShellPrinting(
  api: PrintingStatusApi | undefined,
  connection: ConnectionStatus,
  shown: ShellView,
  onSessionExpired: () => void,
): ShellPrinting {
  const paused = shown === 'new';
  const view = usePrintStatus(api, { onSessionExpired, offline: isOffline(connection), paused });
  return {
    view: api === undefined ? undefined : view,
    paused,
    page: shown === 'today' ? 'today' : 'orders',
  };
}

// Die Ansage der Hülle; steht außerhalb jedes inerten Bereichs. Mit offenem Blatt sagt das Blatt an (`print-said`),
// deshalb umschließt sie die Seiten.
export function ShellPrintAlert({
  printing,
  timezone,
  children,
}: {
  readonly printing: ShellPrinting;
  readonly timezone: string;
  readonly children: ReactNode;
}) {
  if (printing.view === undefined) return children;
  return (
    <PrintStatusAlert
      status={printing.view.status}
      unknownSince={printing.view.unknownSince}
      timezone={timezone}
      paused={printing.paused}
      page={printing.page}
    >
      {children}
    </PrintStatusAlert>
  );
}
