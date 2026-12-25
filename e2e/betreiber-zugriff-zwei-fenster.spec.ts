import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  axeBothSchemes,
  expectNoOverflow,
  goIntoRestaurant,
  SEED_RESTAURANT,
  signInAsOperator,
} from './betreiber-im-betrieb.js';
import {
  accessAuditOf,
  enrolSeedRestaurant,
  ensureDemoCustomers,
  type OperatorAccount,
} from './betreiber-konto.js';

// Zwei Fenster in einem Browser (ADR 0075, Nachtrag 2026-12-25), im echten Browser gegen den echten Server: Im ersten
// tippt der Betreiber eine neue Kategorie für Restaurant B, im zweiten geht er inzwischen zu A. Das Cookie gehört dem
// ganzen Browser, der Server sieht also nur noch den Zugriff auf A. Beim Speichern im ersten Fenster darf nichts bei A
// landen und nichts bei B, und das Fenster sagt es. Restaurants und Konten sind erfunden. Keine festen Wartezeiten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const RESTAURANT_A = 'Pizzeria Sonnenschein (erfunden)';
const CATEGORY = 'Nachtisch im falschen Fenster (erfunden)';
// Ein Code gilt nur einmal; ab dem dritten braucht es je den nächsten Abschnitt von 30 Sekunden.
const NEXT_CODE_TIMEOUT_MS = 40_000;

const accessBar = (page: Page) => page.getByRole('region', { name: /^Betreiber-Zugriff/ });

async function openCategories(page: Page, origin: string) {
  await page.getByRole('button', { name: /Zum Inhaber-Bereich/ }).click();
  await page
    .getByRole('navigation', { name: 'Ansichten' })
    .getByRole('link', { name: 'Speisekarte' })
    .click();
  await expect(page).toHaveURL(`${origin}/inhaber/speisekarte`);
  await page.getByRole('button', { name: 'Kategorien', exact: true }).click();
  const categories = page.getByRole('dialog', { name: 'Kategorien' });
  await expect(categories.getByLabel('Neue Kategorie')).toBeEditable();
  return categories;
}

async function nextCode(account: OperatorAccount): Promise<string> {
  let code = '';
  await expect(() => {
    code = account.code();
  }).toPass({ timeout: NEXT_CODE_TIMEOUT_MS });
  return code;
}

let seedTenantId: string;

test.beforeAll(() => {
  // Erst die Testdaten (sie leeren die Datenbank), dann die Kunden im Verzeichnis, zuletzt das Restaurant dazu.
  execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  ensureDemoCustomers();
  seedTenantId = enrolSeedRestaurant();
});

test('zwei Fenster, zwei Restaurants: Speichern im älteren Fenster ändert nirgends etwas, und das Fenster sagt es', async ({
  page,
  context,
}) => {
  // Drei Übergaben über zwei Rechnernamen, dazu je bis zu einem Abschnitt Warten auf den dritten und vierten Code.
  test.setTimeout(180_000);
  const account = await signInAsOperator(page);
  const origin = await goIntoRestaurant(page, SEED_RESTAURANT, account.code());
  const categories = await openCategories(page, origin);
  await categories.getByLabel('Neue Kategorie').fill(CATEGORY);

  const other = await context.newPage();
  await other.goto('/');
  await goIntoRestaurant(other, RESTAURANT_A, await nextCode(account));

  // Im ersten Fenster steht noch alles von B; gespeichert wird mit der Eingabetaste.
  const refused = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/menu/categories',
  );
  await categories.getByLabel('Neue Kategorie').press('Enter');
  expect((await refused).status()).toBe(412);

  await expect(
    page.getByRole('heading', { name: 'Dieses Fenster gilt nicht mehr', level: 1 }),
  ).toBeFocused();
  await expect(page).toHaveURL(`${origin}/zugriff/anderes-fenster`);
  await expect(accessBar(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(SEED_RESTAURANT);
  await axeBothSchemes(page, 'anderes-fenster');
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoOverflow(page, 'bei 360 px');
  await page.setViewportSize({ width: 1280, height: 800 });

  // Der Zugriff auf A läuft weiter, und dort ist nichts angekommen.
  await other.reload();
  await expect(accessBar(other)).toContainText(`Betreiber-Zugriff auf ${RESTAURANT_A}.`);
  const atA = await openCategories(other, origin);
  await expect(atA).toContainText('Noch keine Kategorie.');
  await expect(atA).not.toContainText(CATEGORY);

  // Das erste Fenster führt mit einem Tipp zu dem, was im Browser läuft.
  await page.getByRole('link', { name: 'Neu laden und weiter' }).click();
  await expect(accessBar(page)).toContainText(`Betreiber-Zugriff auf ${RESTAURANT_A}.`);

  // Der erste Zugriff endete mit dem zweiten.
  const audit = accessAuditOf(account.login);
  expect(audit.map((entry) => entry.action)).toEqual([
    'operator.customer_access_requested',
    'operator.customer_access_started',
    'operator.customer_access_requested',
    'operator.customer_access_ended',
    'operator.customer_access_started',
  ]);
  const tenantA = audit[4]?.customer;
  expect(audit.map((entry) => entry.customer)).toEqual([
    seedTenantId,
    seedTenantId,
    tenantA,
    seedTenantId,
    tenantA,
  ]);
  expect(tenantA).not.toBe(seedTenantId);

  // Auch bei B ist nichts angekommen.
  await other.goto('/');
  await goIntoRestaurant(other, SEED_RESTAURANT, await nextCode(account));
  await expect(accessBar(other)).toContainText(`Betreiber-Zugriff auf ${SEED_RESTAURANT}.`);
  await expect(await openCategories(other, origin)).not.toContainText(CATEGORY);
});
