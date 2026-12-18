// Testhelfer: Gegenprobe, dass jede Testdatei mit sauberem Browser-Zustand startet. Mehrere gleich gebaute
// Dateien rufen `describeFreshBrowserState` auf; jede prüft zuerst den sauberen Start und hinterlässt danach
// absichtlich Verlauf, Adresse, Speicher, Cookie und Dokument-Baum. Teilen sich zwei Dateien eine
// Browser-Attrappe (mehrere Dateien in einem Lauf eines Arbeiters, etwa `--maxWorkers=1` ohne Isolation), trifft es
// sicher die zweite — gleich in welcher Reihenfolge Vitest sie ausführt.
//
// Hinterlassen wird nur über `pushState`, nie über `back`/`forward`/`go`: Ein Verlaufsschritt würde den
// Schutz in `setup.ts` der Tablet-App auslösen; hier bleibt es gleich gebaut, damit beide Apps dieselbe Gegenprobe haben.
import { describe, expect, it } from 'vitest';

const LEFT_BEHIND_PATH = '/left-behind';

export function describeFreshBrowserState(fileLabel: string): void {
  describe(`fresh browser state per test file (${fileLabel})`, () => {
    it('starts with a single history entry without state', () => {
      const state: unknown = window.history.state;
      expect({ length: window.history.length, state }).toEqual({
        length: 1,
        state: null,
      });
    });

    it('starts at the root address', () => {
      expect({
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      }).toEqual({ pathname: '/', search: '', hash: '' });
    });

    it('starts with empty local and session storage', () => {
      expect({ local: localStorage.length, session: sessionStorage.length }).toEqual({
        local: 0,
        session: 0,
      });
    });

    it('starts without cookies', () => {
      expect(document.cookie).toBe('');
    });

    it('starts with an empty document', () => {
      expect({
        title: document.title,
        htmlAttributes: document.documentElement.attributes.length,
        headChildren: document.head.childElementCount,
        bodyAttributes: document.body.attributes.length,
        bodyChildren: document.body.childNodes.length,
      }).toEqual({
        title: '',
        htmlAttributes: 0,
        headChildren: 0,
        bodyAttributes: 0,
        bodyChildren: 0,
      });
    });

    it('leaves history, address, storage, cookie and document changed behind', () => {
      const entriesBefore = window.history.length;
      window.history.pushState({ leftBehind: 1 }, '', `${LEFT_BEHIND_PATH}?step=1`);
      window.history.pushState({ leftBehind: 2 }, '', `${LEFT_BEHIND_PATH}?step=2#mark`);
      localStorage.setItem('left-behind', '1');
      sessionStorage.setItem('left-behind', '1');
      document.cookie = 'leftBehind=1; path=/';
      document.title = 'left behind';
      document.documentElement.setAttribute('lang', 'xx');
      document.head.append(document.createElement('meta'));
      document.body.setAttribute('class', 'left-behind');
      // Außerhalb von Testing Library eingehängt: `cleanup()` nimmt nur eigene Container weg.
      document.body.append(document.createElement('div'));

      expect(window.history.length).toBe(entriesBefore + 2);
      expect(window.location.pathname).toBe(LEFT_BEHIND_PATH);
      expect(document.cookie).toContain('leftBehind=1');
    });
  });
}
