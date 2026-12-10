import { describe, expect, it } from 'vitest';
import { TenantDirectoryEntrySchema } from '../src/index.js';

// Ein Eintrag im Verzeichnis der Restaurants (ADR 0069, Nachtrag 2026-12-10): Kennung, Anzeigename, Anlagedatum —
// mehr nicht, vor allem keine Adresse und kein Telefon.

const ENTRY = {
  tenantId: '7e57e57e-0000-4000-8000-0000000000d1',
  name: 'Test-Pizzeria Verzeichnis (erfunden)',
  createdAt: '2026-12-10T09:00:00.000Z',
};

describe('TenantDirectoryEntrySchema', () => {
  it('accepts id, name and creation time', () => {
    expect(TenantDirectoryEntrySchema.parse(ENTRY)).toEqual(ENTRY);
  });

  // Ein geleerter Name ist ein gültiger Eintrag: Kennung und Anlagedatum bleiben, der Name nicht.
  it('accepts a cleared name', () => {
    expect(TenantDirectoryEntrySchema.parse({ ...ENTRY, name: null })).toEqual({
      ...ENTRY,
      name: null,
    });
  });

  it('rejects an entry without a name field', () => {
    const { name: _name, ...withoutName } = ENTRY;
    expect(TenantDirectoryEntrySchema.safeParse(withoutName).success).toBe(false);
  });

  it.each([
    ['an id that is no uuid', { ...ENTRY, tenantId: 'pizzeria-test' }],
    ['an empty name', { ...ENTRY, name: '' }],
    ['a creation time that is no date', { ...ENTRY, createdAt: 'gestern' }],
    [
      'a creation time with an offset instead of UTC',
      { ...ENTRY, createdAt: '2026-12-10T10:00:00+01:00' },
    ],
    ['an address', { ...ENTRY, street_line: 'Erfundene Strasse 1' }],
    ['a phone number', { ...ENTRY, phone: '+49 30 23125 000' }],
  ])('rejects %s', (_label, value) => {
    expect(TenantDirectoryEntrySchema.safeParse(value).success).toBe(false);
  });
});
