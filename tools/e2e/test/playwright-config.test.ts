import { afterEach, describe, expect, it, vi } from 'vitest';

// Die Konfiguration liest den Port beim Laden; deshalb je Fall frisch importieren.

describe('playwright.config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('startet den Server auf dem gewählten Port und richtet die Tests dorthin', async () => {
    vi.stubEnv('FLOVU_E2E_PORT', '4191');
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    expect(config.use?.baseURL).toBe('http://127.0.0.1:4191');
    const webServer = Array.isArray(config.webServer) ? config.webServer[0] : config.webServer;
    expect(webServer?.url).toBe('http://127.0.0.1:4191');
    expect(webServer?.env?.FLOVU_PORT).toBe('4191');
  });

  it('bleibt ohne FLOVU_E2E_PORT auf 4178', async () => {
    vi.stubEnv('FLOVU_E2E_PORT', undefined);
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    expect(config.use?.baseURL).toBe('http://127.0.0.1:4178');
  });

  it('läuft ohne Angabe nur mit Chromium', async () => {
    vi.stubEnv('E2E_BROWSER', undefined);
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    expect(config.projects?.map(({ name }) => name)).toEqual(['chromium', 'betreiber', 'website']);
    expect(config.webServer).not.toBeInstanceOf(Array);
    expect(JSON.stringify(config)).not.toMatch(/https:|ignoreHTTPSErrors/);
  });

  it('gibt die Specs der Restaurant-Website nur dem Projekt website', async () => {
    vi.stubEnv('E2E_BROWSER', undefined);
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    const website = 'C:\\repo\\e2e\\website-auftritte.spec.ts';
    const websitePosix = '/repo/e2e/website-auftritte.spec.ts';
    const staff = '/repo/e2e/anmelden.spec.ts';
    const operator = '/repo/e2e/betreiber-kunden.spec.ts';
    // Ein Ordner darüber darf „website-“ heißen, ohne dass seine Specs zur Website zählen.
    const staffInWebsiteFolder = '/website-kopie/e2e/anmelden.spec.ts';
    const picks = (name: string, file: string): boolean => {
      const project = config.projects?.find((candidate) => candidate.name === name);
      const matches = (pattern: unknown): boolean =>
        [pattern].flat().some((one) => one instanceof RegExp && one.test(file));
      const matched = project?.testMatch === undefined || matches(project.testMatch);
      return matched && !matches(project?.testIgnore);
    };

    expect(picks('website', website)).toBe(true);
    expect(picks('website', websitePosix)).toBe(true);
    expect(picks('website', staff)).toBe(false);
    expect(picks('website', operator)).toBe(false);
    expect(picks('website', staffInWebsiteFolder)).toBe(false);
    expect(picks('chromium', website)).toBe(false);
    expect(picks('chromium', websitePosix)).toBe(false);
    expect(picks('chromium', staff)).toBe(true);
    expect(picks('chromium', staffInWebsiteFolder)).toBe(true);
    expect(picks('chromium', operator)).toBe(false);
    expect(picks('betreiber', website)).toBe(false);
    expect(picks('betreiber', operator)).toBe(true);
  });

  it('startet die Website nur für ihr Projekt: zwei Ports über dem Server, gegen die API des Laufs', async () => {
    vi.stubEnv('E2E_BROWSER', undefined);
    vi.stubEnv('FLOVU_E2E_PORT', '4191');
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    const servers = (name: string): unknown[] =>
      [config.projects?.find((project) => project.name === name)?.webServer ?? []].flat();
    expect(servers('chromium')).toEqual([]);
    expect(servers('betreiber')).toEqual([]);
    expect(servers('website')).toMatchObject([
      {
        reuseExistingServer: false,
        env: { HOST: '127.0.0.1', PORT: '4193', FLOVU_SITE_API_URL: 'http://127.0.0.1:4191' },
      },
    ]);
  });

  it('wartet auf die Website unter einer Adresse, die ohne Auftritt und ohne API 200 liefert', async () => {
    vi.stubEnv('E2E_BROWSER', undefined);
    vi.stubEnv('FLOVU_E2E_PORT', '4191');
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    const [server] = [
      config.projects?.find((project) => project.name === 'website')?.webServer ?? [],
    ].flat();
    // Unter 127.0.0.1 gibt es keinen Auftritt: Die Startseite antwortet dort 404, und das wertet Playwright nie als bereit.
    expect(server?.url).toBe('http://127.0.0.1:4193/bausteine.css');
  });

  it('baut die Website über pnpm in einen eigenen Ordner und startet sie direkt mit node', async () => {
    vi.stubEnv('E2E_BROWSER', undefined);
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    const [server] = [
      config.projects?.find((project) => project.name === 'website')?.webServer ?? [],
    ].flat();
    const steps = (server?.command ?? '').split(' && ');
    expect(steps).toEqual([
      'pnpm --filter @fluvo/site build --outDir dist/e2e',
      'node apps/site/dist/e2e/server/entry.mjs',
    ]);
  });

  it('baut im Lauf immer die öffentlichen Beispiel-Auftritte', async () => {
    vi.stubEnv('E2E_BROWSER', undefined);
    vi.stubEnv('FLOVU_SITE_AUFTRITTE_DIR', 'C:/erfunden/private-auftritte');
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    const [server] = [
      config.projects?.find((project) => project.name === 'website')?.webServer ?? [],
    ].flat();
    expect(server?.env?.FLOVU_SITE_AUFTRITTE_DIR).toBe('');
  });

  it('läuft mit E2E_BROWSER=webkit nur mit WebKit und nur mit der Auswahl', async () => {
    vi.stubEnv('E2E_BROWSER', 'webkit');
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    expect(config.projects?.map(({ name }) => name)).toEqual(['webkit']);
    expect(config.projects?.[0]?.use?.defaultBrowserType).toBe('webkit');
    expect(config.projects?.[0]?.testMatch).toContain('**/neue-bestellung.spec.ts');
    // Die Website gehört nicht zur Auswahl für WebKit: kein Projekt, also auch kein Server für sie.
    expect(JSON.stringify(config)).not.toMatch(/website|@fluvo\/site/);
  });

  it('führt WebKit über TLS zum selben Server, der Klartext auf Loopback bleibt', async () => {
    vi.stubEnv('E2E_BROWSER', 'webkit');
    vi.stubEnv('FLOVU_E2E_PORT', '4191');
    vi.resetModules();
    const { default: config } = await import('../../../playwright.config.js');

    expect(config.projects?.[0]?.use).toMatchObject({
      baseURL: 'https://127.0.0.1:4192',
      ignoreHTTPSErrors: true,
      serviceWorkers: 'block',
    });
    expect(config.webServer).toMatchObject([
      { url: 'http://127.0.0.1:4191', env: { FLOVU_PORT: '4191', FLOVU_TLS_CERT_FILE: '' } },
      { url: 'https://127.0.0.1:4192', command: 'node tools/e2e/tls-front-cli.mjs 4192 4191' },
    ]);
  });
});
