import { vi } from 'vitest';
import type { LiveState } from '@fluvo/schemas';
import type {
  GetLiveStateResult,
  LiveApi,
  LiveStreamSource,
  SendSignOfLifeResult,
} from '../api/live';
import type { SoundState, ToneBuffer, ToneContext, TonePlayer, ToneSource } from './tone-player';
import type { WakeLockDevice, WakeLockSentinelLike } from './use-wake-lock';

// Ersatz für Server, Leitung, Ton und Bildschirmsperre. Erfundene Kennungen.

export function callbackId(n: number): string {
  return `0c0c0c0c-0c0c-4c0c-8c0c-${String(n).padStart(12, '0')}`;
}

export function liveState(overrides: Partial<LiveState> = {}): LiveState {
  const ids = overrides.open_callback_ids ?? [];
  return {
    orders_revision: 'orders-1',
    callbacks_revision: 'callbacks-1',
    ringing_count: 0,
    open_callback_ids: ids,
    open_callback_count: ids.length,
    checked_at: '2026-10-06T17:42:00.000Z',
    ...overrides,
  };
}

// Der Server antwortet mit dem Stand, den der Test zuletzt gesetzt hat. `hold` lässt Abfragen offen, bis `release`.
export function fakeLiveApi(first: LiveState | GetLiveStateResult = liveState()) {
  const resultOf = (answer: LiveState | GetLiveStateResult): GetLiveStateResult =>
    'status' in answer ? answer : { status: 'ok', state: { ...answer } };
  let answer = resultOf(first);
  let calls = 0;
  let held: ((result: GetLiveStateResult) => void)[] | null = null;
  let signAnswer: SendSignOfLifeResult = { status: 'ok', counts: true };
  let signs = 0;
  const api: LiveApi = {
    getLiveState() {
      calls += 1;
      const waiting = held;
      return waiting === null
        ? Promise.resolve(answer)
        : new Promise((resolve) => waiting.push(resolve));
    },
    sendSignOfLife() {
      signs += 1;
      return Promise.resolve(signAnswer);
    },
  };
  return {
    api,
    calls: () => calls,
    // So viele Lebenszeichen sind beim Server angekommen, und so antwortet er auf die nächsten.
    signs: () => signs,
    answerSigns(next: SendSignOfLifeResult) {
      signAnswer = next;
    },
    set(next: LiveState | GetLiveStateResult) {
      answer = resultOf(next);
    },
    hold() {
      held = [];
    },
    release(result: LiveState | GetLiveStateResult) {
      const waiting = held ?? [];
      held = null;
      for (const resolve of waiting) resolve(resultOf(result));
    },
  };
}

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

export interface FakeSource extends LiveStreamSource {
  readonly closed: boolean;
  emit(type: 'ready' | 'reload' | 'beat'): void;
  // Die Verbindung reißt ab; der Browser verbindet selbst neu.
  interrupt(): void;
  // Fehlerstatus des Servers: Der Browser gibt endgültig auf.
  reject(): void;
}

export function fakeStreams() {
  const opened: FakeSource[] = [];
  const open = (): FakeSource => {
    const listeners = new Map<string, (() => void)[]>();
    const fire = (type: string) => {
      for (const listener of listeners.get(type) ?? []) listener();
    };
    let readyState = CONNECTING;
    const source: FakeSource = {
      get readyState() {
        return readyState;
      },
      get closed() {
        return readyState === CLOSED;
      },
      addEventListener(type, listener) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      close() {
        readyState = CLOSED;
      },
      emit(type) {
        readyState = OPEN;
        fire(type);
      },
      interrupt() {
        readyState = CONNECTING;
        fire('error');
      },
      reject() {
        readyState = CLOSED;
        fire('error');
      },
    };
    opened.push(source);
    return source;
  };
  return {
    open,
    opened,
    live: () => opened.filter((source) => !source.closed),
    last(): FakeSource {
      const source = opened[opened.length - 1];
      if (source === undefined) throw new Error('keine Leitung geöffnet');
      return source;
    },
  };
}

export interface FakeToneSource extends ToneSource {
  readonly playing: boolean;
}

export function fakeToneContext(initial: 'running' | 'suspended' = 'running') {
  let state = initial as string;
  // Vor einer Berührung bleibt `resume` im Browser einfach offen.
  let allowed = initial === 'running';
  const listeners: (() => void)[] = [];
  const pending: (() => void)[] = [];
  const sources: FakeToneSource[] = [];
  const become = (next: string) => {
    state = next;
    for (const listener of listeners) listener();
    if (next === 'running') for (const resolve of pending.splice(0)) resolve();
  };
  const context: ToneContext = {
    get state() {
      return state;
    },
    sampleRate: 8_000,
    destination: {},
    createBuffer(_channels, length): ToneBuffer {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
    createBufferSource() {
      let playing = false;
      const source: FakeToneSource = {
        buffer: null,
        loop: false,
        connect: () => undefined,
        start() {
          playing = true;
        },
        stop() {
          playing = false;
        },
        get playing() {
          return playing;
        },
      };
      sources.push(source);
      return source;
    },
    resume() {
      if (state === 'running') return Promise.resolve();
      if (allowed) {
        become('running');
        return Promise.resolve();
      }
      return new Promise((resolve) => pending.push(resolve));
    },
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
  };
  return {
    context,
    sources,
    loops: () => sources.filter((source) => source.loop && source.playing),
    shots: () => sources.filter((source) => !source.loop),
    // Was die Person tun darf, ändert sich mit der ersten Berührung.
    allow() {
      allowed = true;
    },
    forbid() {
      allowed = false;
    },
    become,
  };
}

// Tonspieler für die Tests der Hülle: merkt sich, was klänge.
export function fakeTone(initial: SoundState = 'ready') {
  let state = initial;
  let holders = 0;
  const listeners = new Set<() => void>();
  const set = (next: SoundState) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const player = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    state: () => state,
    recheck: vi.fn<() => void>(),
    unlock: vi.fn<() => void>(() => {
      if (state === 'locked') set('ready');
    }),
    enable: vi.fn<() => void>(() => {
      if (state === 'locked') set('ready');
    }),
    ring: () => {
      holders += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holders -= 1;
      };
    },
    playCallback: vi.fn<() => void>(),
  } satisfies TonePlayer;
  return { player, set, rings: () => holders };
}

export function fakeWakeLock(answer: 'granted' | 'refused' = 'granted') {
  const held = new Set<WakeLockSentinelLike>();
  let requests = 0;
  let onRelease: (() => void)[] = [];
  const device: WakeLockDevice = {
    request() {
      requests += 1;
      if (answer === 'refused') {
        return Promise.reject(new DOMException('refused', 'NotAllowedError'));
      }
      const sentinel: WakeLockSentinelLike = {
        addEventListener: (_type, listener) => onRelease.push(listener),
        release() {
          held.delete(sentinel);
          return Promise.resolve();
        },
      };
      held.add(sentinel);
      return Promise.resolve(sentinel);
    },
  };
  return {
    device,
    requests: () => requests,
    held: () => held.size,
    // Das System gibt frei (verborgener Tab, schwacher Akku).
    releaseBySystem() {
      held.clear();
      const listeners = onRelease;
      onRelease = [];
      for (const listener of listeners) listener();
    },
  };
}
