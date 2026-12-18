import { createLiveApi, openLiveStream } from '../api/live';
import type { LiveSetup } from './live-setup';
import { createTonePlayer, type ToneContext } from './tone-player';

// Die Live-Meldung mit den echten Mitteln des Browsers; `main.tsx` legt sie einmal für die ganze App an.

function openToneContext(): ToneContext | null {
  return typeof AudioContext === 'undefined' ? null : new AudioContext();
}

export function createBrowserLive(): LiveSetup {
  return {
    api: createLiveApi(),
    openStream: openLiveStream,
    tone: createTonePlayer(openToneContext),
    wakeLock: 'wakeLock' in navigator ? navigator.wakeLock : null,
    random: Math.random,
  };
}
