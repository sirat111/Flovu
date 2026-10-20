import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEVICE_TOKEN_STORAGE_KEY,
  clearDeviceCode,
  readDeviceCode,
  takeDeviceCodeFromFragment,
  writeDeviceCode,
} from './device-token';

// Geräte-Code im Browser (ADR 0037 D1, Review): Schreiben meldet Erfolg/Misserfolg (privater Modus),
// das Fragment wird immer aus der Adresse entfernt — auch ein kaputtes `#token=%` gilt als „kein Code".

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('device code storage', () => {
  it('stores a code and reports success', () => {
    expect(writeDeviceCode('geraet-erfunden')).toBe(true);
    expect(readDeviceCode()).toBe('geraet-erfunden');
  });

  it('reports failure when localStorage cannot store (e.g. private mode)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(writeDeviceCode('geraet-erfunden')).toBe(false);
  });

  it('reads null when nothing is stored and after clearing', () => {
    expect(readDeviceCode()).toBeNull();
    writeDeviceCode('geraet-erfunden');
    clearDeviceCode();
    expect(readDeviceCode()).toBeNull();
  });
});

describe('device code from the set-up link fragment', () => {
  it('reads #token and removes it from the address immediately', () => {
    window.history.replaceState(null, '', '/#token=geraet-erfunden');
    expect(takeDeviceCodeFromFragment()).toBe('geraet-erfunden');
    expect(window.location.hash).toBe('');
  });

  it('treats a broken fragment (#token=%) as no code but still clears the address', () => {
    window.history.replaceState(null, '', '/#token=%');
    expect(takeDeviceCodeFromFragment()).toBeNull();
    expect(window.location.hash).toBe('');
  });

  it('returns null without a token fragment and does not touch unrelated storage', () => {
    window.history.replaceState(null, '', '/');
    expect(takeDeviceCodeFromFragment()).toBeNull();
    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBeNull();
  });
});
