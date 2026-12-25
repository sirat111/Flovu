// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { reloadApp } from './reload-app';

// Das Neuladen selbst kennt jsdom nicht; geprüft wird die Adresse, mit der die Seite neu lädt.

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('reloadApp', () => {
  it('führt von „Neue Bestellung“ zur Übersicht: Die gewählte Bestellart überlebt das Neuladen nicht', () => {
    window.history.replaceState({ merker: 1 }, '', '/neu');
    reloadApp();
    expect(window.location.pathname).toBe('/');
    expect(window.history.state).toBeNull();
  });

  it.each(['/heute', '/inhaber/speisekarte'])('lässt jede andere Seite stehen: %s', (path) => {
    window.history.replaceState(null, '', path);
    reloadApp();
    expect(window.location.pathname).toBe(path);
  });
});
