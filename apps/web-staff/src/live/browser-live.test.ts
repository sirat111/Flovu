// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserLive } from './browser-live';

// Verdrahtung mit dem Browser: Fehlt dort etwas, startet die App trotzdem.

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Live-Meldung im Browser', () => {
  it('kommt ohne Ton, Leitung und Bildschirmsperre des Browsers aus', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('EventSource', undefined);
    const live = createBrowserLive();
    expect(live.openStream()).toBeNull();
    expect(live.wakeLock).toBeNull();
    live.tone.subscribe(() => undefined);
    expect(live.tone.state()).toBe('broken');
  });

  it('legt den Ton des Browsers erst an, wenn die Hülle ihn braucht', () => {
    const created = vi.fn<() => void>();
    class FakeAudioContext {
      readonly state = 'running';
      constructor() {
        created();
      }
      addEventListener() {}
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const { tone } = createBrowserLive();
    expect(created).not.toHaveBeenCalled();
    tone.subscribe(() => undefined);
    expect(created).toHaveBeenCalledTimes(1);
    expect(tone.state()).toBe('ready');
  });

  // Ob sie angelegt wird, entscheidet `planStart`: im Betreiber-Zugriff nicht (eigener Test dort).
  it('ist im Einstieg der App eingeschaltet', () => {
    const entry = readFileSync(join(import.meta.dirname, '../main.tsx'), 'utf8');
    expect(entry).toContain('createLive: createBrowserLive');
    expect(entry).toContain('{ live: start.live }');
  });
});
