import { useEffect } from 'react';
import { keepLiveStream, type LiveStreamOptions } from './live-stream';
import type { LiveSetup } from './live-setup';

// Die offene Leitung der Hülle, solange `enabled`. Ob sie steht, sagt `onStanding`: Danach richtet sich der Takt der
// Abfrage. Beide Rückrufe müssen stabil sein, sonst verbände jedes Zeichnen neu.
export function useLiveStream(
  live: LiveSetup | undefined,
  enabled: boolean,
  { onSignal, onStanding }: Pick<LiveStreamOptions, 'onSignal' | 'onStanding'>,
): void {
  useEffect(() => {
    if (live === undefined || !enabled) return undefined;
    const { openStream: open, random } = live;
    const close = keepLiveStream({ open, random, onSignal, onStanding });
    return () => {
      close();
      onStanding(false);
    };
  }, [live, enabled, onSignal, onStanding]);
}
