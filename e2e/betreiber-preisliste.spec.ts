import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createOperatorAccount } from './betreiber-konto.js';

// Preisliste des Betreiber-Bereichs im echten Browser gegen den echten Server. Eine einzige Anmeldung für alle
// Schritte: Die Bremse je Herkunft zählt die Anmeldeversuche aller Betreiber-Fälle zusammen. Alle Beträge sind
// erkennbar erfunden. Fassungen lassen sich nicht löschen; der Test rechnet deshalb mit vorhandenen und prüft nur
// Tage, deren Antwort allein von seinen eigenen, zuletzt angelegten Fassungen abhängt. Keine festen Wartezeiten.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const VERSION_PATH = /^\/preisliste\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LIST_API = '**/api/operator/price-list';
const WIDTHS = [
  { name: 'breit', width: 1280, height: 800 },
  { name: 'schmal', width: 390, height: 844 },
] as const;
const MIN_TARGET_PX = 52;
// Ein Tag, an dem sicher noch keine Fassung galt: „Gültig ab“ liegt nie vor dem Tag des Anlegens.
const LONG_AGO = '2000-01-01';

const main = (page: Page) => page.getByRole('main');
const dayBlock = (page: Page) => page.getByRole('region', { name: 'Preise am Stichtag' });
const versionsTable = (page: Page) => page.getByRole('table', { name: 'Alle Fassungen' });
const form = (page: Page) => page.getByRole('form', { name: 'Neue Fassung' });
const createButton = (page: Page) => page.getByRole('button', { name: 'Fassung anlegen' });
const basePrice = (scope: ReturnType<typeof main>) =>
  scope.getByRole('row').filter({ hasText: 'Basis' }).getByRole('cell');
const pathOf = (page: Page): string => new URL(page.url()).pathname;

const germanDay = (day: string): string => day.split('-').reverse().join('.');
function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

// axe und ein Bild je Breite und Thema; die Bilder dienen dem Abgleich mit der Vorlage. Dazu bei 320 px kein
// Querscrollen und im Inhalt keine zu kleinen Tippziele.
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
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `Querscrollen ${name}`).toBe(0);
  // Der Link einer Tabellenzeile spannt die ganze Zeile; gemessen wird deshalb diese.
  const heights = await main(page)
    .locator('button, input, a:not(.table__link), tr:has(.table__link)')
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(0);
  expect(Math.min(...heights), `Tippziele ${name}`).toBeGreaterThanOrEqual(MIN_TARGET_PX);
  await page.setViewportSize({ width: WIDTHS[0].width, height: WIDTHS[0].height });
  await page.emulateMedia({ colorScheme: 'light' });
}

async function askFor(page: Page, day: string): Promise<void> {
  await dayBlock(page).getByLabel('Stichtag').fill(day);
  await dayBlock(page).getByRole('button', { name: 'Anzeigen' }).click();
}

async function openForm(page: Page): Promise<void> {
  await main(page).getByRole('link', { name: 'Neue Fassung' }).click();
  await expect(form(page)).toBeVisible();
  expect(pathOf(page)).toBe('/preisliste/neu');
}

async function create(page: Page): Promise<string> {
  await createButton(page).click();
  await expect(page).toHaveURL((url) => VERSION_PATH.test(url.pathname));
  await expect(page.getByRole('heading', { level: 1, name: 'Fassung', exact: true })).toBeFocused();
  return pathOf(page);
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

test('Preisliste: Fassungen anlegen und berichtigen, Stichtag, Fehler, Neuladen, Zurück; axe hell und dunkel', async ({
  page,
}) => {
  // Viele Zustände je zwei Breiten und Themen in einem Fall, damit eine Anmeldung reicht.
  test.setTimeout(180_000);
  const consoleTexts: string[] = [];
  page.on('console', (message) => consoleTexts.push(message.text()));

  await page.goto('/');
  const account = createOperatorAccount();
  await page.getByLabel('Anmeldename').fill(account.login);
  await page.getByLabel('Passwort').fill(account.password);
  await page.getByLabel('Code', { exact: true }).fill(account.code());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();

  const nav = page.getByRole('navigation', { name: 'Bereiche' });
  await nav.getByRole('link', { name: 'Preisliste' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Preisliste' })).toBeFocused();
  expect(pathOf(page)).toBe('/preisliste');
  await expect(page).toHaveTitle('flovu · Betreiber · Preisliste');
  const empty = page.getByRole('heading', { level: 2, name: 'Noch keine Preisliste.' });
  await expect(empty.or(versionsTable(page))).toBeVisible();
  const startedEmpty = await empty.isVisible();
  if (startedEmpty) await checkLooks(page, 'leer');

  // Erste eigene Fassung, gültig ab heute. „Heute“ nennt der Server.
  await openForm(page);
  const today = await form(page).getByLabel('Gültig ab').inputValue();
  const tomorrow = nextDay(today);
  const amounts = {
    Basis: '11,11',
    Küchenmanager: '22,22',
    'Weitere Küchenstation': '3,33',
    Fahrermanager: '44,44',
    Website: '55,55',
    'KI-Telefon': '0',
    WhatsApp: '0',
    'Provision KI-Bestellungen, in Prozent': '1,23',
    'Einrichtung einmalig, in Euro': '99,99',
  };
  for (const [label, value] of Object.entries(amounts)) {
    await form(page).getByLabel(label, { exact: true }).fill(value);
  }
  await checkLooks(page, 'neu');

  // Ein Punkt statt des Kommas: Fehler am Feld, nichts wird gesendet.
  const kitchen = form(page).getByLabel('Küchenmanager', { exact: true });
  await kitchen.fill('22.22');
  await createButton(page).click();
  await expect(kitchen).toBeFocused();
  await expect(kitchen).toHaveAttribute('aria-invalid', 'true');
  await expect(form(page).getByText(/^Betrag wie 12,50 eingeben/)).toBeVisible();
  await checkLooks(page, 'eingabefehler');
  await kitchen.fill('22,22');

  // Ohne Antwort bleibt unklar, ob die Fassung entstand; die Eingaben bleiben stehen.
  await page.route(LIST_API, (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  );
  await createButton(page).click();
  await expect(
    page.getByText('Unklar, ob die Fassung angelegt wurde.', { exact: true }),
  ).toBeVisible();
  await expect(kitchen).toHaveValue('22,22');
  await checkLooks(page, 'unklar');
  await page.unroute(LIST_API);

  const firstPath = await create(page);
  const firstVersion = page.getByRole('region', { name: 'Gültig', exact: true });
  await expect(basePrice(firstVersion)).toHaveText('11,11 €');
  await expect(firstVersion).toContainText('1,23 %');
  await expect(page).toHaveTitle('flovu · Betreiber · Fassung');
  await checkLooks(page, 'fassung');

  // Neuladen bleibt bei der Fassung, Zurück führt zur Übersicht und nicht ins Formular.
  await page.reload();
  await expect(basePrice(firstVersion)).toHaveText('11,11 €');
  expect(pathOf(page)).toBe(firstPath);
  await page.goBack();
  await expect(versionsTable(page)).toBeVisible();
  expect(pathOf(page)).toBe('/preisliste');

  // Zweite Fassung ab morgen, vorausgefüllt mit der ersten.
  await openForm(page);
  const base = form(page).getByLabel('Basis', { exact: true });
  await expect(base).toHaveValue('11,11');
  await form(page).getByLabel('Gültig ab').fill(tomorrow);
  await base.fill('22,22');
  await create(page);
  await expect(
    page.getByRole('region', { name: `Ab ${germanDay(tomorrow)}`, exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Zur Preisliste' }).click();

  // Stichtag: heute beim Öffnen, dann vor der ersten Fassung, am Grenztag und wieder heute.
  await expect(basePrice(dayBlock(page))).toHaveText('11,11 €');
  await checkLooks(page, 'uebersicht');
  await askFor(page, LONG_AGO);
  await expect(dayBlock(page).getByRole('status')).toHaveText(
    'Am 01.01.2000 galt noch keine Fassung.',
  );
  await expect(dayBlock(page).getByRole('table')).toHaveCount(0);
  await checkLooks(page, 'vorher');
  await askFor(page, tomorrow);
  await expect(dayBlock(page).getByRole('status')).toHaveText(
    `Am ${germanDay(tomorrow)} gilt die Fassung ab ${germanDay(tomorrow)}.`,
  );
  await expect(basePrice(dayBlock(page))).toHaveText('22,22 €');
  await askFor(page, today);
  await expect(basePrice(dayBlock(page))).toHaveText('11,11 €');

  // Berichtigung: neue Fassung mit demselben Datum ersetzt die erste.
  await openForm(page);
  await expect(base).toHaveValue('22,22');
  await expect(
    form(page).getByText(
      `Ab ${germanDay(today)} gibt es schon eine Fassung. Die neue ersetzt sie.`,
    ),
  ).toBeVisible();
  await base.fill('33,33');
  await create(page);
  await page.getByRole('link', { name: 'Zur Preisliste' }).click();
  await expect(basePrice(dayBlock(page))).toHaveText('33,33 €');
  const replaced = versionsTable(page)
    .getByRole('row')
    .filter({ has: page.locator(`a[href="${firstPath}"]`) });
  await expect(replaced.getByRole('cell').first()).toHaveText('ersetzt');
  if (startedEmpty) {
    await expect(versionsTable(page).getByRole('rowheader')).toHaveCount(3);
  }

  // Zweites Fenster: Dort entsteht zuerst eine Fassung; das erste nimmt sie nicht zurück und behält seine Eingaben.
  await openForm(page);
  await base.fill('44,44');
  const second = await page.context().newPage();
  await second.goto('/preisliste/neu');
  await create(second);
  await second.close();
  await createButton(page).click();
  await expect(
    page.getByText('Inzwischen gibt es eine neuere Fassung.', { exact: true }),
  ).toBeVisible();
  await expect(base).toHaveValue('44,44');
  await checkLooks(page, 'zweites-fenster');
  await page.getByRole('link', { name: 'Alle Fassungen ansehen' }).click();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(versionsTable(page)).toBeVisible();

  // Server nicht erreichbar: Meldung und „Erneut versuchen“.
  await page.route(LIST_API, (route) => route.abort());
  await page.reload();
  const retry = page.getByRole('button', { name: 'Erneut versuchen' });
  await expect(retry).toBeVisible();
  await checkLooks(page, 'fehler');
  await page.unroute(LIST_API);
  await retry.click();
  await expect(versionsTable(page)).toBeVisible();

  // Kontrastdesign des Systems: ein Bild zum Ansehen.
  await page.emulateMedia({ forcedColors: 'active' });
  await page.screenshot({
    path: test.info().outputPath('uebersicht-kontrastdesign.png'),
    fullPage: true,
  });
  await page.emulateMedia({ forcedColors: 'none' });

  await page.goto('/preisliste/7e57e57e-0000-4000-8000-00000000ffff');
  await expect(page.getByText('Diese Fassung gibt es nicht.', { exact: true })).toBeVisible();

  await expectNothingStored(page);
  const url = new URL(page.url());
  expect(url.search + url.hash).toBe('');
  expect(consoleTexts.join('\n')).not.toMatch(/11,11|22,22|33,33|44,44|1111|2222|3333|4444/);
});
