import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import {
  axeBothSchemes,
  enterRestaurant,
  expectNoOverflow,
  LOCK_REASON,
  SEED_RESTAURANT,
  shot,
} from './betreiber-im-betrieb.js';
import { enrolSeedRestaurant, ensureDemoCustomers } from './betreiber-konto.js';

// Der Betreiber pflegt die Karte eines Restaurants (ADR 0075), im echten Browser gegen den echten Server: Er ändert
// einen Preis wie der Inhaber, und das Protokoll des Restaurants nennt ihn als „Betreiber“. Nichts auf der Seite und in
// ihren Blättern ist gesperrt. Testdaten aus `pnpm seed`: Pizza Funghi klein 8,50 €. Keine festen Wartezeiten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const DISH = 'Pizza Funghi (erfunden)';
const OLD_PRICE = '8,50';
const NEW_PRICE = '9,35';
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

test.beforeAll(() => {
  // Erst die Testdaten (sie leeren die Datenbank), dann die Kunden im Verzeichnis, zuletzt das Restaurant dazu.
  execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  ensureDemoCustomers();
  enrolSeedRestaurant();
});

test('der Betreiber ändert einen Preis der Karte; das Protokoll des Restaurants nennt „Betreiber“', async ({
  page,
}) => {
  // Anmeldung und Übergabe über zwei Rechnernamen, dazu Seite und Blätter hell und dunkel mit axe.
  test.slow();
  const writes: string[] = [];
  const origin = await enterRestaurant(page, SEED_RESTAURANT);
  page.on('request', (request) => {
    if (READS.has(request.method())) return;
    writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });

  await page.getByRole('button', { name: /Zum Inhaber-Bereich/ }).click();
  const views = page.getByRole('navigation', { name: 'Ansichten' });
  await views.getByRole('link', { name: 'Speisekarte' }).click();
  await expect(page).toHaveURL(`${origin}/inhaber/speisekarte`);
  const dish = page.getByRole('listitem').filter({ hasText: DISH });
  await expect(dish).toContainText(OLD_PRICE);
  await expect(page.getByRole('main')).not.toContainText(LOCK_REASON);
  await expect(page.locator('main [aria-disabled="true"]')).toHaveCount(0);
  await axeBothSchemes(page, 'karte');

  await dish.getByRole('button', { name: /^Bearbeiten/ }).click();
  const sheet = page.getByRole('dialog', { name: DISH });
  const price = sheet.getByLabel('Klein in €', { exact: true });
  await expect(price).toHaveValue(OLD_PRICE);
  await expect(sheet).not.toContainText(LOCK_REASON);
  await axeBothSchemes(page, 'karte-gericht');
  for (const width of [800, 390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(sheet).not.toContainText(LOCK_REASON);
    await expectNoOverflow(page, `im Blatt bei ${width} px`);
    await shot(page, `karte-gericht-${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  await price.fill(NEW_PRICE);
  await sheet.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(dish).toContainText(NEW_PRICE);
  expect(writes).toEqual([expect.stringMatching(/^POST \/api\/menu\/items\/[0-9a-f-]+\/prices$/)]);

  // Auch nach dem Neuladen steht der neue Preis da: Er kommt vom Server.
  await page.reload();
  await expect(dish).toContainText(NEW_PRICE);
  await page.getByRole('button', { name: 'Kategorien', exact: true }).click();
  const categories = page.getByRole('dialog', { name: 'Kategorien' });
  await expect(categories.getByLabel('Neue Kategorie')).toBeEditable();
  await expect(categories).not.toContainText(LOCK_REASON);
  await axeBothSchemes(page, 'karte-kategorien');
  await page.keyboard.press('Escape');
  await expect(categories).toBeHidden();

  for (const width of [800, 390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await expectNoOverflow(page, `auf der Karte bei ${width} px`);
    await shot(page, `karte-${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  await views.getByRole('link', { name: 'Übersicht' }).click();
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Protokoll/ })
    .click();
  const entry = page.getByRole('listitem').filter({ hasText: `Preis von ${DISH}` });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(OLD_PRICE);
  await expect(entry).toContainText(NEW_PRICE);
  await expect(entry).toContainText('Betreiber');
  await shot(page, 'protokoll');

  expect(writes).toHaveLength(1);
  // Nichts auf dem Rechner abgelegt.
  expect(
    await page.evaluate(async () => ({
      local: window.localStorage.length,
      session: window.sessionStorage.length,
      databases: (await indexedDB.databases()).length,
    })),
  ).toEqual({ local: 0, session: 0, databases: 0 });
});
