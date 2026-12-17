import { describe, expect, it } from 'vitest';
import * as whole from '../src/index.js';
import {
  STAFF_ACCESS_MARK_COOKIE_NAME,
  STAFF_ACCESS_PAGE_PATHS,
} from '../src/staff-access-browser.js';

// Was Server und Restaurant-App beim Zugriff des Betreibers (ADR 0075) gemeinsam kennen: den Namen des Merkers, den
// der Server setzt und die App liest, und die Seiten, auf die der Einlöse-Weg bei einem Fehlschlag leitet und die die
// App zeigt. Ein Wert an einer Stelle, damit beide Seiten nicht auseinanderlaufen.

describe('staff access browser contract', () => {
  it('names the mark cookie with the __Host- prefix', () => {
    expect(STAFF_ACCESS_MARK_COOKIE_NAME).toBe('__Host-flovu_staff_access_mark');
  });

  it('places the redeem failure pages under /zugriff', () => {
    expect(STAFF_ACCESS_PAGE_PATHS).toEqual({
      rejected: '/zugriff/abgewiesen',
      throttled: '/zugriff/zu-viele-versuche',
      failed: '/zugriff/stoerung',
    });
  });

  it('is exported from the package entry', () => {
    expect(whole.STAFF_ACCESS_MARK_COOKIE_NAME).toBe(STAFF_ACCESS_MARK_COOKIE_NAME);
    expect(whole.STAFF_ACCESS_PAGE_PATHS).toBe(STAFF_ACCESS_PAGE_PATHS);
  });
});
