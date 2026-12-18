import { reportClientError } from '../error-report/client-error-report';
import { callbackSamples, ringSamples } from './tones';

// Der Tonspieler des Geräts (Web Audio, ADR 0076). Einer für die ganze App: Was eine Berührung freigegeben hat, bleibt
// über einen Personenwechsel hinweg frei. Viele Browser erlauben Ton erst nach einer Berührung. Das steht hier fest,
// bevor das erste Mal etwas klingelt, damit die Hülle es rechtzeitig sagen kann.

// `checking`: noch offen, ob der Browser Ton erlaubt. `locked`: erst nach einer Berührung. `broken`: dieses Gerät kann es
// nicht.
export type SoundState = 'checking' | 'ready' | 'locked' | 'broken';

// Was der Spieler von Web Audio braucht.
export interface ToneBuffer {
  getChannelData(channel: number): Float32Array<ArrayBuffer>;
}
export interface ToneSource {
  buffer: ToneBuffer | null;
  loop: boolean;
  connect(destination: object): unknown;
  start(): void;
  stop(): void;
}
export interface ToneContext {
  readonly state: string;
  readonly sampleRate: number;
  readonly destination: object;
  createBuffer(channels: number, length: number, sampleRate: number): ToneBuffer;
  createBufferSource(): ToneSource;
  resume(): Promise<void>;
  addEventListener(type: 'statechange', listener: () => void): void;
}

export interface TonePlayer {
  // Der erste Zuhörer legt den Ton an; vorher (Anmeldung, Inhaber-Bereich) gibt es keinen.
  readonly subscribe: (listener: () => void) => () => void;
  readonly state: () => SoundState;
  // Der Tab ist wieder zu sehen: Das System kann den Ton inzwischen angehalten haben.
  readonly recheck: () => void;
  // Aus einer Berührung oder Taste heraus: still freischalten.
  readonly unlock: () => void;
  // „Ton einschalten“: freischalten und kurz vorspielen.
  readonly enable: () => void;
  // Klingelt, bis losgelassen wird. Mehrere Halter ergeben einen Ton.
  readonly ring: () => () => void;
  // Der kurze Einzelton: neuer Rückruf, oder der Stand ist nicht mehr abrufbar.
  readonly playCallback: () => void;
}

// Auch ein erlaubter Ton beginnt als angehalten; bis er läuft, vergeht am Rechner bis zu einer halben Sekunde, am Tablet
// eher mehr. So lange blitzt kein Hinweis auf.
export const SOUND_CHECK_MS = 2_000;

export function createTonePlayer(createContext: () => ToneContext | null): TonePlayer {
  let context: ToneContext | null = null;
  let state: SoundState = 'checking';
  let grace: ReturnType<typeof setTimeout> | null = null;
  let holders = 0;
  let loop: ToneSource | null = null;
  let previewWanted = false;
  const listeners = new Set<() => void>();

  const become = (next: SoundState) => {
    if (state === next) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const endGrace = () => {
    if (grace !== null) clearTimeout(grace);
    grace = null;
  };
  // Ohne Wiederholung: Ein Gerät ohne Ton wird nicht durch Versuche wieder eines mit Ton.
  const fail = (error?: unknown) => {
    if (state === 'broken') return;
    endGrace();
    loop = null;
    reportClientError('client.sound_unavailable', error === undefined ? {} : { error });
    become('broken');
  };

  const play = (samplesFor: (sampleRate: number) => Float32Array<ArrayBuffer>, looped: boolean) => {
    if (context === null) return null;
    try {
      const samples = samplesFor(context.sampleRate);
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.getChannelData(0).set(samples);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = looped;
      source.connect(context.destination);
      source.start();
      return source;
    } catch (error) {
      fail(error);
      return null;
    }
  };

  const syncLoop = () => {
    if (holders > 0 && state === 'ready') loop ??= play(ringSamples, true);
    if (holders === 0 && loop !== null) {
      loop.stop();
      loop = null;
    }
  };

  // Läuft der Ton, ist er frei; sonst bekommt er eine kurze Frist.
  const check = () => {
    if (context === null || state === 'broken') return;
    if (context.state === 'running') {
      endGrace();
      become('ready');
      syncLoop();
      if (previewWanted && loop === null) play(ringSamples, false);
      previewWanted = false;
    } else if (context.state === 'closed') {
      fail();
    } else {
      grace ??= setTimeout(() => {
        grace = null;
        previewWanted = false;
        if (context?.state !== 'running') become('locked');
      }, SOUND_CHECK_MS);
    }
  };

  const resume = () => {
    if (context === null || state === 'broken') return;
    check();
    if (context.state === 'running') return;
    // Ohne Berührung bleibt das im Browser offen oder wird abgelehnt: Beides heißt gesperrt, und das sagt die Frist.
    context.resume().then(check, () => undefined);
  };

  const start = () => {
    if (context !== null || state === 'broken') return;
    try {
      context = createContext();
    } catch (error) {
      fail(error);
      return;
    }
    if (context === null) {
      fail();
      return;
    }
    context.addEventListener('statechange', check);
    resume();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      start();
      return () => listeners.delete(listener);
    },
    state: () => state,
    recheck: resume,
    unlock: resume,
    enable() {
      previewWanted = true;
      resume();
    },
    ring() {
      holders += 1;
      syncLoop();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holders -= 1;
        syncLoop();
      };
    },
    playCallback() {
      if (state === 'ready') play(callbackSamples, false);
    },
  };
}
