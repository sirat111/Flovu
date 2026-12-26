import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createOperatorAccount, ensureDemoCustomers } from './betreiber-konto.js';

// Vertrag je Kunde im echten Browser gegen den echten Server: aus der Preisliste ableiten, Preis ändern, anlegen,
// zweite Fassung, Verlauf, eine Fassung, zweites Fenster, Fehler. Eine einzige Anmeldung für alle Schritte: Die Bremse
// je Herkunft zählt die Anmeldeversuche aller Betreiber-Fälle zusammen. Fassungen lassen sich nicht löschen; der Test
// sucht sich deshalb einen Kunden ohne Vertrag. Alle Beträge sind erkennbar erfunden. Keine festen Wartezeiten.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const WIDTHS = [
  { name: 'breit', width: 1280, height: 800 },
  { name: 'mittel', width: 800, height: 900 },
  // 1280 px bei 200 % Zoom.
  { name: 'zoom', width: 640, height: 800 },
  { name: 'schmal', width: 390, height: 844 },
  { name: 'eng', width: 320, height: 800 },
] as const;
const MIN_TARGET_PX = 44;
const CONTRACT_API = '**/api/operator/customers/*/contract';
const CUSTOMER_PATH = /^\/kunden\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NOTHING_YET = 'Noch kein Vertrag. Die erste Fassung wird aus der Preisliste vorausgefüllt.';
const CONFLICT = 'Inzwischen gibt es eine neuere Fassung.';
const AMOUNTS = /11,11|22,22|20,00|3,33|1,23|99,99|1111|2222|2000/;

const main = (page: Page) => page.getByRole('main');
const contractBlock = (page: Page) => page.getByRole('region', { name: 'Vertrag', exact: true });
const history = (page: Page) => page.getByRole('table', { name: 'Verlauf' });
const createButton = (page: Page) => page.getByRole('button', { name: 'Fassung anlegen' });
const box = (scope: Page | Locator, name: string) =>
  scope.getByRole('checkbox', { name: new RegExp(`^${name}`) });
const price = (scope: Page | Locator, name: string) =>
  scope.getByLabel(`${name}, Preis im Monat, in Euro`, { exact: true });
const pathOf = (page: Page): string => new URL(page.url()).pathname;
const germanDay = (day: string): string => day.split('-').reverse().join('.');

function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

// axe und ein Bild je Breite und Thema; die Bilder dienen dem Abgleich mit der Vorlage. Dazu je Breite kein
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
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `Querscrollen ${name} ${size.name}`).toBe(0);
    // Der Link einer Tabellenzeile spannt die ganze Zeile; gemessen wird deshalb diese.
    const heights = await main(page)
      .locator('button, input, select, a:not(.table__link), tr:has(.table__link)')
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(0);
    expect(Math.min(...heights), `Tippziele ${name} ${size.name}`).toBeGreaterThanOrEqual(
      MIN_TARGET_PX,
    );
  }
  await page.setViewportSize({ width: WIDTHS[0].width, height: WIDTHS[0].height });
  await page.emulateMedia({ colorScheme: 'light' });
}

// Windows-Kontrastdesign überschreibt Farben: Ein gesperrtes Kästchen muss sich dort trotzdem vom freien abheben.
async function expectLockedStandsOut(page: Page, locked: Locator, free: Locator): Promise<void> {
  const frame = (check: Locator) =>
    check.locator('.check__box').evaluate((element) => getComputedStyle(element).borderTopColor);
  await page.emulateMedia({ forcedColors: 'active' });
  expect(await frame(locked)).not.toBe(await frame(free));
  await page.emulateMedia({ forcedColors: 'none' });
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

// Eine Fassung der Preisliste ab heute mit bekannten Beträgen, damit das Ableiten etwas Bestimmtes zeigt.
async function priceListForToday(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Preisliste' })
    .click();
  await main(page).getByRole('link', { name: 'Neue Fassung' }).click();
  const form = page.getByRole('form', { name: 'Neue Fassung' });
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
    await form.getByLabel(label, { exact: true }).fill(value);
  }
  await createButton(page).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Fassung', exact: true })).toBeFocused();
}

// Der erste Kunde der Liste, der noch keinen Vertrag hat; gibt seine Adresse und seinen Namen zurück.
async function customerWithoutContract(page: Page): Promise<{ path: string; name: string }> {
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Kunden' })
    .click();
  const links = page.getByRole('table', { name: 'Alle Restaurants' }).getByRole('link');
  await expect(links.first()).toBeVisible();
  const count = await links.count();
  for (let index = 0; index < count; index += 1) {
    const name = (await links.nth(index).locator('bdi').innerText()).trim();
    await links.nth(index).click();
    const create = contractBlock(page).getByRole('link', { name: 'Vertrag anlegen' });
    const more = contractBlock(page).getByRole('link', { name: 'Neue Fassung' });
    await expect(create.or(more)).toBeVisible();
    if (await create.isVisible()) return { path: pathOf(page), name };
    await page.goBack();
    await expect(links.first()).toBeVisible();
  }
  throw new Error('Kein Kunde ohne Vertrag: die Testdatenbank neu aufsetzen.');
}

test.beforeAll(() => {
  ensureDemoCustomers();
});

test('Vertrag: ableiten, ändern, anlegen, zweite Fassung, Verlauf, zweites Fenster, Tastatur; axe hell und dunkel', async ({
  page,
}) => {
  // Viele Zustände je vier Breiten und zwei Themen in einem Fall, damit eine Anmeldung reicht.
  test.setTimeout(420_000);
  const consoleTexts: string[] = [];
  page.on('console', (message) => consoleTexts.push(message.text()));

  await page.goto('/');
  const account = createOperatorAccount();
  await page.getByLabel('Anmeldename').fill(account.login);
  await page.getByLabel('Passwort').fill(account.password);
  await page.getByLabel('Code', { exact: true }).fill(account.code());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Kunden' })).toBeFocused();

  await priceListForToday(page);
  const customer = await customerWithoutContract(page);
  expect(pathOf(page)).toMatch(CUSTOMER_PATH);
  await expect(contractBlock(page).getByText(NOTHING_YET)).toBeVisible();
  await expect(page).toHaveTitle('flovu · Betreiber · Kunde');
  await checkLooks(page, 'ohne');

  // Erste Fassung: aus der heutigen Preisliste abgeleitet.
  await contractBlock(page).getByRole('link', { name: 'Vertrag anlegen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Vertrag', exact: true })).toBeFocused();
  expect(pathOf(page)).toBe(`${customer.path}/vertrag/neu`);
  await expect(page).toHaveTitle('flovu · Betreiber · Vertrag');
  const form = page.getByRole('form', { name: `Erste Fassung für ${customer.name}` });
  await expect(form).toBeVisible();
  await expect(form.getByText(/^Vorausgefüllt mit der Preisliste, gültig ab /)).toBeVisible();
  await expect(price(form, 'Basis')).toHaveValue('11,11');
  await expect(form.getByLabel('Provision KI-Bestellungen, in Prozent')).toHaveValue('1,23');
  await expect(form.getByLabel('Einrichtung einmalig, in Euro')).toHaveValue('99,99');
  const today = await form.getByLabel('Gültig ab').inputValue();
  const tomorrow = nextDay(today);

  // Tastatur: Leertaste hakt an; die Station bleibt ohne Küchenmanager gesperrt.
  const station = box(form, 'Weitere Küchenstation');
  await station.focus();
  await page.keyboard.press('Space');
  await expect(station).toHaveAttribute('aria-checked', 'false');
  await expect(station).toHaveAttribute('aria-disabled', 'true');
  await expectLockedStandsOut(page, station, box(form, 'Fahrermanager'));
  await box(form, 'Küchenmanager').focus();
  await page.keyboard.press('Space');
  await expect(box(form, 'Küchenmanager')).toHaveAttribute('aria-checked', 'true');
  await expect(price(form, 'Küchenmanager')).toHaveValue('22,22');
  await station.focus();
  await page.keyboard.press('Space');
  await expect(station).toHaveAttribute('aria-checked', 'true');
  await expect(form.getByLabel('Weitere Küchenstation, Anzahl', { exact: true })).toHaveValue('1');
  await page.keyboard.press('Tab');
  await expect(form.getByLabel('Weitere Küchenstation, Preis je Station, in Euro')).toBeFocused();

  // Preis ändern, KI-Telefon buchen: Der Mindestbetrag erscheint.
  await price(form, 'Küchenmanager').fill('20,00');
  await box(form, 'KI-Telefon').click();
  await expect(form.getByLabel(/^Mindestbetrag im Monat, in Euro/)).toBeVisible();
  await checkLooks(page, 'neu');

  // Falsche Anzahl: Fehler am Feld, Fokus dort, nichts gesendet.
  const count = form.getByLabel('Weitere Küchenstation, Anzahl', { exact: true });
  await count.fill('0');
  await createButton(page).click();
  await expect(count).toBeFocused();
  await expect(count).toHaveAttribute('aria-invalid', 'true');
  await checkLooks(page, 'eingabefehler');
  await count.fill('2');

  await createButton(page).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Kunde', exact: true })).toBeFocused();
  expect(pathOf(page)).toBe(customer.path);
  const booked = contractBlock(page).getByRole('table', { name: /^Gebuchte Module/ });
  await expect(booked.getByRole('row').filter({ hasText: 'Küchenmanager' })).toContainText('20,00');
  await expect(booked.getByRole('row').filter({ hasText: 'Weitere Küchenstation' })).toContainText(
    '2 × 3,33',
  );
  await expect(history(page).getByRole('rowheader')).toHaveCount(1);
  await checkLooks(page, 'erste');

  // Zurück führt nicht in die abgeschickte Eingabe.
  await page.goBack();
  await expect(page.getByRole('form')).toHaveCount(0);
  expect(pathOf(page)).not.toContain('/vertrag/neu');
  await page.goto(customer.path);

  // Zweite Fassung ab morgen, vorausgefüllt mit der heute geltenden.
  await contractBlock(page).getByRole('link', { name: 'Neue Fassung' }).click();
  const later = page.getByRole('form', { name: `Neue Fassung für ${customer.name}` });
  await expect(price(later, 'Küchenmanager')).toHaveValue('20,00');
  await expect(
    later.getByText(`Ab ${germanDay(today)} gibt es schon eine Fassung. Die neue ersetzt sie.`),
  ).toBeVisible();
  await later.getByLabel('Gültig ab').fill(tomorrow);
  await later.getByLabel('Status').selectOption({ label: 'pausiert' });
  await createButton(page).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Kunde', exact: true })).toBeFocused();
  await expect(
    contractBlock(page).getByText(`Ab ${germanDay(tomorrow)} gilt eine neue Fassung: pausiert.`),
  ).toBeVisible();
  await expect(history(page).getByRole('rowheader')).toHaveCount(2);
  await checkLooks(page, 'verlauf');

  // Eine Fassung aus dem Verlauf.
  await history(page)
    .getByRole('link', { name: germanDay(tomorrow) })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Vertrag', exact: true })).toBeFocused();
  await expect(
    page.getByRole('region', { name: `Künftige Fassung für ${customer.name}` }),
  ).toBeVisible();
  await checkLooks(page, 'fassung');
  await page.getByRole('link', { name: 'Zum Kunden' }).click();
  await expect(history(page)).toBeVisible();

  // Vorbelegt wird mit der am gewählten Tag geltenden Fassung: heute die heutige, ab morgen die geplante Pause.
  await contractBlock(page).getByRole('link', { name: 'Neue Fassung' }).click();
  const until = `Gilt nur, bis die Fassung ab ${germanDay(tomorrow)} beginnt. Diese bleibt unverändert.`;
  await expect(later.getByLabel('Status')).toHaveValue('active');
  await expect(later.getByText(until)).toBeVisible();
  await expect(
    later.getByText(`Vorausgefüllt mit der am ${germanDay(today)} geltenden Fassung, gültig ab `),
  ).toBeVisible();
  await checkLooks(page, 'vor-plan');
  await later.getByLabel('Gültig ab').fill(tomorrow);
  await expect(later.getByLabel('Status')).toHaveValue('paused');
  await expect(
    later.getByText(
      `Vorausgefüllt mit der am ${germanDay(tomorrow)} geltenden Fassung, gültig ab `,
    ),
  ).toBeVisible();
  await expect(later.getByText(until)).toHaveCount(0);
  await checkLooks(page, 'im-plan');
  await page.getByRole('link', { name: 'Zum Kunden' }).click();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(history(page)).toBeVisible();

  // Zweites Fenster: Dort entsteht zuerst eine Fassung; das erste bekommt den Konflikt und behält seine Eingaben.
  await contractBlock(page).getByRole('link', { name: 'Neue Fassung' }).click();
  await expect(later).toBeVisible();
  await price(later, 'Basis').fill('12,12');
  const second = await page.context().newPage();
  await second.goto(`${customer.path}/vertrag/neu`);
  await second.getByRole('button', { name: 'Fassung anlegen' }).click();
  await expect(second.getByRole('heading', { level: 1, name: 'Kunde', exact: true })).toBeVisible();
  await second.close();
  await createButton(page).click();
  await expect(page.getByText(CONFLICT, { exact: true })).toBeVisible();
  await expect(price(later, 'Basis')).toHaveValue('12,12');
  await expect(createButton(page)).toBeFocused();
  await checkLooks(page, 'konflikt');

  // Server nicht erreichbar: Meldung und „Erneut versuchen“.
  await page.goto(customer.path);
  await page.route(CONTRACT_API, (route) => route.abort());
  await page.reload();
  const retry = contractBlock(page).getByRole('button', { name: 'Erneut versuchen' });
  await expect(retry).toBeVisible();
  await checkLooks(page, 'fehler');
  await page.unroute(CONTRACT_API);
  await retry.click();
  await expect(history(page)).toBeVisible();

  // Kündigen, während ab morgen noch eine Pause geplant ist: Die Frage nennt sie, danach bleibt es gekündigt.
  const versions = await history(page).getByRole('rowheader').count();
  await contractBlock(page).getByRole('link', { name: 'Neue Fassung' }).click();
  await later.getByLabel('Status').selectOption({ label: 'gekündigt' });
  await checkLooks(page, 'kuendigen');
  await createButton(page).click();
  const question = page.getByRole('dialog', { name: 'Auch die spätere Fassung kündigen?' });
  await expect(question).toContainText(germanDay(tomorrow));
  await checkLooks(page, 'kuendigen-frage');
  await question.getByRole('button', { name: 'Mit kündigen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Kunde', exact: true })).toBeFocused();
  await expect(contractBlock(page).getByText(/^Gekündigt/)).toBeVisible();
  await expect(contractBlock(page).getByText(/gilt eine neue Fassung/)).toHaveCount(0);
  await expect(history(page).getByRole('rowheader')).toHaveCount(versions + 2);
  await checkLooks(page, 'gekuendigt');

  await expectNothingStored(page);
  const url = new URL(page.url());
  expect(url.search + url.hash).toBe('');
  expect(consoleTexts.join('\n')).not.toMatch(AMOUNTS);
});
