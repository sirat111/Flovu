import { STAFF_ACCESS_PAGE_PATHS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { accessPageOf, pathForAccessPage } from './access-path';

// Seiten rund um den Betreiber-Zugriff (ADR 0075): Auf die drei Seiten für ein gescheitertes Einlösen leitet der
// Server; die App muss genau diese Pfade erkennen. Die Seiten für das Ende kennt nur die App.

describe('access pages', () => {
  it('recognises the pages the server redirects to', () => {
    expect(accessPageOf(STAFF_ACCESS_PAGE_PATHS.rejected)).toBe('rejected');
    expect(accessPageOf(STAFF_ACCESS_PAGE_PATHS.throttled)).toBe('too_many');
    expect(accessPageOf(STAFF_ACCESS_PAGE_PATHS.failed)).toBe('disruption');
  });

  it('builds the same paths the server redirects to', () => {
    expect(pathForAccessPage('rejected')).toBe(STAFF_ACCESS_PAGE_PATHS.rejected);
    expect(pathForAccessPage('too_many')).toBe(STAFF_ACCESS_PAGE_PATHS.throttled);
    expect(pathForAccessPage('disruption')).toBe(STAFF_ACCESS_PAGE_PATHS.failed);
  });

  it('keeps the end pages of the app and round-trips them', () => {
    expect(accessPageOf(pathForAccessPage('ended'))).toBe('ended');
    expect(accessPageOf(pathForAccessPage('expired'))).toBe('expired');
    expect(accessPageOf(pathForAccessPage('other_access'))).toBe('other_access');
    expect(accessPageOf(`${pathForAccessPage('ended')}/`)).toBe('ended');
  });

  it('treats an unknown path below /zugriff as a refusal and ignores other paths', () => {
    expect(accessPageOf('/zugriff')).toBe('rejected');
    expect(accessPageOf('/zugriff/unbekannt')).toBe('rejected');
    expect(accessPageOf('/')).toBeNull();
    expect(accessPageOf('/zugriffe')).toBeNull();
  });
});
