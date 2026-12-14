import { useMemo, useState } from 'react';
import type { PrintingStatusResponse } from '@fluvo/schemas';
import type { PrintingStatusApi } from '../api/printing';
import {
  BACKGROUND_POLL_MS,
  BACKGROUND_UNKNOWN_AFTER_MS,
  useBackgroundPoll,
  type PollAnswer,
} from '../connectivity/use-background-poll';

// Druckzustand des Restaurants für die Hinweise oben auf Übersicht und „Heute“: einmal für die ganze Hülle abgefragt.
// Takt, Ruhe und die Frist bis „unbekannt“ regelt `useBackgroundPoll`; der letzte Stand bleibt bis zur nächsten
// gelungenen Antwort stehen.

export const PRINT_STATUS_POLL_MS = BACKGROUND_POLL_MS;
export const PRINT_STATUS_UNKNOWN_AFTER_MS = BACKGROUND_UNKNOWN_AFTER_MS;

export interface PrintStatusView {
  // Letzter guter Stand; `null`, solange keiner da ist.
  readonly status: PrintingStatusResponse | null;
  // Seit wann der Stand nicht abrufbar ist (ISO, UTC); `null`, solange er frisch genug ist.
  readonly unknownSince: string | null;
}

// Was Detailblatt und Ebenen über den Drucker wissen dürfen: Ist der Stand unbekannt, nichts — sie versprechen dann
// nichts und nennen keinen veralteten Zustand.
export function knownPrintStatus(view: PrintStatusView | undefined): PrintingStatusResponse | null {
  return view === undefined || view.unknownSince !== null ? null : view.status;
}

export interface PrintStatusOptions {
  readonly onSessionExpired?: (() => void) | undefined;
  // Ohne Verbindung (Verbindungszustand der App) wird nicht gefragt.
  readonly offline?: boolean | undefined;
  // Die Hülle zeigt gerade keinen Hinweis zum Druck.
  readonly paused?: boolean | undefined;
  // Uhr in Millisekunden; hereingereicht, damit Tests sie führen.
  readonly now?: (() => number) | undefined;
}

const ROUTE = '/api/printing/status';

export function usePrintStatus(
  api: PrintingStatusApi | undefined,
  options: PrintStatusOptions = {},
): PrintStatusView {
  const [status, setStatus] = useState<PrintingStatusResponse | null>(null);
  const ask = useMemo(
    () =>
      api === undefined
        ? undefined
        : async (): Promise<PollAnswer<PrintingStatusResponse>> => {
            const result = await api.getPrintingStatus();
            return result.status === 'ok' ? { status: 'ok', value: result.printing } : result;
          },
    [api],
  );
  const { unknownSince } = useBackgroundPoll(ask, { ...options, route: ROUTE, onValue: setStatus });
  return useMemo(() => ({ status, unknownSince }), [status, unknownSince]);
}
