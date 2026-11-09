import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyThemeChoice, readThemeChoice, saveThemeChoice, THEME_STORAGE_KEY } from './theme';

// Thema dieses Geräts (tokens.css: `data-theme` an der Wurzel, ohne Wert folgt es dem Gerät). Gespeichert wird
// nur die Wahl; was im Speicher steht, wird geprüft, bevor es gilt.

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset['theme'];
  vi.restoreAllMocks();
});

describe('readThemeChoice', () => {
  it('folgt ohne gespeicherte Wahl dem Gerät', () => {
    expect(readThemeChoice()).toBe('auto');
  });

  it('liest eine gespeicherte Wahl', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(readThemeChoice()).toBe('dark');
  });

  it('nimmt einen fremden Wert nicht an', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'purple');
    expect(readThemeChoice()).toBe('auto');
  });

  it('folgt dem Gerät, wenn der Speicher nicht lesbar ist', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readThemeChoice()).toBe('auto');
  });
});

describe('saveThemeChoice', () => {
  it('speichert die Wahl und meldet Erfolg', () => {
    expect(saveThemeChoice('light')).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('meldet, wenn der Speicher nichts annimmt', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(saveThemeChoice('dark')).toBe(false);
  });
});

describe('applyThemeChoice', () => {
  it('setzt hell und dunkel fest und gibt bei Auto an das Gerät zurück', () => {
    const root = document.documentElement;
    applyThemeChoice('dark');
    expect(root.dataset['theme']).toBe('dark');
    applyThemeChoice('light');
    expect(root.dataset['theme']).toBe('light');
    applyThemeChoice('auto');
    expect(root.hasAttribute('data-theme')).toBe(false);
  });
});
