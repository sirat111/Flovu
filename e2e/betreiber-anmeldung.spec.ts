import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { e2ePortFrom } from '../tools/e2e/e2e-port.js';
import {
  createOperatorAccount,
  ensureDemoCustomers,
  type OperatorAccount,
} from './betreiber-konto.js';

// Betreiber-Bereich im echten Browser gegen den echten Server unter `http://operator.localhost:<port>` (ADR 0071 mit
// Nachtrag zum lokalen Weg). Jede Anmeldung hat ihr eigenes, frisch angelegtes Konto: Ein Code gilt nur einmal. Die
// Bremse je Herkunft lässt zehn Anmeldeversuche je Minute zu; die Fälle zusammen bleiben darunter. Keine festen
// Wartezeiten — nur Warten auf Zustand.

const SESSION_COOKIE = '__Host-flovu_operator';
const RESTAURANT_URL = `http://127.0.0.1:${e2ePortFrom(process.env)}`;
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const FAILURE_TITLE = 'Anmeldung nicht möglich.';
const FAILURE_TEXT = 'Prüfe Name, Passwort und Code.';

const signInForm = (page: Page) => page.getByRole('form', { name: 'Anmelden' });
const signInButton = (page: Page) => page.getByRole('button', { name: 'Anmelden', exact: true });
const signOutButton = (page: Page) => page.getByRole('button', { name: 'Abmelden' });
const loginField = (page: Page) => page.getByLabel('Anmeldename');
const passwordField = (page: Page) => page.getByLabel('Passwort');
const codeField = (page: Page) => page.getByLabel('Code', { exact: true });
const failureNote = (page: Page) => page.getByText(FAILURE_TITLE, { exact: true });

async function fillSignIn(
  page: Page,
  login: string,
  password: string,
  code: string,
): Promise<void> {
  await loginField(page).fill(login);
  await passwordField(page).fill(password);
  await codeField(page).fill(code);
  await signInButton(page).click();
}

async function signIn(page: Page, account: OperatorAccount): Promise<void> {
  await fillSignIn(page, account.login, account.password, account.code());
  await expect(signOutButton(page)).toBeVisible();
}

// Im Browser gefragt, mit dessen Cookies: Node löst `operator.localhost` nicht überall auf.
async function sessionStatus(page: Page): Promise<number> {
  return page.evaluate(async () => (await fetch('/api/operator/session')).status);
}

// `path`: die Adresse, die dastehen darf. Nach einer Anmeldung ist es die der Startseite, der Kundenliste.
async function expectNothingStored(page: Page, path: '/' | '/kunden' = '/'): Promise<void> {
  const stored = await page.evaluate(async () => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    databases: (await window.indexedDB.databases()).length,
  }));
  expect(stored).toEqual({ local: 0, session: 0, databases: 0 });
  const url = new URL(page.url());
  expect(url.pathname).toBe(path);
  expect(url.search).toBe('');
  expect(url.hash).toBe('');
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    // Ohne Übergänge: Sonst misst axe beim Wechsel des Themas eine Zwischenfarbe des Knopfes statt der fertigen.
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations, `axe ${colorScheme}`).toEqual([]);
  }
}

test('die Sitzung überlebt ein Neuladen; ohne Cookie führt Zurückkehren und Neuladen zur Anmeldung', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(signInForm(page)).toBeVisible();

  await signIn(page, createOperatorAccount());
  expect((await context.cookies()).map((cookie) => cookie.name)).toContain(SESSION_COOKIE);

  await page.reload();
  await expect(signOutButton(page)).toBeVisible();
  await expect(signInForm(page)).toHaveCount(0);

  await context.clearCookies();
  // Zurückkehren zur Seite: Die Hülle fragt den Server erneut und endet bei einem klaren 401.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Bitte neu anmelden.', { exact: true })).toBeVisible();
  await expect(signInForm(page)).toBeVisible();

  await page.reload();
  await expect(signInForm(page)).toBeVisible();
  await expect(signOutButton(page)).toHaveCount(0);
});

test('Abmelden führt zur Anmeldung und beendet die Sitzung auf dem Server; nichts liegt im Browser-Speicher', async ({
  page,
  context,
}) => {
  await page.goto('/');
  const account = createOperatorAccount();
  await signIn(page, account);
  await expectNothingStored(page, '/kunden');
  const cookie = (await context.cookies()).find((c) => c.name === SESSION_COOKIE);
  expect(cookie).toBeDefined();
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.secure).toBe(true);
  expect(page.url()).not.toContain(account.login);

  await signOutButton(page).click();
  await expect(signInForm(page)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Betreiber-Bereich' })).toBeFocused();
  expect((await context.cookies()).map((c) => c.name)).not.toContain(SESSION_COOKIE);

  // Das alte Cookie zurücklegen: Der Server kennt die Sitzung nicht mehr.
  if (cookie !== undefined) await context.addCookies([cookie]);
  expect(await sessionStatus(page)).toBe(401);
  await page.reload();
  await expect(signInForm(page)).toBeVisible();
  await expectNothingStored(page, '/kunden');
});

test('falsche Angaben: eine einzige Meldung, Passwort und Code leer, der Name bleibt', async ({
  page,
}) => {
  await page.goto('/');
  const account = createOperatorAccount();

  const code = account.code();
  await fillSignIn(page, account.login, `${account.password} falsch`, code);
  await expect(failureNote(page)).toBeVisible();
  await expect(page.getByText(FAILURE_TEXT, { exact: true })).toBeVisible();
  await expect(failureNote(page)).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveText(`${FAILURE_TITLE} ${FAILURE_TEXT}`);
  await expect(loginField(page)).toHaveValue(account.login);
  await expect(passwordField(page)).toHaveValue('');
  await expect(codeField(page)).toHaveValue('');
  await expect(passwordField(page)).toBeFocused();

  // Richtiges Passwort, falscher Code: dieselbe Meldung, nichts verrät, was falsch war.
  const wrongCode = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
  await passwordField(page).fill(account.password);
  await codeField(page).fill(wrongCode);
  await signInButton(page).click();
  await expect(passwordField(page)).toHaveValue('');
  await expect(failureNote(page)).toHaveCount(1);
  await expect(page.getByText(FAILURE_TEXT, { exact: true })).toBeVisible();
  await expect(loginField(page)).toHaveValue(account.login);
  await expect(signOutButton(page)).toHaveCount(0);
  await expectNothingStored(page);
});

test('nur mit der Tastatur: Tab-Reihenfolge, Enter sendet, Abmelden per Tastatur', async ({
  page,
}) => {
  // Die Kundenliste braucht mindestens eine Zeile, damit der Inhalt ein bedienbares Element hat.
  ensureDemoCustomers();
  await page.goto('/');
  await expect(signInForm(page)).toBeVisible();
  const account = createOperatorAccount();

  await page.keyboard.press('Tab');
  await expect(loginField(page)).toBeFocused();
  await page.keyboard.type(account.login);
  await page.keyboard.press('Tab');
  await expect(passwordField(page)).toBeFocused();
  await page.keyboard.type(account.password);
  await page.keyboard.press('Tab');
  await expect(codeField(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(signInButton(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(codeField(page)).toBeFocused();
  await page.keyboard.type(account.code());
  await page.keyboard.press('Enter');

  await expect(signOutButton(page)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Kunden' })).toBeFocused();
  // Reihenfolge der Seite: Kopf mit „Abmelden“, Seitenleiste, Inhalt. Vorwärts geht es von der Überschrift in den
  // Inhalt, rückwärts über die Seitenleiste zu „Abmelden“.
  const firstCustomer = page
    .getByRole('table', { name: 'Alle Restaurants' })
    .getByRole('link')
    .first();
  await expect(firstCustomer).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(firstCustomer).toBeFocused();
  const areas = page.getByRole('navigation', { name: 'Bereiche' });
  await page.keyboard.press('Shift+Tab');
  await expect(areas.getByRole('link', { name: 'Preisliste' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(areas.getByRole('link', { name: 'Kunden' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(signOutButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(signInForm(page)).toBeVisible();
});

test('axe ohne Befund: Anmeldung, Fehlerzustand und Hülle, hell und dunkel', async ({ page }) => {
  await page.goto('/');
  await expect(signInForm(page)).toBeVisible();
  await expectNoAxeViolations(page);

  const account = createOperatorAccount();
  await fillSignIn(page, account.login, `${account.password} falsch`, account.code());
  await expect(failureNote(page)).toBeVisible();
  await expectNoAxeViolations(page);

  await page.emulateMedia({ colorScheme: 'light' });
  await signIn(page, createOperatorAccount());
  await expectNoAxeViolations(page);
});

test('unter dem Betreiber-Namen kein Service Worker; unter dem Restaurant-Namen die Restaurant-App wie bisher', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(signInForm(page)).toBeVisible();
  const operatorSide = await page.evaluate(async () => ({
    registrations: (await navigator.serviceWorker.getRegistrations()).length,
    controlled: navigator.serviceWorker.controller !== null,
    worker: (await fetch('/sw.js')).status,
    manifest: (await fetch('/manifest.webmanifest')).status,
  }));
  expect(operatorSide).toEqual({ registrations: 0, controlled: false, worker: 404, manifest: 404 });

  const restaurant = await context.newPage();
  await restaurant.goto(`${RESTAURANT_URL}/`);
  await expect(restaurant.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  const restaurantSide = await restaurant.evaluate(async () => ({
    worker: (await fetch('/sw.js')).status,
    operatorApi: (await fetch('/api/operator/session')).status,
  }));
  expect(restaurantSide).toEqual({ worker: 200, operatorApi: 404 });
  await restaurant.close();
});
