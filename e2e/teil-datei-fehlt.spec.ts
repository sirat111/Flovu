import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { acknowledgeAll } from './live-aufbau.js';
import { readBuiltWorker, type WorkerFile } from './neue-fassung.js';

// Die App lädt „Neue Bestellung“, „Ändern“ und den Inhaber-Bereich als eigene Teile nach. Nach einer Auslieferung hat der
// Server nur noch die Teile der neuen Fassung: Ein Tablet, das noch auf der alten steht und dessen Seite noch keinem
// Service Worker gehört (erster Lauf), bekommt dann 404. Nie bleibt die Seite weiß, nie geht Getipptes verloren.
// Erfundene Rufnummer. Keine festen Wartezeiten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const PHONE = '+49 30 23125 784';
const ORDER_PAGES = '**/assets/order-pages-*.js';
const OWNER_PAGES = '**/assets/OwnerPages-*.js';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

interface Person {
  readonly name: string;
  readonly pin: string;
}

function seedAndRead() {
  const lines = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim());
  const personOf = (role: string): Person => {
    for (const line of lines) {
      const match = new RegExp(`^(.*\\S)\\s{2,}${role}\\s+PIN\\s+(\\d{4,6})$`).exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined) {
        return { name: match[1], pin: match[2] };
      }
    }
    throw new Error(`keine Person mit Rolle ${role} in der Seed-Ausgabe`);
  };
  const deviceCode = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line));
  if (deviceCode === undefined) throw new Error('Geraete-Code nicht in der Seed-Ausgabe gefunden');
  return { deviceCode, counter: personOf('annahme'), owner: personOf('owner') };
}

let seed: ReturnType<typeof seedAndRead>;
let worker: WorkerFile;

test.beforeAll(() => {
  seed = seedAndRead();
  worker = readBuiltWorker();
});

test.afterEach(() => {
  worker.restore();
});

// So antwortet der Server auf einen Teil, den es nicht mehr gibt.
async function partGone(page: Page, part: string): Promise<void> {
  await page.route(part, (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not_found"}' }),
  );
}

// Playwright zeigt keine Anfragen, die eine Seite beim Verlassen noch abschickt. Festgehalten wird deshalb der Ruf selbst.
async function noteReportsOnLeave(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (input === '/api/client-errors' && init?.keepalive === true) {
        sessionStorage.setItem('sent-on-leave', typeof init.body === 'string' ? init.body : '');
      }
      return send(input, init);
    };
  });
}

async function setUpDevice(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('textbox').fill(seed.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

async function enter(page: Page, area: 'Annahme' | 'Inhaber', person: Person): Promise<void> {
  await page.getByRole('button', { name: new RegExp(`^${area}`) }).click();
  await page
    .getByRole('button', { name: new RegExp(person.name.replace(/[()]/g, '\\$&')) })
    .click();
  for (const digit of person.pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

const startPickup = (page: Page) =>
  page
    .getByRole('group', { name: 'Neue Bestellung' })
    .getByRole('button', { name: /Abholung/ })
    .click();

const phoneField = (page: Page) => page.getByRole('textbox', { name: /^Rufnummer/ });
const ownerMissing = (page: Page) =>
  page.getByRole('heading', { name: 'Der Inhaberbereich lädt gerade nicht.' });

async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.dataset.sameDocument = '';
  });
}

const sameDocument = (page: Page) =>
  page.evaluate(() => 'sameDocument' in document.documentElement.dataset);

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

test('„Neue Bestellung“ kommt schon vor der Anmeldung und öffnet dann auch ohne Netz', async ({
  page,
  context,
}) => {
  const part = page.waitForResponse(ORDER_PAGES);
  await setUpDevice(page);
  expect((await part).ok()).toBe(true);
  await enter(page, 'Annahme', seed.counter);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();

  await context.setOffline(true);
  await startPickup(page);
  await expect(phoneField(page)).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  // Ohne Service Worker: Mit ihm lädt sich die App selbst neu, sobald er alle Teile hat (nächster Test).
  test(`fehlt „Neue Bestellung“, sagt die App es und versucht es auf Tipp neu (${colorScheme})`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ baseURL: baseURL ?? '', serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme });
    await partGone(page, ORDER_PAGES);
    await setUpDevice(page);
    await enter(page, 'Annahme', seed.counter);
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    // Eine klingelnde Bestellung hielte das Neuladen auf.
    await acknowledgeAll(page);
    await startPickup(page);

    const missing = page.getByRole('heading', { name: '„Neue Bestellung“ lädt gerade nicht.' });
    await expect(missing).toBeVisible();
    await expect(missing).toBeFocused();
    await expect(page.getByRole('button', { name: 'Neu laden' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Ansichten' })).toBeVisible();
    await expectNoAxeViolations(page);

    // „Ändern“ kommt mit demselben Teil.
    await page.getByRole('link', { name: /^Bestellungen/ }).click();
    await page
      .getByRole('button', { name: /^Bestellung .+ öffnen$/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Ändern', exact: true }).click();
    await expect(page.getByRole('heading', { name: '„Ändern“ lädt gerade nicht.' })).toBeFocused();
    await expectNoAxeViolations(page);
    await page.getByRole('button', { name: 'Übersicht', exact: true }).click();
    await page.keyboard.press('Escape');
    await startPickup(page);
    await expect(missing).toBeVisible();

    await page.unroute(ORDER_PAGES);
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();
    await phoneField(page).fill(PHONE);
    await expect(phoneField(page)).toHaveValue(PHONE);
    await context.close();
  });
}

test('fehlt „Neue Bestellung“ im ersten Lauf, lädt die App selbst neu und steht dann in der Übersicht', async ({
  page,
}) => {
  await partGone(page, ORDER_PAGES);
  await setUpDevice(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await enter(page, 'Annahme', seed.counter);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  // Eine klingelnde Bestellung hielte das Neuladen auf.
  await acknowledgeAll(page);
  await markDocument(page);
  await startPickup(page);

  // Nicht auf „Neue Bestellung“, wo statt der gewählten Abholung „Lieferung“ stünde.
  await expect.poll(() => sameDocument(page)).toBe(false);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  await startPickup(page);
  await expect(phoneField(page)).toBeVisible();
});

test('fehlt ein Teil, weil es eine neue Fassung gibt, holt die App sie sofort und zeigt die Seite', async ({
  page,
}) => {
  await noteReportsOnLeave(page);
  await setUpDevice(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await markDocument(page);
  await partGone(page, OWNER_PAGES);
  worker.deployNewVersion();

  await enter(page, 'Inhaber', seed.owner);

  // Ohne Ruhefrist und ohne Handgriff: neu geladen, noch angemeldet, die Seite ist da.
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
  expect(await sameDocument(page)).toBe(false);
  // Die Meldung an den Server geht mit dem Neuladen nicht verloren.
  expect(await page.evaluate(() => sessionStorage.getItem('sent-on-leave'))).toContain(
    'client.unexpected',
  );
});

test('mit einer offenen Eingabe lädt die App nicht neu; die Eingabe bleibt stehen', async ({
  page,
}) => {
  await setUpDevice(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await enter(page, 'Annahme', seed.counter);
  await startPickup(page);
  await phoneField(page).fill(PHONE);
  await markDocument(page);
  await partGone(page, OWNER_PAGES);
  worker.deployNewVersion();

  await page.getByRole('button', { name: /Zur Bereichswahl/ }).click();
  await enter(page, 'Inhaber', seed.owner);
  await expect(ownerMissing(page)).toBeVisible();
  const why = page.locator('main p').first();
  await expect(why).toContainText('Sie lädt, sobald nichts mehr offen ist.');
  await expect(why).toContainText('Offen ist noch etwas in der Annahme');
  await expect(page.getByRole('button', { name: 'Neu laden' })).toHaveCount(0);

  await page.getByRole('button', { name: /Zur Bereichswahl/ }).click();
  await enter(page, 'Annahme', seed.counter);
  await page.getByRole('button', { name: /offene Eingabe/i }).click();
  await expect(phoneField(page)).toHaveValue(PHONE);
  expect(await sameDocument(page)).toBe(true);
});
