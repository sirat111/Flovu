import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrderPrintCopiesResponse } from '@fluvo/schemas';
import type { OrderPrintCopiesApi } from '../api/printing';
import { reportClientError } from '../error-report/client-error-report';

// Zustand je Bon-Exemplar einer Bestellung für ein Detailblatt: geladen, sobald die Stelle, die ihn zeigt, zu sehen ist
// (`enabled`), neu bei einem neuen Stand der Seite (`refreshKey`, der `checked_at` des Druckzustands) und auf Zuruf
// (`reload`, etwa nach einem Nachdruck). Scheitert ein Laden, bleibt der letzte Stand; `null`, solange keiner da ist.
// `version` ist die laufende Nummer des Ladens, dessen Antwort gerade gilt, gezählt beim Start; `started()` nennt die
// Nummer des zuletzt gestarteten. So erkennt ein Abschnitt, ob ein Stand erst nach seinem Nachdruck abgefragt wurde —
// eine Antwort, die schon vorher unterwegs war, kann den alten Stand bringen. Nach dem Abbau oder einem neueren Laden
// zählt eine Antwort nicht mehr.

export type PrintCopies = OrderPrintCopiesResponse['copies'];

const ROUTE = '/api/orders/:id/print-copies';

export function usePrintCopies(
  api: OrderPrintCopiesApi | undefined,
  orderId: string,
  refreshKey: string | null,
  onSessionExpired: () => void,
  enabled = true,
): {
  readonly copies: PrintCopies | null;
  readonly version: number;
  readonly started: () => number;
  readonly reload: () => void;
} {
  const [loaded, setLoaded] = useState<{
    readonly copies: PrintCopies | null;
    readonly version: number;
  }>({ copies: null, version: 0 });
  const [attempt, setAttempt] = useState(0);
  const startedRef = useRef(0);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  useEffect(() => {
    if (api === undefined || !enabled) return undefined;
    let current = true;
    startedRef.current += 1;
    const version = startedRef.current;
    api.getOrderPrintCopies(orderId).then(
      (result) => {
        if (!current) return;
        if (result.status === 'ok') {
          setLoaded({ copies: result.copies, version });
        } else if (result.status === 'session_expired') onExpiredRef.current();
      },
      (error: unknown) => {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt der letzte Stand stehen, gemeldet wird es (ADR 0060).
        reportClientError('client.unexpected', { error, route: ROUTE });
      },
    );
    return () => {
      current = false;
    };
  }, [api, orderId, refreshKey, attempt, enabled]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const started = useCallback(() => startedRef.current, []);
  return { copies: loaded.copies, version: loaded.version, started, reload };
}
