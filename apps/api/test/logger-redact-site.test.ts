import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isRedactedField } from '../src/log-sanitize.js';
import { appLogLines, probeLine, PROBE_EVENT } from './helpers/log-capture.js';

// Zweite Sicherung fuer den Website-Weg (ADR 0081 Punkt 2, Regel 8): Gelangt der Dienst-Schluessel oder die
// Internet-Adresse des Gastes unter ihrem Namen in einen Logaufruf, schwaerzt der Logger sie, oben und tiefer, auch in
// der Schreibweise der Kopfzeile. Werte entstehen im Test, die Adresse stammt aus einem Dokumentationsbereich.

const SITE_FIELDS = [
  'site_key',
  'x-flovu-site-key',
  'guest_address',
  'x-flovu-guest-address',
  'guest_ip',
];

describe('isRedactedField: the website fields', () => {
  it.each(SITE_FIELDS)('redacts %s', (field) => {
    expect(isRedactedField(field)).toBe(true);
  });

  it.each(['siteKey', 'SITE_KEY', 'guestAddress', 'guestIp', 'X-Flovu-Site-Key'])(
    'redacts %s in another spelling',
    (field) => {
      expect(isRedactedField(field)).toBe(true);
    },
  );
});

describe('apps/api logger redacts the website fields by name', () => {
  it('at the top level and deeper', async () => {
    const key = randomBytes(24).toString('base64url');
    const address = '203.0.113.99';
    const values: Record<string, string> = {
      site_key: key,
      'x-flovu-site-key': key,
      guest_address: address,
      'x-flovu-guest-address': address,
      guest_ip: address,
    };
    const lines = await appLogLines((app) => {
      app.log.warn({ event: PROBE_EVENT, ...values, nested: { inner: { ...values } } }, 'probe');
    });
    const line = probeLine(lines);
    expect(line).not.toContain(key.slice(0, 10));
    expect(line).not.toContain(address);
  });
});
