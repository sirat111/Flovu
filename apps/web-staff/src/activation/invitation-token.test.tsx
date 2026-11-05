import { afterEach, describe, expect, it } from 'vitest';
import { isActivationPath, takeInvitationTokenFromFragment } from './invitation-token';

// Der Einladungs-Token steht nur im Fragment (ADR 0050 Punkt 6). Er wird immer sofort aus der Adresse
// entfernt, auch wenn er kaputt ist, und das Format `#token=` des Geräte-Codes zählt hier nicht.

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

function at(url: string): void {
  window.history.replaceState(null, '', url);
}

describe('isActivationPath', () => {
  it('recognises the page with and without a trailing slash', () => {
    expect(isActivationPath('/einladung')).toBe(true);
    expect(isActivationPath('/einladung/')).toBe(true);
  });

  it('does not match other paths', () => {
    expect(isActivationPath('/')).toBe(false);
    expect(isActivationPath('/einladung/x')).toBe(false);
    expect(isActivationPath('/einladungen')).toBe(false);
  });
});

describe('takeInvitationTokenFromFragment', () => {
  it('reads the token and removes the fragment at once', () => {
    at('/einladung#t=abc_DEF-123');
    expect(takeInvitationTokenFromFragment()).toBe('abc_DEF-123');
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/einladung');
  });

  it('removes every other fragment too and reads nothing from it', () => {
    for (const fragment of ['#token=geraet', '#abc', '#t=']) {
      at(`/einladung${fragment}`);
      expect(takeInvitationTokenFromFragment()).toBeNull();
      expect(window.location.hash).toBe('');
    }
  });

  it('treats a broken encoding as no token and still removes it', () => {
    at('/einladung#t=%');
    expect(takeInvitationTokenFromFragment()).toBeNull();
    expect(window.location.hash).toBe('');
  });

  it('returns null without a fragment and leaves the address alone', () => {
    at('/einladung');
    expect(takeInvitationTokenFromFragment()).toBeNull();
    expect(window.location.pathname).toBe('/einladung');
  });
});
