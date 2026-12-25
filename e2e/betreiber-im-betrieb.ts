import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createOperatorAccount, type OperatorAccount } from './betreiber-konto.js';

// Der Betreiber im Betrieb eines Restaurants (ADR 0075) als Ausgangspunkt für Browser-Tests der Restaurant-App: vom
// Betreiber-Bereich über die erneute Code-Abfrage bis in die App. Den Weg selbst prüft `betreiber-zugriff.spec.ts`.

// Das Restaurant der Testdaten (`pnpm seed`), im Verzeichnis über `enrolSeedRestaurant`.
export const SEED_RESTAURANT = 'Pizzeria Vorführung (erfunden)';
export const LOCK_REASON = 'Im Betreiber-Zugriff gesperrt.';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Ein frisches Konto, angemeldet im Betreiber-Bereich.
export async function signInAsOperator(page: Page): Promise<OperatorAccount> {
  const account = createOperatorAccount();
  await page.goto('/');
  await page.getByLabel('Anmeldename').fill(account.login);
  await page.getByLabel('Passwort').fill(account.password);
  await page.getByLabel('Code', { exact: true }).fill(account.code());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Alle Restaurants' })).toBeVisible();
  return account;
}

// Angemeldet auf der Übersicht: Seite des Restaurants, „In den Betrieb gehen“, Code erneut; gibt die Herkunft der
// Restaurant-App zurück.
export async function goIntoRestaurant(
  page: Page,
  restaurant: string,
  code: string,
): Promise<string> {
  await page
    .getByRole('table', { name: 'Alle Restaurants' })
    .getByRole('link', { name: restaurant })
    .click();
  await page
    .getByRole('region', { name: 'Betrieb' })
    .getByRole('button', { name: 'In den Betrieb gehen' })
    .click();
  const form = page.getByRole('form', { name: 'Code bestätigen' });
  const redeemed = page.waitForResponse((response) =>
    response.url().endsWith('/api/staff-access/redeem'),
  );
  await form.getByRole('textbox', { name: 'Code' }).fill(code);
  await form.getByRole('button', { name: 'Betrieb öffnen' }).click();
  const origin = new URL((await redeemed).url()).origin;
  await page.waitForURL(`${origin}/**`);
  await expect(page.getByRole('region', { name: /^Betreiber-Zugriff/ })).toContainText(
    `Betreiber-Zugriff auf ${restaurant}.`,
  );
  return origin;
}

export async function enterRestaurant(page: Page, restaurant: string): Promise<string> {
  const account = await signInAsOperator(page);
  return goIntoRestaurant(page, restaurant, account.code());
}

// Bild der ganzen Seite in den Ergebnis-Ordner des Laufs.
export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({
    path: test.info().outputPath(`${name}.png`),
    animations: 'disabled',
    caret: 'hide',
    fullPage: true,
  });
}

// axe hell und dunkel, je mit Bild; danach wieder hell.
export async function axeBothSchemes(page: Page, name: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations, `axe ${name} ${colorScheme}`).toEqual([]);
    await shot(page, `${name}-${colorScheme}`);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

export async function expectNoOverflow(page: Page, where: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `Überlauf ${where}`).toBeLessThanOrEqual(0);
}
