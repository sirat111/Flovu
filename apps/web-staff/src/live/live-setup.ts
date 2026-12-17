import type { LiveApi, OpenLiveStream } from '../api/live';
import type { TonePlayer } from './tone-player';
import type { WakeLockDevice } from './use-wake-lock';

// Was die Live-Meldung (ADR 0076) von Server und Gerät braucht, als ein Stück hereingereicht: Ohne es fragt, klingelt und
// zeigt die Hülle nichts davon.
export interface LiveSetup {
  readonly api: LiveApi;
  readonly openStream: OpenLiveStream;
  readonly tone: TonePlayer;
  // `null`: Der Browser kann den Bildschirm nicht anlassen.
  readonly wakeLock: WakeLockDevice | null;
  // Zufall zwischen 0 und 1.
  readonly random: () => number;
}
