import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_STREAM_BEAT_MS, LIVE_STREAM_SILENCE_MS } from '@fluvo/schemas';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import { fakeStreams } from './live.test-support';
import { STREAM_RETRY_MS, STREAM_RETRY_SPREAD_MS, keepLiveStream } from './live-stream';

// Die offene Leitung (ADR 0076) hält sich selbst. Sie ist nur ein Anstoß; die Richtigkeit hängt an der Abfrage. Die Uhr
// ist gefälscht, der Zufall hereingereicht.

function setup(random = 0) {
  const streams = fakeStreams();
  const onSignal = vi.fn<() => void>();
  const standing: boolean[] = [];
  const close = keepLiveStream({
    open: streams.open,
    random: () => random,
    onSignal,
    onStanding: (value) => standing.push(value),
  });
  return { streams, onSignal, close, stands: () => standing[standing.length - 1] ?? false };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  installClientErrorReporter(null);
  vi.useRealTimers();
});

describe('offene Leitung', () => {
  it('steht erst nach „ready“ und stößt bei „ready“ und „reload“ an, nicht bei „beat“', () => {
    const { streams, onSignal, stands } = setup();
    expect(streams.opened).toHaveLength(1);
    streams.last().emit('beat');
    expect(stands()).toBe(false);
    expect(onSignal).not.toHaveBeenCalled();
    streams.last().emit('ready');
    expect(stands()).toBe(true);
    expect(onSignal).toHaveBeenCalledTimes(1);
    streams.last().emit('reload');
    expect(onSignal).toHaveBeenCalledTimes(2);
  });

  it('steht nach einem Abriss nicht mehr, bis der Browser neu verbunden hat', () => {
    const { streams, stands } = setup();
    streams.last().emit('ready');
    streams.last().interrupt();
    expect(stands()).toBe(false);
    expect(streams.opened).toHaveLength(1);
    streams.last().emit('ready');
    expect(stands()).toBe(true);
  });

  it.each([
    [0, STREAM_RETRY_MS],
    [0.5, STREAM_RETRY_MS + STREAM_RETRY_SPREAD_MS / 2],
  ])('versucht es nach endgültigem Schließen gestreut neu (Zufall %d)', (random, after) => {
    const { streams, stands } = setup(random);
    streams.last().emit('ready');
    streams.last().reject();
    expect(stands()).toBe(false);
    vi.advanceTimersByTime(after - 1);
    expect(streams.opened).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(streams.opened).toHaveLength(2);
    streams.last().emit('ready');
    expect(stands()).toBe(true);
  });

  it('schließt eine verstummte Leitung und verbindet neu', () => {
    const { streams, stands } = setup();
    streams.last().emit('ready');
    for (let beats = 0; beats < 4; beats += 1) {
      vi.advanceTimersByTime(LIVE_STREAM_BEAT_MS);
      streams.last().emit('beat');
    }
    expect(streams.opened).toHaveLength(1);
    vi.advanceTimersByTime(LIVE_STREAM_SILENCE_MS - 1);
    expect(stands()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(stands()).toBe(false);
    expect(streams.opened).toHaveLength(2);
    expect(streams.live()).toEqual([streams.last()]);
  });

  it('gibt auch eine Leitung auf, die nie antwortet', () => {
    const { streams } = setup();
    vi.advanceTimersByTime(LIVE_STREAM_SILENCE_MS);
    expect(streams.opened).toHaveLength(2);
    expect(streams.live()).toHaveLength(1);
  });

  it('schließt und versucht es danach nicht mehr', () => {
    const { streams, close, onSignal } = setup();
    const first = streams.last();
    close();
    expect(streams.live()).toEqual([]);
    first.emit('reload');
    vi.advanceTimersByTime(10 * LIVE_STREAM_SILENCE_MS);
    expect(streams.opened).toHaveLength(1);
    expect(onSignal).not.toHaveBeenCalled();
  });

  it('bricht einen geplanten Versuch beim Schließen ab', () => {
    const { streams, close } = setup();
    streams.last().reject();
    close();
    vi.advanceTimersByTime(10 * STREAM_RETRY_MS);
    expect(streams.opened).toHaveLength(1);
  });

  it('kommt ohne `EventSource` aus und meldet einen unerwarteten Fehler beim Öffnen', () => {
    const none = vi.fn<() => void>();
    const closeNone = keepLiveStream({
      open: () => null,
      random: () => 0,
      onSignal: none,
      onStanding: none,
    });
    closeNone();
    expect(none).not.toHaveBeenCalled();

    const report = vi.fn<ClientErrorReporter['report']>();
    installClientErrorReporter({ report });
    const error = new DOMException('blocked', 'SecurityError');
    let tries = 0;
    const close = keepLiveStream({
      open: () => {
        tries += 1;
        throw error;
      },
      random: () => 0,
      onSignal: none,
      onStanding: none,
    });
    expect(report).toHaveBeenCalledWith('client.unexpected', { error, route: '/api/live/stream' });
    vi.advanceTimersByTime(STREAM_RETRY_MS);
    expect(tries).toBe(2);
    close();
  });
});
