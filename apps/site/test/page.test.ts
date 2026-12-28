import { describe, expect, it } from 'vitest';
import { PublicMenuSchema, type SiteHost } from '@fluvo/schemas/site';
import { createAuftrittRegistry } from '../src/lib/auftritt.js';
import type { MenuFetchResult } from '../src/lib/menu-client.js';
import { resolveAuftrittPage, resolveStartPage, type SiteLogEntry } from '../src/lib/page.js';
import { TEST_MENU } from './fixtures/menu.js';

// Aus der rohen `Host`-Kopfzeile wird entweder die Seite eines Auftritts oder die neutrale Fehlseite. Die Fehlseite
// verrät nichts: kein Echo der Adresse, keine Auskunft, ob es das Restaurant gibt, nichts aus einer fehlerhaften
// Antwort. Der Rechnername steht in keiner Logzeile.

const HOST = 'beispiel-test.localhost';
const STARTSEITE = Symbol('startseite');
const registry = createAuftrittRegistry([
  {
    key: 'beispiel-test',
    manifest: { brandName: 'Testküche (erfunden)', hosts: [HOST] },
    startseite: STARTSEITE,
    markeCss: ':root { --marke-grund: #fffaf0; }',
  },
]);
const menu = PublicMenuSchema.parse(TEST_MENU);

function setup(result: MenuFetchResult) {
  const asked: SiteHost[] = [];
  const logged: SiteLogEntry[] = [];
  return {
    asked,
    logged,
    deps: {
      registry,
      fetchMenu: async (host: SiteHost) => {
        asked.push(host);
        return result;
      },
      log: (entry: SiteLogEntry) => {
        logged.push(entry);
      },
    },
  };
}

describe('resolveStartPage', () => {
  it('shows the menu of the presence the host names', async () => {
    const { deps, asked } = setup({ kind: 'menu', menu });
    const page = await resolveStartPage(`${HOST}:4321`, deps);
    expect(page.kind).toBe('menu');
    if (page.kind !== 'menu') return;
    expect(page.auftritt.key).toBe('beispiel-test');
    expect(page.view.categories[0]?.items[0]?.name).toBe('Pizza Probelauf (erfunden)');
    expect(asked).toEqual([HOST]);
  });

  it.each([
    ['no host header', null],
    ['an invalid host header', '127.0.0.1:4321'],
    ['a host no presence names', 'unbekannt.localhost'],
  ])('answers %s with the neutral page 404 without asking the API', async (_case, header) => {
    const { deps, asked } = setup({ kind: 'menu', menu });
    expect(await resolveStartPage(header, deps)).toEqual({ kind: 'neutral', status: 404 });
    expect(asked).toEqual([]);
  });

  it('answers a host the API does not know with the neutral page 404', async () => {
    const { deps, logged } = setup({ kind: 'not_found' });
    expect(await resolveStartPage(HOST, deps)).toEqual({ kind: 'neutral', status: 404 });
    expect(logged).toEqual([]);
  });

  it.each([
    ['upstream_status', 502],
    ['network', 502],
    ['invalid_body', 502],
    ['invalid_menu', 502],
    ['timeout', 504],
  ] as const)(
    'answers %s with the neutral page %i and logs only the reason',
    async (reason, status) => {
      const { deps, logged } = setup({ kind: 'unavailable', reason });
      expect(await resolveStartPage(HOST, deps)).toEqual({ kind: 'neutral', status });
      expect(logged).toEqual([{ event: 'menu_unavailable', reason }]);
      expect(JSON.stringify(logged)).not.toContain('beispiel-test');
    },
  );
});

describe('resolveAuftrittPage', () => {
  it('finds the presence for the legal pages without asking the API', () => {
    const page = resolveAuftrittPage(HOST, registry);
    expect(page.kind === 'auftritt' && page.auftritt.key).toBe('beispiel-test');
  });

  it('answers an unknown or invalid host with the neutral page 404', () => {
    expect(resolveAuftrittPage('unbekannt.localhost', registry)).toEqual({
      kind: 'neutral',
      status: 404,
    });
    expect(resolveAuftrittPage(undefined, registry)).toEqual({ kind: 'neutral', status: 404 });
  });
});
