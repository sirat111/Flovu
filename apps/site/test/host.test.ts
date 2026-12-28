import { describe, expect, it } from 'vitest';
import { siteHostFromHeader } from '../src/lib/host.js';

// Maßgeblich ist allein die rohe `Host`-Kopfzeile (ADR 0078 Punkt 2). Sie wird ohne Port und klein geschrieben und
// muss ein Rechnername nach `SiteHostSchema` sein; alles andere ist keine Adresse eines Auftritts.

describe('siteHostFromHeader', () => {
  it('takes the host name without port and in lower case', () => {
    expect(siteHostFromHeader('beispiel-lumen.localhost:4321')).toBe('beispiel-lumen.localhost');
    expect(siteHostFromHeader('Beispiel-Lumen.LOCALHOST')).toBe('beispiel-lumen.localhost');
  });

  it('refuses a missing or empty header', () => {
    expect(siteHostFromHeader(null)).toBeNull();
    expect(siteHostFromHeader(undefined)).toBeNull();
    expect(siteHostFromHeader('')).toBeNull();
  });

  it.each([
    ['an IPv4 address', '127.0.0.1:4321'],
    ['an IPv6 address', '[::1]:4321'],
    ['a single label', 'localhost:4321'],
    ['a user part', 'gast@beispiel-lumen.localhost'],
    ['a path', 'beispiel-lumen.localhost/impressum'],
    ['a list of names', 'beispiel-lumen.localhost, andere.localhost'],
    ['white space', ' beispiel-lumen.localhost'],
    ['a trailing dot', 'beispiel-lumen.localhost.'],
    ['a port that is not a number', 'beispiel-lumen.localhost:abc'],
    ['non-ASCII letters', 'beispiel-lümen.localhost'],
  ])('refuses %s', (_case, header) => {
    expect(siteHostFromHeader(header)).toBeNull();
  });
});
