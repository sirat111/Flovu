import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BACKGROUND_POLL_MS,
  BACKGROUND_UNKNOWN_AFTER_MS,
  useBackgroundPoll,
  type PollAnswer,
} from '../connectivity/use-background-poll';
import { reportClientError } from '../error-report/client-error-report';
import type { LiveSetup } from './live-setup';

// Lebenszeichen des Annahme-Tablets (ADR 0013): Solange die Annahme angemeldet und sichtbar offen steht, sagt das Gerät
// dem Server alle 30 s, dass hier jemand Bestellungen sehen kann. Bei verborgenem Tab, gesperrtem Bildschirm, ohne
// Verbindung und solange der Stand der Bestellungen nicht abrufbar ist, schweigt es, denn dann sieht sie niemand. Zählt
// das Zeichen dieses Geräts nicht (kein Annahme-Tablet), hört es auf; ein gesperrtes Gerät hat keine Anmeldung mehr.

export const SIGN_OF_LIFE_MS = BACKGROUND_POLL_MS;

const ROUTE = '/api/devices/sign-of-life';

export interface SignOfLifeOptions {
  readonly offline: boolean;
  // Der Stand der Bestellungen ist nicht abrufbar: Es klingelt nichts.
  readonly blind: boolean;
  readonly onSessionExpired: () => void;
}

export function useSignOfLife(
  live: LiveSetup | undefined,
  { offline, blind, onSessionExpired }: SignOfLifeOptions,
): void {
  const [counts, setCounts] = useState(true);
  const send = useMemo(
    () =>
      live === undefined || !counts
        ? undefined
        : async (): Promise<PollAnswer<boolean>> => {
            const result = await live.api.sendSignOfLife();
            return result.status === 'ok' ? { status: 'ok', value: result.counts } : result;
          },
    [live, counts],
  );
  const { unknownSince } = useBackgroundPoll(send, {
    route: ROUTE,
    onValue: useCallback((value: boolean) => setCounts(value), []),
    onSessionExpired,
    offline,
    paused: blind,
    intervalMs: SIGN_OF_LIFE_MS,
    unknownAfterFailingMs: BACKGROUND_UNKNOWN_AFTER_MS,
  });

  // Die Verbindung steht, aber der Server nimmt kein Zeichen an: Gleich gilt das Restaurant als nicht erreichbar, und die
  // Telefon-KI gibt jeden Anruf weiter. Das Tablet zeigt davon nichts, deshalb geht es an den Fehler-Meldeweg.
  const unheard = unknownSince !== null;
  useEffect(() => {
    if (unheard) reportClientError('client.sign_of_life_failed', { route: ROUTE });
  }, [unheard]);
}
