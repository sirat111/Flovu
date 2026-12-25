import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Dialog, type Locator, type Page, type Route } from '@playwright/test';
import {
  createOperatorAccount,
  ensureDemoCustomers,
  type OperatorAccount,
} from './betreiber-konto.js';

// Getipptes im Betreiber-Bereich geht nicht ohne Frage verloren, einmal ganz durchgespielt am Vertrag im echten Browser:
// jeder Weg hinaus, Neuladen, Weggehen während des Speicherns, abgelaufene Sitzung. Dass jedes andere Formular dasselbe
// tut, prüfen die Tests in `apps/web-operator`; hier zählen Verlauf, Fokus, Rückfrage des Browsers und Aussehen. Namen
// und Beträge sind erfunden. Keine festen Wartezeiten.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const WIDTHS = [
  { name: 'breit', width: 1280, height: 800 },
  // 1280 px bei 200 % Zoom.
  { name: 'zoom', width: 640, height: 800 },
  { name: 'eng', width: 320, height: 800 },
] as const;
const MIN_TARGET_PX = 44;
const CONTRACT_API = '**/api/operator/customers/*/contract';
// Dasselbe Ziel, anders geschrieben: So lassen sich Lesen und Speichern einzeln stören.
const CONTRACT_READ = '**/customers/*/contract';
const TYPED = '17,17';

const main = (page: Page) => page.getByRole('main');
const contractBlock = (page: Page) => page.getByRole('region', { name: 'Vertrag', exact: true });
const history = (page: Page) => page.getByRole('table', { name: 'Verlauf' });
const contractForm = (page: Page) => page.locator('form.form');
const basePrice = (page: Page) =>
  page.getByLabel('Basis, Preis im Monat, in Euro', { exact: true });
const createButton = (page: Page) => page.getByRole('button', { name: 'Fassung anlegen' });
const toCustomer = (page: Page) => page.getByRole('link', { name: 'Zum Kunden' });
const menuItem = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Bereiche' }).getByRole('link', { name });
const question = (page: Page) => page.getByRole('dialog', { name: 'Eingabe verwerfen?' });
const keep = (page: Page) => question(page).getByRole('button', { name: 'Weiter bearbeiten' });
const discard = (page: Page) => question(page).getByRole('button', { name: 'Verwerfen' });
const pathOf = (page: Page): string => new URL(page.url()).pathname;

async function signIn(page: Page, account: OperatorAccount): Promise<void> {
  await page.getByLabel('Anmeldename').fill(account.login);
  await page.getByLabel('Passwort').fill(account.password);
  await page.getByLabel('Code', { exact: true }).fill(account.code());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// axe, Querscrollen und Tippziele im angegebenen Teil der Seite; ein Bild je Breite und Thema zum Ansehen.
async function checkLooks(page: Page, name: string, part: Locator): Promise<void> {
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
      });
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `Querscrollen ${name} ${size.name}`).toBe(0);
    const heights = await part
      .locator('button, a')
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(0);
    expect(Math.min(...heights), `Tippziele ${name} ${size.name}`).toBeGreaterThanOrEqual(
      MIN_TARGET_PX,
    );
  }
  await page.setViewportSize({ width: WIDTHS[0].width, height: WIDTHS[0].height });
  // Windows-Kontrastdesign: Flächen und Schatten fallen weg, Ränder müssen bleiben. Nur zum Ansehen.
  await page.emulateMedia({ colorScheme: 'light', forcedColors: 'active' });
  await page.screenshot({ path: test.info().outputPath(`${name}-kontrast.png`) });
  await page.emulateMedia({ colorScheme: 'light', forcedColors: null, reducedMotion: null });
}

// Ein Kunde ohne Vertrag; gibt seine Adresse zurück.
async function customerWithoutContract(page: Page): Promise<string> {
  const links = page.getByRole('table', { name: 'Alle Restaurants' }).getByRole('link');
  await expect(links.first()).toBeVisible();
  const count = await links.count();
  for (let index = 0; index < count; index += 1) {
    await links.nth(index).click();
    const create = contractBlock(page).getByRole('link', { name: 'Vertrag anlegen' });
    const more = contractBlock(page).getByRole('link', { name: 'Neue Fassung' });
    await expect(create.or(more)).toBeVisible();
    if (await create.isVisible()) return pathOf(page);
    await page.goBack();
    await expect(links.first()).toBeVisible();
  }
  throw new Error('Kein Kunde ohne Vertrag: die Testdatenbank neu aufsetzen.');
}

// Lädt neu und bleibt, falls der Browser vorher fragt. Fragt er nicht, ist die Seite danach neu geladen.
async function reloadAsks(page: Page): Promise<boolean> {
  const asked = new Promise<boolean>((resolve) => {
    const onDialog = (dialog: Dialog): void => {
      page.off('load', onLoad);
      void dialog.dismiss().then(() => resolve(dialog.type() === 'beforeunload'));
    };
    const onLoad = (): void => {
      page.off('dialog', onDialog);
      resolve(false);
    };
    page.once('dialog', onDialog);
    page.once('load', onLoad);
  });
  await page.evaluate(() => {
    window.setTimeout(() => window.location.reload(), 0);
  });
  return asked;
}

// Hält das Speichern an, bis `finish` sagt, wie es ausgeht.
async function holdSave(
  page: Page,
): Promise<(finish: (route: Route) => Promise<void>) => Promise<void>> {
  let held: ((route: Route) => void) | undefined;
  const sent = new Promise<Route>((resolve) => {
    held = resolve;
  });
  await page.route(CONTRACT_API, async (route) => {
    if (route.request().method() === 'POST') held?.(route);
    else await route.continue();
  });
  return async (finish) => {
    await finish(await sent);
    await page.unroute(CONTRACT_API);
  };
}

test.beforeAll(() => {
  ensureDemoCustomers();
});

test('Vertrag: Jeder Weg hinaus fragt, spätes Speichern und abgelaufene Sitzung sagen, was mit der Eingabe ist', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const consoleTexts: string[] = [];
  page.on('console', (message) => consoleTexts.push(message.text()));

  const account = createOperatorAccount();
  await page.goto('/');
  await signIn(page, account);
  const customer = await customerWithoutContract(page);
  const formPath = `${customer}/vertrag/neu`;
  const openForm = async (link: string): Promise<void> => {
    await contractBlock(page).getByRole('link', { name: link }).click();
    await expect(contractForm(page)).toBeVisible();
    expect(pathOf(page)).toBe(formPath);
  };
  const stillThere = async (): Promise<void> => {
    await expect(question(page)).toHaveCount(0);
    expect(pathOf(page)).toBe(formPath);
    await expect(basePrice(page)).toHaveValue(TYPED);
  };

  // Ohne Änderung fragt nichts, auch der Browser beim Neuladen nicht.
  await openForm('Vertrag anlegen');
  await toCustomer(page).click();
  await expect(contractBlock(page)).toBeVisible();
  await openForm('Vertrag anlegen');
  expect(await reloadAsks(page)).toBe(false);
  await expect(contractForm(page)).toBeVisible();

  // Der Link auf der Seite: Fokus auf der Frage, Tab bleibt darin, die Seite dahinter ist gesperrt.
  await basePrice(page).fill(TYPED);
  await toCustomer(page).click();
  await expect(question(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expect(question(page)).toHaveAccessibleDescription(
    'Was du hier eingetragen hast, geht verloren.',
  );
  await page.keyboard.press('Tab');
  await expect(keep(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(discard(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(keep(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(discard(page)).toBeFocused();
  await checkLooks(page, 'rueckfrage', question(page));
  await keep(page).click();
  await stillThere();
  await expect(toCustomer(page)).toBeFocused();

  // Menüpunkt und Escape; „Abmelden“ und ein Klick daneben; ein Doppelklick beantwortet die Frage nicht mit.
  await menuItem(page, 'Preisliste').click();
  await expect(question(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await stillThere();
  await expect(menuItem(page, 'Preisliste')).toBeFocused();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(question(page)).toHaveAccessibleDescription(/^Du bist noch angemeldet\./);
  await expect(discard(page)).toHaveText('Verwerfen und abmelden');
  await page.mouse.click(20, 400);
  await stillThere();
  await toCustomer(page).dblclick();
  await expect(question(page)).toBeVisible();
  await keep(page).click();
  await stillThere();

  // Zurück-Taste: Die Adresse bleibt beim Formular; ein zweites Zurück heißt „Weiter bearbeiten“.
  await page.goBack();
  await expect(question(page)).toBeVisible();
  expect(pathOf(page)).toBe(formPath);
  await page.goBack();
  await stillThere();

  // Neu laden: Der Browser fragt selbst; wer bleibt, behält alles.
  expect(await reloadAsks(page)).toBe(true);
  await stillThere();

  // Zurück und „Verwerfen“ führt zur Seite davor, und dort fragt nichts mehr.
  await page.goBack();
  await discard(page).click();
  await expect(contractBlock(page)).toBeVisible();
  expect(pathOf(page)).toBe(customer);
  expect(await reloadAsks(page)).toBe(false);

  // Ganz durch: ausfüllen und anlegen. Danach fragt nichts, und der Kunde zeigt die Fassung.
  await openForm('Vertrag anlegen');
  await basePrice(page).fill('11,11');
  await contractForm(page).getByLabel('Provision KI-Bestellungen, in Prozent').fill('1,23');
  await contractForm(page).getByLabel('Einrichtung einmalig, in Euro').fill('99,99');
  await createButton(page).click();
  await expect(history(page).getByRole('rowheader')).toHaveCount(1);
  expect(pathOf(page)).toBe(customer);

  // Weggegangen, während gespeichert wird: ohne Frage, und der Kunde zeigt den neuen Stand von selbst.
  await openForm('Neue Fassung');
  await basePrice(page).fill('22,22');
  const finishSave = await holdSave(page);
  await createButton(page).click();
  await toCustomer(page).click();
  await expect(history(page).getByRole('rowheader')).toHaveCount(1);
  await expect(question(page)).toHaveCount(0);
  await finishSave((route) => route.continue());
  await expect(history(page).getByRole('rowheader')).toHaveCount(2);
  await expect(contractBlock(page).getByRole('table', { name: /^Gebuchte Module/ })).toContainText(
    '22,22',
  );
  expect(pathOf(page)).toBe(customer);

  // Scheitert es, nachdem man weg ist, steht es auf jeder Seite, bis es jemand schließt.
  await openForm('Neue Fassung');
  await basePrice(page).fill('33,33');
  const breakSave = await holdSave(page);
  await createButton(page).click();
  await menuItem(page, 'Kunden').click();
  await expect(page.getByRole('table', { name: 'Alle Restaurants' })).toBeVisible();
  await breakSave((route) => route.abort());
  const late = main(page).getByText('Vertrag: Unklar, ob die Fassung angelegt wurde.');
  await expect(late).toBeVisible();
  await checkLooks(page, 'spaet', main(page).locator('.note__acts'));
  await main(page).getByRole('link', { name: 'Zum Kunden' }).click();
  await expect(history(page).getByRole('rowheader')).toHaveCount(2);
  await expect(late).toBeVisible();
  await main(page).getByRole('button', { name: 'Schließen' }).click();
  await expect(late).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Kunde', exact: true })).toBeFocused();

  // Bleibt der Server auch danach stumm, steht der alte Stand mit einem Hinweis da, bis er sich neu laden lässt.
  await openForm('Neue Fassung');
  await basePrice(page).fill('44,44');
  const loseServer = await holdSave(page);
  await createButton(page).click();
  await toCustomer(page).click();
  await expect(history(page).getByRole('rowheader')).toHaveCount(2);
  await page.route(CONTRACT_READ, (route) =>
    route.request().method() === 'GET' ? route.abort() : route.fallback(),
  );
  await loseServer((route) => route.abort());
  const stale = contractBlock(page).getByText('Der Stand hier ist vielleicht veraltet.');
  await expect(stale).toBeVisible();
  await expect(history(page).getByRole('rowheader')).toHaveCount(2);
  await checkLooks(page, 'veraltet', main(page).locator('.notes'));
  await page.unroute(CONTRACT_READ);
  await contractBlock(page).getByRole('button', { name: 'Erneut versuchen' }).click();
  await expect(stale).toHaveCount(0);
  await main(page).getByRole('button', { name: 'Schließen' }).click();

  // Die Sitzung läuft ab, während etwas eingetippt ist: Das steht da, und nach der Anmeldung ist das Formular frisch.
  await openForm('Neue Fassung');
  await basePrice(page).fill(TYPED);
  await page.context().clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(main(page).getByText(/Deine Eingabe wurde nicht gespeichert\.$/)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Betreiber-Bereich' })).toBeFocused();
  await checkLooks(page, 'abgelaufen', page.getByRole('form', { name: 'Anmelden' }));
  await signIn(page, account);
  await expect(basePrice(page)).toHaveValue('22,22');
  expect(pathOf(page)).toBe(formPath);

  // Nichts Getipptes in Speicher, Adresse, Verlauf oder Konsole.
  const left = await page.evaluate(async () => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    databases: (await window.indexedDB.databases()).length,
    state: window.history.state as unknown,
    cookie: document.cookie,
  }));
  expect(left).toEqual({ local: 0, session: 0, databases: 0, state: null, cookie: '' });
  expect(new URL(page.url()).search + new URL(page.url()).hash).toBe('');
  expect(consoleTexts.join('\n')).not.toMatch(/11,11|17,17|22,22|33,33|44,44|1717/);
});
