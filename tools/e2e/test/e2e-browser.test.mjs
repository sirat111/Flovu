import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { e2eBrowserFrom, WEBKIT_SPECS } from '../e2e-browser.mjs';

describe('e2eBrowserFrom', () => {
  it('nimmt ohne Angabe oder bei leerer Angabe Chromium', () => {
    expect(e2eBrowserFrom({})).toBe('chromium');
    expect(e2eBrowserFrom({ E2E_BROWSER: '' })).toBe('chromium');
  });

  it.each(['chromium', 'webkit'])('nimmt %s', (name) => {
    expect(e2eBrowserFrom({ E2E_BROWSER: name })).toBe(name);
  });

  it.each(['safari', 'WebKit', 'firefox', ' webkit'])(
    'lehnt %j ab und nennt die Variable',
    (name) => {
      expect(() => e2eBrowserFrom({ E2E_BROWSER: name })).toThrow(/E2E_BROWSER/);
    },
  );
});

// Playwright meldet eine umbenannte Datei nicht: Die Auswahl schrumpfte still.
it.each(WEBKIT_SPECS)('die Auswahl für WebKit gibt es: %s', (spec) => {
  expect(existsSync(fileURLToPath(new URL(`../../../e2e/${spec}`, import.meta.url)))).toBe(true);
});
