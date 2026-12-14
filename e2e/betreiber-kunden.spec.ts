import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createOperatorAccount, ensureDemoCustomers } from './betreiber-konto.js';

// Kundenliste und Kundenseite des Betreiber-Bereichs im echten Browser gegen den echten Server. Eine einzige
// Anmeldung für alle Schritte: Die Bremse je Herkunft zählt die Anmeldeversuche aller Betreiber-Fälle zusammen.
// Geprüft wird gegen erfundene Kunden, die ein Hilfsskript ins Verzeichnis legt. Keine festen Wartezeiten — nur
// Warten auf Zustand.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const TENANT_PATH = /^\/kunden\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_TENANT = '7e57e57e-0000-4000-8000-00000000ffff';
const WIDTHS = [
  { name: 'breit', width: 1280, height: 800 },
  { name: 'schmal', width: 390, height: 844 },
] as const;

const table = (page: Page) => page.getByRole('table', { name: 'Alle Restaurants' });
const facts = (page: Page) => page.getByRole('group', { name: 'Stammdaten' });
const pathOf = (page: Page): string => new URL(page.url()).pathname;

// axe und ein Bild je Breite und Thema; die Bilder dienen dem Abgleich mit der Vorlage.
async function checkLooks(page: Page, name: string): Promise<void> {
  for (const size of WIDTHS) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(results.violations, `axe ${name} ${size.name} ${colorScheme}`).toEqual([]);
      await page.screenshot({
        path: test.info().outputPath(`${name}-${size.name}-${colorScheme}.png`),
        animations: 'disabled',
        caret: 'hide',
        fullPage: true,
      });
    }
  }
  await page.setViewportSize({ width: WIDTHS[0].width, height: WIDTHS[0].height });
  await page.emulateMedia({ colorScheme: 'light' });
}

test.beforeAll(() => {
  ensureDemoCustomers();
});

// Kein Name eines Kunden in der Adresse: nur der Bereich und die Kennung.
function expectNoNameInUrl(page: Page, name: string): void {
  const url = decodeURIComponent(page.url());
  for (const word of name.split(/\s+/).filter((part) => part.length > 3)) {
    expect(url.toLowerCase()).not.toContain(word.toLowerCase());
  }
  expect(new URL(page.url()).search).toBe('');
  expect(new URL(page.url()).hash).toBe('');
}

async function expectNothingStored(page: Page): Promise<void> {
  const stored = await page.evaluate(async () => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    databases: (await window.indexedDB.databases()).length,
    caches: (await window.caches.keys()).length,
  }));
  expect(stored).toEqual({ local: 0, session: 0, databases: 0, caches: 0 });
}

test('Kundenliste als Startseite, Kundenseite, Neuladen, Zurück, unbekannter Kunde; axe hell und dunkel', async ({
  page,
}) => {
  await page.goto('/');
  const account = createOperatorAccount();
  await page.getByLabel('Anmeldename').fill(account.login);
  await page.getByLabel('Passwort').fill(account.password);
  await page.getByLabel('Code', { exact: true }).fill(account.code());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();

  // Startseite nach der Anmeldung ist die Kundenliste.
  await expect(page.getByRole('heading', { level: 1, name: 'Kunden' })).toBeFocused();
  await expect(table(page)).toBeVisible();
  expect(pathOf(page)).toBe('/kunden');
  await expect(page).toHaveTitle('flovu · Betreiber · Kunden');
  const nav = page.getByRole('navigation', { name: 'Bereiche' });
  await expect(nav.getByRole('link', { name: 'Kunden' })).toHaveAttribute('aria-current', 'page');
  const links = table(page).getByRole('link');
  await expect(links).toHaveCount(3);
  // Der geleerte Name steht als Wort da.
  await expect(table(page).getByRole('link', { name: /^Name geleert/ })).toHaveCount(1);
  await checkLooks(page, 'liste');

  // Eine Zeile öffnet die Seite des Kunden unter seiner Kennung, ohne neu zu laden.
  const name = (await links.first().locator('bdi').innerText()).trim();
  await links.first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Kunde', exact: true })).toBeFocused();
  await expect(facts(page)).toBeVisible();
  await expect(facts(page)).toContainText(name);
  expect(pathOf(page)).toMatch(TENANT_PATH);
  expectNoNameInUrl(page, name);
  const customerPath = pathOf(page);
  await expect(page).toHaveTitle('flovu · Betreiber · Kunde');
  await expect(nav.getByRole('link', { name: 'Kunden' })).toHaveAttribute('aria-current', 'page');
  await checkLooks(page, 'kunde');

  // Neuladen bleibt auf der Kundenseite.
  await page.reload();
  await expect(facts(page)).toContainText(name);
  expect(pathOf(page)).toBe(customerPath);
  expectNoNameInUrl(page, name);

  // Zurück führt zur Liste.
  await page.goBack();
  await expect(table(page)).toBeVisible();
  expect(pathOf(page)).toBe('/kunden');

  // Eine unbekannte Kennung: „nicht gefunden“, ohne die Eingabe zu wiederholen.
  await page.goto(`/kunden/${UNKNOWN_TENANT}`);
  await expect(page.getByText('Diesen Kunden gibt es nicht.', { exact: true })).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(UNKNOWN_TENANT);
  await expect(facts(page)).toHaveCount(0);
  await checkLooks(page, 'unbekannt');

  await expectNothingStored(page);
});
