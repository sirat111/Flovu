import { LIVE_STREAM_EVENTS, LIVE_STREAM_SILENCE_MS } from '@fluvo/schemas';
import type { LiveStreamSource, OpenLiveStream } from '../api/live';
import { reportClientError } from '../error-report/client-error-report';

// Hält die offene Leitung des Servers (ADR 0076). Reißt sie ab, verbindet der Browser selbst neu. Nach einer Absage mit
// Fehlerstatus gibt er endgültig auf; dann gibt es hier später einen neuen Versuch, gestreut, damit nach einem Neustart
// des Servers nicht alle Tablets im selben Augenblick kommen. Eine Leitung ohne Herzschlag gilt als tot, auch wenn der
// Browser sie noch für offen hält (WLAN gewechselt, Proxy hängt).

export const STREAM_RETRY_MS = 30_000;
export const STREAM_RETRY_SPREAD_MS = 10_000;

// `EventSource.CLOSED`; die Klasse selbst fehlt in manchen Umgebungen.
const CLOSED = 2;

export interface LiveStreamOptions {
  readonly open: OpenLiveStream;
  // Zufall zwischen 0 und 1.
  readonly random: () => number;
  // Der Stand lohnt eine Abfrage.
  readonly onSignal: () => void;
  // Eine stehende Leitung heißt: Signale kommen an.
  readonly onStanding: (standing: boolean) => void;
}

export function keepLiveStream({
  open,
  random,
  onSignal,
  onStanding,
}: LiveStreamOptions): () => void {
  let source: LiveStreamSource | null = null;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const drop = () => {
    clearTimeout(silence);
    source?.close();
    source = null;
  };
  const lose = () => {
    drop();
    onStanding(false);
  };
  const retryLater = () => {
    retry = setTimeout(connect, STREAM_RETRY_MS + random() * STREAM_RETRY_SPREAD_MS);
  };
  const listen = () => {
    clearTimeout(silence);
    silence = setTimeout(() => {
      lose();
      connect();
    }, LIVE_STREAM_SILENCE_MS);
  };

  function connect() {
    let opened: LiveStreamSource | null;
    try {
      opened = open();
    } catch (error) {
      reportClientError('client.unexpected', { error, route: '/api/live/stream' });
      retryLater();
      return;
    }
    if (opened === null) return;
    const current = opened;
    source = current;
    // Ein Ereignis einer schon aufgegebenen Leitung zählt nicht mehr.
    const on = (type: string, handle: () => void) =>
      current.addEventListener(type, () => {
        if (source === current) handle();
      });
    on(LIVE_STREAM_EVENTS.ready, () => {
      listen();
      onStanding(true);
      onSignal();
    });
    on(LIVE_STREAM_EVENTS.reload, () => {
      listen();
      onSignal();
    });
    on(LIVE_STREAM_EVENTS.beat, listen);
    on('error', () => {
      if (current.readyState !== CLOSED) {
        onStanding(false);
        return;
      }
      lose();
      retryLater();
    });
    listen();
  }

  connect();
  return () => {
    clearTimeout(retry);
    drop();
  };
}
