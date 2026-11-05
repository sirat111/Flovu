import type { RemovalMarker } from './snapshot-store';

// Merker „Löschen offen“ für den Stand im Speicher des Browsers, neben dem Geräte-Code: Er übersteht einen
// Neustart der App. Gesetzt wird er vor dem Löschen, entfernt erst nach dem Erfolg; solange er steht, zeigt die
// App keinen Stand. Lässt sich der Speicher nicht lesen, fehlt auch der Geräte-Code, und ohne ihn passt kein
// Stand zur Bindung.

const KEY = 'fluvo.outage-snapshot.removal-owed';
const PROBE_KEY = 'fluvo.outage-snapshot.probe';

export const localStorageRemovalMarker: RemovalMarker = {
  set() {
    try {
      localStorage.setItem(KEY, '1');
      return true;
    } catch {
      return false;
    }
  },
  clear() {
    try {
      localStorage.removeItem(KEY);
      return true;
    } catch {
      return false;
    }
  },
  isSet() {
    try {
      return localStorage.getItem(KEY) !== null;
    } catch {
      return false;
    }
  },
  writable() {
    try {
      localStorage.setItem(PROBE_KEY, '1');
      localStorage.removeItem(PROBE_KEY);
      return true;
    } catch {
      return false;
    }
  },
};
