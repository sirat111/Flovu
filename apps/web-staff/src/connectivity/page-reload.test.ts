import { describe, expect, it } from 'vitest';
import {
  firstLoadFailureView,
  initialTrack,
  nextTrack,
  pageSpeaks,
  returnedSince,
  stampOf,
  type ChangeTrack,
  type OutageChanges,
} from './page-reload';
import type { ConnectionStatus } from './connectivity';

// Reine Regeln für das Laden einer Seite bei wechselnder Verbindung: Wechsel zählen (ohne „wird geprüft“),
// Ansage nur ohne Wechsel seit dem Auslösen, Rückkehr erkennen, Ersatz für eine gescheiterte erste Liste.

function walk(start: ConnectionStatus, ...steps: ConnectionStatus[]): ChangeTrack {
  return steps.reduce(nextTrack, initialTrack(start));
}

function changes(count: number, backCount: number, settled = true): OutageChanges {
  return { count, backCount, settled };
}

describe('nextTrack', () => {
  it('zählt nichts, solange der feste Zustand gleich bleibt — auch über „wird geprüft“ hinweg', () => {
    const track = walk('online', 'checking', 'online', 'checking', 'online');
    expect(track).toEqual({ last: 'online', count: 0, backCount: 0 });
  });

  it('zählt den Wechsel nach offline und die Rückkehr', () => {
    expect(walk('online', 'checking', 'offline')).toEqual({
      last: 'offline',
      count: 1,
      backCount: 0,
    });
    expect(walk('online', 'offline', 'online')).toEqual({ last: 'online', count: 2, backCount: 1 });
  });

  it('zählt offline → gestört als Wechsel, aber nicht als Rückkehr', () => {
    expect(walk('offline', 'degraded')).toEqual({ last: 'degraded', count: 1, backCount: 0 });
  });

  it('zählt die Rückkehr aus „gestört“ auch über „wird geprüft“ hinweg', () => {
    expect(walk('degraded', 'checking', 'online')).toEqual({
      last: 'online',
      count: 1,
      backCount: 1,
    });
  });

  it('beginnt bei „wird geprüft“ wie online', () => {
    expect(initialTrack('checking')).toEqual({ last: 'online', count: 0, backCount: 0 });
  });

  it('liefert denselben Stand zurück, wenn sich nichts ändert', () => {
    const track = initialTrack('offline');
    expect(nextTrack(track, 'offline')).toBe(track);
    expect(nextTrack(track, 'checking')).toBe(track);
  });
});

describe('pageSpeaks', () => {
  it('spricht, wenn die Verbindung feststeht und sich seit dem Auslösen nicht geändert hat', () => {
    expect(pageSpeaks(stampOf(changes(2, 1)), changes(2, 1))).toBe(true);
  });

  it('schweigt, wenn die Hülle seit dem Auslösen einen Wechsel angesagt hat', () => {
    expect(pageSpeaks(stampOf(changes(2, 1)), changes(3, 1))).toBe(false);
  });

  it('schweigt, solange die Verbindung geprüft wird', () => {
    expect(pageSpeaks(stampOf(changes(2, 1)), changes(2, 1, false))).toBe(false);
  });
});

describe('returnedSince', () => {
  it('erkennt eine Rückkehr seit dem Auslösen', () => {
    expect(returnedSince(stampOf(changes(1, 0)), changes(2, 1))).toBe(true);
  });

  it('erkennt keine, wenn nur ein Ausfall dazukam', () => {
    expect(returnedSince(stampOf(changes(0, 0)), changes(1, 0))).toBe(false);
  });
});

describe('firstLoadFailureView', () => {
  it('zeigt online die Fehlerfläche', () => {
    expect(firstLoadFailureView('online', false)).toBe('failure');
  });

  it('zeigt offline und gestört nur die Papier-Meldung', () => {
    expect(firstLoadFailureView('offline', false)).toBe('paper');
    expect(firstLoadFailureView('degraded', false)).toBe('paper');
  });

  it('zeigt während der Prüfung und bei offener Rückkehr den Ladehinweis', () => {
    expect(firstLoadFailureView('checking', false)).toBe('loading');
    expect(firstLoadFailureView('online', true)).toBe('loading');
  });
});
