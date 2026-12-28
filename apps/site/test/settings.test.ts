import { describe, expect, it } from 'vitest';
import { parseBuildSettings, parseRuntimeSettings } from '../src/lib/settings.js';

// Einstellungen kommen aus Umgebungsvariablen und werden einmal geprüft: die Adresse der API beim Start des Servers,
// der Ordner der Auftritte beim Bau. Eine Ablehnung nennt nur Feldnamen, nie Werte.

const API = 'FLOVU_SITE_API_URL';
const DIR = 'FLOVU_SITE_AUFTRITTE_DIR';

describe('parseRuntimeSettings', () => {
  it('accepts an http or https origin and keeps only the origin', () => {
    const local = parseRuntimeSettings({ [API]: 'http://127.0.0.1:3000' });
    expect(local).toEqual({ ok: true, settings: { apiBaseUrl: new URL('http://127.0.0.1:3000') } });
    const remote = parseRuntimeSettings({ [API]: 'https://api.example.invalid/' });
    expect(remote.ok && remote.settings.apiBaseUrl.origin).toBe('https://api.example.invalid');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a URL', 'api.example.invalid'],
    ['another scheme', 'ftp://api.example.invalid'],
    ['with credentials', 'https://nutzer:geheim@api.example.invalid'],
    ['with a path', 'https://api.example.invalid/api'],
    ['with a query', 'https://api.example.invalid/?x=1'],
    ['with a fragment', 'https://api.example.invalid/#x'],
  ])('refuses an API address that is %s, naming only the field', (_case, value) => {
    const result = parseRuntimeSettings({ [API]: value });
    expect(result).toEqual({ ok: false, fields: [API] });
    if (value !== undefined && value !== '') {
      expect(JSON.stringify(result)).not.toContain(value);
    }
  });
});

describe('parseBuildSettings', () => {
  const appRoot = '/app/site';
  const dirs = new Set(['/app/site/auftritte', '/privat/auftritte']);
  const isDirectory = (path: string): boolean => dirs.has(path.replaceAll('\\', '/'));
  const resolvePath = (base: string, path: string): string =>
    path.startsWith('/') ? path : `${base}/${path}`;

  it('uses the public examples when nothing is set', () => {
    expect(parseBuildSettings({}, { appRoot, isDirectory, resolvePath })).toEqual({
      ok: true,
      auftritteDir: '/app/site/auftritte',
    });
  });

  it('takes another existing folder when one is set', () => {
    expect(
      parseBuildSettings({ [DIR]: '/privat/auftritte' }, { appRoot, isDirectory, resolvePath }),
    ).toEqual({ ok: true, auftritteDir: '/privat/auftritte' });
  });

  it('refuses a folder that does not exist, naming only the field', () => {
    expect(
      parseBuildSettings({ [DIR]: '/gibt/es/nicht' }, { appRoot, isDirectory, resolvePath }),
    ).toEqual({ ok: false, fields: [DIR] });
  });

  it('refuses a value with a NUL character', () => {
    expect(
      parseBuildSettings(
        { [DIR]: '/privat\u0000/auftritte' },
        { appRoot, isDirectory, resolvePath },
      ),
    ).toEqual({ ok: false, fields: [DIR] });
  });
});
