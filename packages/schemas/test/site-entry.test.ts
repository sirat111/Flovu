import { readFileSync } from 'node:fs';
import * as entry from '@fluvo/schemas';
import * as site from '@fluvo/schemas/site';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PublicMenuSchema } from '../src/http/public-menu.js';
import { PublicMenuQuerySchema } from '../src/http/public-menu-query.js';
import { SiteHostSchema } from '../src/site-host.js';

// Die Website und ihre Wege im Server holen ihre Formen über einen eigenen Unter-Export (ADR 0078), nicht über den
// Paket-Eingang.

const SITE_VALUES = [
  'MAX_PUBLIC_MENU_HOST_LENGTH',
  // Liefergebiet der oeffentlichen Karte (ADR 0081 Punkt 4).
  'PublicDeliveryAreaSchema',
  'PublicMenuCategorySchema',
  'PublicMenuChoiceGroupSchema',
  'PublicMenuChoiceSchema',
  'PublicMenuItemSchema',
  'PublicMenuOptionSchema',
  'PublicMenuQuerySchema',
  'PublicMenuSchema',
  'PublicMenuVariantSchema',
  'SiteHostSchema',
  // Vorschau einer Bestellung (ADR 0081 Punkt 5).
  'WebsitePreviewInputSchema',
  'WebsitePreviewResultSchema',
];

describe('entry for the site', () => {
  it('is listed in the package under its own name and points to its file', () => {
    const manifest = z
      .object({ exports: z.record(z.string(), z.string()) })
      .parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')));
    expect(manifest.exports['./site']).toBe('./src/site.ts');
  });

  it('offers exactly the forms of the site, and the same ones as their files', () => {
    expect(Object.keys(site).sort()).toEqual(SITE_VALUES);
    expect(site.PublicMenuSchema).toBe(PublicMenuSchema);
    expect(site.PublicMenuQuerySchema).toBe(PublicMenuQuerySchema);
    expect(site.SiteHostSchema).toBe(SiteHostSchema);
  });

  it('keeps them out of the package entry', () => {
    expect(SITE_VALUES.filter((name) => name in entry)).toEqual([]);
  });

  it('imports nothing but the files of these forms', () => {
    const source = readFileSync(new URL('../src/site.ts', import.meta.url), 'utf8');
    const imported = [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1]);
    expect(imported.sort()).toEqual([
      './http/public-menu-query.js',
      './http/public-menu.js',
      './site-host.js',
      './website-preview.js',
    ]);
  });
});
