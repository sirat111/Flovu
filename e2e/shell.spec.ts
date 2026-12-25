import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { isWebkitViewportNotice } from './webkit-konsole.js';

// AP-062 S8 / ADR 0035 D8: Ende-zu-Ende-Pruefung der Betriebsschale im echten Browser
// gegen den echten Server auf Loopback. Die App laedt vom Server, traegt die strenge CSP ohne
// Verstoesse, registriert ihren Service Worker und ist nach axe barrierefrei.

// Sammelstelle fuer CSP-Verstoesse im Browser, gesetzt per addInitScript.
declare global {
  interface Window {
    __cspViolations: string[];
  }
}

// In WebKit sonst abgeschaltet (playwright.config.ts).
test.use({ serviceWorkers: 'allow' });

test.describe('flovu Betriebsschale', () => {
  test('laedt vom Server, mit CSP, ohne Konsolen-/CSP-Fehler, mit Service Worker', async ({
    page,
    browserName,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      // Beim Laden ohne Sitzung prueft die PWA GET /api/session und bekommt 401 (Anmeldeweg, ADR 0037).
      // Chromium protokolliert fehlgeschlagene Ressourcen als Konsolenfehler — das ist der erwartete
      // Anmeldeweg, kein App-Fehler. Eng auf genau diese Ressource begrenzt (Review).
      const fromSession = msg.location().url.includes('/api/session');
      if (fromSession && /401 \(Unauthorized\)/.test(msg.text())) return;
      if (isWebkitViewportNotice(browserName, msg)) return;
      consoleErrors.push(msg.text());
    });
    // CSP-Verstoesse im Browser sammeln (securitypolicyviolation-Ereignisse).
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        window.__cspViolations.push(`${event.violatedDirective}:${event.blockedURI}`);
      });
    });

    const response = await page.goto('/');
    expect(response, 'keine Antwort vom Server').not.toBeNull();
    expect(response?.status()).toBe(200);
    // Die Antwort traegt die Content-Security-Policy.
    expect(response?.headers()['content-security-policy']).toBeTruthy();

    // Hauptbereich und Wortmarke sind sichtbar.
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByText(/flovu/i).first()).toBeVisible();

    // Service Worker registriert sich nach dem Laden.
    const swReady = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const registration = await navigator.serviceWorker.ready;
      return registration.active !== null;
    });
    expect(swReady, 'Service Worker nicht bereit').toBe(true);

    // Keine Konsolenfehler, keine CSP-Verstoesse.
    const cspViolations = await page.evaluate(() => window.__cspViolations);
    expect(cspViolations, 'CSP-Verstoesse im Browser').toEqual([]);
    expect(consoleErrors, 'Konsolenfehler im Browser').toEqual([]);
  });

  test('ist nach axe ohne Verstoesse (WCAG A/AA)', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
