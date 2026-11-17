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
});
