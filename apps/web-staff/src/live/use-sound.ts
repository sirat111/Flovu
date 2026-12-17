import { useEffect, useSyncExternalStore } from 'react';
import type { SoundState, TonePlayer } from './tone-player';

// Kennzeichen des Knopfs „Ton einschalten“: Er schaltet selbst frei und spielt vor.
export const SOUND_BUTTON = { 'data-sound-button': '' } as const;
const SOUND_BUTTON_SELECTOR = '[data-sound-button]';

// Ein Druck ohne Klick (Finger verrutscht, lang gedrückt) zählt nach dieser Zeit auch als Berührung.
export const TOUCH_WITHOUT_CLICK_MS = 300;

const NO_SOUND: Pick<TonePlayer, 'subscribe' | 'state'> = {
  subscribe: () => () => undefined,
  state: () => 'ready',
};

const onSoundButton = ({ target }: Event) =>
  target instanceof Element && target.closest(SOUND_BUTTON_SELECTOR) !== null;

// Zustand des Tons für die Hülle. Solange er nicht frei ist, schaltet ihn jede Berührung und jede Taste still frei:
// Browser erlauben das nur aus einer Handlung heraus. Eine Berührung zählt erst mit ihrem Klick, nicht schon beim
// Loslassen: Verschwände der Hinweis dazwischen, spränge der angetippte Knopf unter dem Finger weg.
export function useSound(tone: TonePlayer | undefined): SoundState {
  const { subscribe, state } = tone ?? NO_SOUND;
  const sound = useSyncExternalStore(subscribe, state);
  const closed = sound === 'checking' || sound === 'locked';
  useEffect(() => {
    if (tone === undefined || !closed) return undefined;
    let later: ReturnType<typeof setTimeout> | undefined;
    const unlock = (event: Event) => {
      clearTimeout(later);
      if (!onSoundButton(event)) tone.unlock();
    };
    const unlockLater = (event: Event) => {
      clearTimeout(later);
      if (!onSoundButton(event)) later = setTimeout(tone.unlock, TOUCH_WITHOUT_CLICK_MS);
    };
    document.addEventListener('click', unlock, true);
    document.addEventListener('keydown', unlock, true);
    document.addEventListener('pointerup', unlockLater, true);
    return () => {
      clearTimeout(later);
      document.removeEventListener('click', unlock, true);
      document.removeEventListener('keydown', unlock, true);
      document.removeEventListener('pointerup', unlockLater, true);
    };
  }, [tone, closed]);
  useEffect(() => {
    if (tone === undefined) return undefined;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tone.recheck();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [tone]);
  return sound;
}
