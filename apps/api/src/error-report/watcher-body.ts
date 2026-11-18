import {
  WatcherMessageSchema,
  WatcherStatusBodySchema,
  type WatcherContent,
  type WatcherMessage,
} from '@fluvo/schemas';

// Text einer Nachricht an den Waechter (ADR 0060 Abschnitt 8). Die Nachricht wird vor dem Versand streng gegen
// ihre Feldliste geprueft: ein Feld mehr (etwa eine ID) wirft, statt hinauszugehen. Bei `status_only` bleibt
// eine Probe als Probe erkennbar; jede andere Nachricht meldet einen Fehler.
export function watcherBody(message: WatcherMessage, content: WatcherContent): string {
  const checked = WatcherMessageSchema.parse(message);
  if (content === 'technical') return JSON.stringify(checked);
  return JSON.stringify(
    WatcherStatusBodySchema.parse({
      status: checked.message === 'probe' ? 'probe' : 'error',
      at: checked.last_at,
    }),
  );
}
