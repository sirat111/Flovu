import { describe, expect, it } from 'vitest';
import * as whole from '../src/index.js';
import {
  STAFF_ACCESS_MARK_COOKIE_NAME,
  STAFF_ACCESS_NAME_HEADER,
  STAFF_ACCESS_PAGE_PATHS,
  STAFF_ACCESS_REFUSED_STATUS,
  staffAccessNameOf,
} from '../src/staff-access-browser.js';

// Was Server und Restaurant-App beim Zugriff des Betreibers (ADR 0075) gemeinsam kennen: den Namen des Merkers, den
// der Server setzt und die App liest, und die Seiten, auf die der Einlöse-Weg bei einem Fehlschlag leitet und die die
// App zeigt, dazu die Angabe, zu welchem Zugriff ein Fenster gehört, und die Antworten darauf. Ein Wert an einer Stelle, damit beide Seiten nicht auseinanderlaufen.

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

  it('names an access by restaurant and start, so entering the same restaurant again is another one', () => {
    const tenant_id = '7e57e57e-0000-4000-8000-0000000000b1';
    const first = staffAccessNameOf({ tenant_id, access_started_at: '2026-12-14T09:00:00.000Z' });
    const second = staffAccessNameOf({ tenant_id, access_started_at: '2026-12-14T09:20:00.000Z' });
    expect(first).toBe(`${tenant_id}/2026-12-14T09:00:00.000Z`);
    expect(second).not.toBe(first);
    // Als Wert einer Kopfzeile erlaubt: nur sichtbare ASCII-Zeichen.
    expect(first).toMatch(/^[!-~]+$/);
    expect(STAFF_ACCESS_NAME_HEADER).toBe('x-flovu-staff-access');
  });

  it('answers a refused name with statuses of their own', () => {
    expect(STAFF_ACCESS_REFUSED_STATUS).toEqual({ otherAccess: 412, notNamed: 428 });
  });

  it('is exported from the package entry', () => {
    expect(whole.STAFF_ACCESS_MARK_COOKIE_NAME).toBe(STAFF_ACCESS_MARK_COOKIE_NAME);
    expect(whole.STAFF_ACCESS_PAGE_PATHS).toBe(STAFF_ACCESS_PAGE_PATHS);
  });
});
