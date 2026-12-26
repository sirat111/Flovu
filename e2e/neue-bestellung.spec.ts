import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Ende-zu-Ende der Seite „Neue Bestellung“ im echten Browser gegen den echten Server mit Seed-Daten
// (ADR 0035/0037): Abholung über den Kopfknopf öffnen, Artikel 23 „Pizza Funghi (erfunden)“ in einer
// Größe auf den Zettel nehmen; die Summe erscheint erst mit der Vorschau des Servers und ist genau die
// Summe aus dessen Antwort. Artikel 24 „Pizza Tagesangebot (erfunden)“ ist „aus“: sichtbar, aber nicht
// wählbar. Geraete-Code und PIN kommen PROGRAMMATISCH aus der Seed-Ausgabe. Keine festen Wartezeiten —
// nur web-first-Assertions und das Warten auf die Antwort der Vorschau.
// Angelegt wird erst im Abschnitt „Anlegen“ unten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geraete-Code und eine Annahme-Person aus der Ausgabe.
function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());

  let person: SeedPerson | undefined;
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim());
    const displayName = match?.[1];
    const pin = match?.[2];
    if (displayName === undefined || pin === undefined) continue;
    person = { displayName, pin };
    break;
  }
  const codeLine = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (codeLine === undefined) throw new Error('Geraete-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');

  return { deviceCode: codeLine.trim(), person };
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Richtet das Geraet ein, meldet die Annahme-Person an und wartet auf die geladene Uebersicht.
async function signIn(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();

  await page
    .getByRole('button', {
      name: new RegExp(data.person.displayName.replace(/[()]/g, '\\$&'), 'i'),
    })
    .click();
  await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
  await enterPin(page, data.person.pin);

  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

// Oeffnet „Neue Bestellung“ ueber den Kopfknopf der Bestellart und wartet auf die geladene Karte.
async function openNewOrder(page: Page, typeLabel: 'Abholung' | 'Mitnehmen'): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: new RegExp(typeLabel) }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Neue Bestellung' })).toBeAttached();
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

const FUNGHI = 'Pizza Funghi (erfunden)';
const DAILY = 'Pizza Tagesangebot (erfunden)';

// Artikelnummern der Seed-Karte; der Knopfname beginnt mit ihr.
const NUMBER_OF: Readonly<Record<string, string>> = { [FUNGHI]: '23', [DAILY]: '24' };

function sizeButton(page: Page, item: string, size: string): Locator {
  const number = NUMBER_OF[item];
  const prefix = number === undefined ? '' : number + ' ';
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  const name = new RegExp(`^${prefix}${item.replace(/[()]/g, '\\$&')}, ${size} `);
  return page.getByRole('button', { name });
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

// Betrag wie auf dem Bildschirm, mit beliebigem Leerraum vor dem Euro-Zeichen.
function amountPattern(cents: number): RegExp {
  const text = EURO.format(cents / 100).replace(/\s/g, ' ');
  return new RegExp(text.replace(/[.]/g, '\\.').replace(' ', '\\s*'));
}

// Liest die Summe aus der Antwort der Vorschau, ohne ein eigenes Schema nachzubauen: nur der Pfad
// `quote.charge.computed_total_cents` wird gebraucht.
function totalCentsOf(body: unknown): number {
  if (typeof body !== 'object' || body === null || !('quote' in body)) {
    throw new Error('Vorschau-Antwort ohne quote');
  }
  const quote: unknown = body.quote;
  if (typeof quote !== 'object' || quote === null || !('charge' in quote)) {
    throw new Error('Vorschau-Antwort ohne charge');
  }
  const charge: unknown = quote.charge;
  if (typeof charge !== 'object' || charge === null || !('computed_total_cents' in charge)) {
    throw new Error('Vorschau-Antwort ohne Summe');
  }
  const total: unknown = charge.computed_total_cents;
  if (typeof total !== 'number') throw new Error('Summe ist keine Zahl');
  return total;
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

// --target-min und --target-compact aus tokens.css: Standardknopf und Knopf in einer Zeile.
const TARGET_MIN = 52;
const TARGET_COMPACT = 44;

// Jedes Tippziel eines Locators ist mindestens `min` Pixel hoch und breit.
async function expectTallEnough(locator: Locator, label: string, min: number): Promise<void> {
  const count = await locator.count();
  expect(count, `mindestens ein Tippziel „${label}“`).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const box = await locator.nth(index).boundingBox();
    expect(box?.height ?? 0, `Tippziel „${label}“ hoch >= ${min} px`).toBeGreaterThanOrEqual(min);
    expect(box?.width ?? 0, `Tippziel „${label}“ breit >= ${min} px`).toBeGreaterThanOrEqual(min);
  }
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Neue Bestellung', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Abholung: Artikel 23 auf den Zettel, die Summe kommt aus der Vorschau des Servers', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    // Vor dem ersten Artikel steht kein Betrag auf dem Zettel.
    await expect(ticket(page)).toContainText('Noch leer');
    await expect(ticket(page)).not.toContainText('€');

    const preview = page.waitForResponse(
      (res) => res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST',
    );
    await sizeButton(page, FUNGHI, 'groß').click();
    const response = await preview;
    expect(response.status()).toBe(200);
    const sentBody: unknown = response.request().postDataJSON();
    expect(sentBody).toMatchObject({ order_type: 'pickup' });

    await expect(ticket(page).getByRole('list', { name: 'Positionen' })).toContainText(
      `23 ${FUNGHI}, groß`,
    );
    const totalCents = totalCentsOf(await response.json());
    await expect(ticket(page)).toContainText('Summe');
    await expect(ticket(page)).toContainText(amountPattern(totalCents));

    // Weder Entwurf noch Artikel in der Adresse.
    await expect(page).toHaveURL(/\/neu$/);
  });

  test('Neuladen auf /neu zeigt wieder die Seite „Neue Bestellung“', async ({ page }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    await page.reload();

    await expect(page).toHaveURL(/\/neu$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Neue Bestellung' })).toBeAttached();
    await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
    await expect(ticket(page)).toBeVisible();
  });

  test('Artikel 24 ist „aus“: sichtbar mit Grund, aber nicht wählbar', async ({ page }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    const row = page.getByRole('listitem').filter({ hasText: DAILY });
    await expect(row).toBeVisible();
    await expect(row).toContainText('momentan aus');

    const large = sizeButton(page, DAILY, 'groß');
    // Nie stumm deaktiviert: als nicht wählbar markiert, aber kein `disabled` und per Tastatur erreichbar.
    // Playwright zählt `aria-disabled` als deaktiviert; daher kein `toBeEnabled()` und der Klick mit `force`.
    await expect(large).toHaveAttribute('aria-disabled', 'true');
    await expect(large).not.toHaveAttribute('disabled');
    await large.focus();
    await expect(large).toBeFocused();

    await large.click({ force: true });
    await expect(ticket(page)).toContainText('Noch leer');
    await expect(ticket(page).getByRole('list', { name: 'Positionen' })).toHaveCount(0);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse auf „Neue Bestellung“ mit Artikel und Summe (${colorScheme})`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await openNewOrder(page, 'Mitnehmen');

      await expectNoAxeViolations(page);

      await sizeButton(page, FUNGHI, 'klein').click();
      await expect(ticket(page)).toContainText('Summe');
      await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);

      await expectNoAxeViolations(page);
    });
  }
  test('gewählte Bestellart und Kategorie sind nicht nur über die Fläche erkennbar', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    const type = page.getByRole('group', { name: 'Bestellart' }).getByRole('button', {
      name: 'Abholung',
    });
    await expect(type).toHaveAttribute('aria-pressed', 'true');
    expect(
      await type.evaluate((el) => Number(getComputedStyle(el).fontWeight)),
    ).toBeGreaterThanOrEqual(700);
    expect(await type.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('inset');

    const category = page
      .getByRole('group', { name: 'Kategorie' })
      .locator('[aria-pressed="true"]');
    expect(
      await category.evaluate((el) => Number(getComputedStyle(el).fontWeight)),
    ).toBeGreaterThanOrEqual(700);
    expect(await category.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  });

  test('schmal (360 px): kein waagerechtes Scrollen, Tippziele groß genug', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await sizeButton(page, FUNGHI, 'groß').click();
    await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);

    await expect.poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen' }).toBe(true);
    await expectTallEnough(
      page.getByRole('group', { name: 'Bestellart' }).getByRole('button'),
      'Bestellart',
      TARGET_MIN,
    );
    await expectTallEnough(
      page.getByRole('group', { name: 'Kategorie' }).getByRole('button'),
      'Kategorie',
      TARGET_MIN,
    );
    await expectTallEnough(
      page.getByRole('list', { name: 'Pizza' }).getByRole('button'),
      'Größen-Knöpfe',
      TARGET_COMPACT,
    );
    await expectTallEnough(
      ticket(page)
        .getByRole('group', { name: /^Menge / })
        .getByRole('button'),
      'Mengenwahl',
      TARGET_COMPACT,
    );
  });

  test('sehr schmal (320 px): kein waagerechtes Scrollen, auch mit Position auf dem Zettel', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, seed);
    await openNewOrder(page, 'Mitnehmen');

    await expect.poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen' }).toBe(true);
    await sizeButton(page, FUNGHI, 'klein').click();
    await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit Position' })
      .toBe(true);
  });

  test('Kontrastdesign (forced-colors): Wahl der Bestellart erkennbar, Fokus darauf sichtbar', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    const type = page.getByRole('group', { name: 'Bestellart' }).locator('[aria-pressed="true"]');

    expect(await type.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');

    // Per Tastatur auf die gewählte Bestellart: dann trägt sie den Fokus-Ring (Abstand 3 px nach außen).
    // Startfokus liegt im Suchfeld, der Umschalter davor: rückwärts mit Shift+Tab.
    for (let step = 0; step < 10; step += 1) {
      if (await type.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Shift+Tab');
    }
    await expect(type).toBeFocused();
    expect(await type.evaluate((el) => getComputedStyle(el).outlineOffset)).toBe('3px');

    await expectNoAxeViolations(page);
  });
  test('sehr schmal (320 px): ein langer Größenname bricht um statt seitlich zu schieben', async ({
    page,
  }) => {
    // Ohne Änderung der Testdaten: die echte Karte vom Server, nur ein Größenname im Browser verlängert.
    await page.route('**/api/menu', async (route) => {
      const response = await route.fetch();
      const text = (await response.text()).replace(
        '"name":"groß"',
        '"name":"Familienblech extra groß zum Teilen (erfunden)"',
      );
      await route.fulfill({ response, body: text });
    });
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    await expect(
      page.getByRole('button', { name: /Familienblech extra groß/ }).first(),
    ).toBeVisible();
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit langem Größennamen' })
      .toBe(true);
  });
});

// --- Anlegen (Abholung und Mitnehmen) ----------------------------------------------------------------

// Anlegen gegen den echten Server: Body nach dem Schema der Route, Bestätigung mit Nummer und Summe aus
// `GET /api/orders/:id`, die Bestellung erscheint genau einmal in der Übersicht. Bei verlorener Antwort
// (der Server hat angelegt, der Browser sieht nur einen Abbruch) führt „Erneut versuchen“ mit demselben
// Body und Schlüssel zu genau einer Bestellung. Namen und Rufnummern erfunden, je Fall eindeutig.

// Der Satz zum Bon folgt dem Druckerzustand; die Testdaten melden keinen Drucker an.
const F4_TEXT = 'Kein Drucker eingerichtet — Bestellung steht in der Übersicht.';

function isCreateRequest(url: URL, method: string): boolean {
  return url.pathname === '/api/orders' && method === 'POST';
}

function lane(page: Page, title: string): Locator {
  return page.getByRole('region', { name: new RegExp(`^${title}\\b`) });
}

// Liest `total_cents` aus der Antwort von `GET /api/orders/:id`, ohne ein eigenes Schema nachzubauen.
function detailTotalOf(body: unknown): number {
  if (typeof body !== 'object' || body === null || !('total_cents' in body)) {
    throw new Error('Bestellung ohne Summe');
  }
  const total: unknown = body.total_cents;
  if (typeof total !== 'number') throw new Error('Summe ist keine Zahl');
  return total;
}

// Funghi groß auf den Zettel; wartet, bis die Vorschau des Servers die Summe zeigt.
async function addFunghiAndWaitForSum(page: Page): Promise<void> {
  await sizeButton(page, FUNGHI, 'groß').click();
  await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);
}

// Schritt „Kunde“ (Prototyp): „Weiter: Kunde“ im Zettel, falls er noch nicht offen ist.
async function toCustomerStep(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde$/ });
  // Taste statt Tipp: „Bestellung anlegen“ folgt sofort (Tipp-Schutz).
  if ((await next.count()) > 0) await next.press('Enter');
  await expect(page.getByRole('heading', { name: 'Kunde' })).toBeVisible();
}

// Rufnummer oben im Zettel, Name im Schritt „Kunde“.
async function fillCustomer(page: Page, name: string, phone: string): Promise<void> {
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(phone);
  await toCustomerStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill(name);
}

// „Bestellung anlegen“ steht erst im Schritt „Kunde“.
async function clickCreate(page: Page): Promise<void> {
  await toCustomerStep(page);
  await page.getByRole('button', { name: 'Bestellung anlegen' }).click();
}

function confirmationHeading(page: Page): Locator {
  return page.getByRole('heading', { name: /^Bestellung .+ angelegt$/ });
}

async function orderNumberOnConfirmation(page: Page): Promise<string> {
  const heading = confirmationHeading(page);
  await expect(heading).toBeVisible();
  const match = /^Bestellung (.+) angelegt$/.exec(((await heading.textContent()) ?? '').trim());
  if (match?.[1] === undefined) throw new Error('Bestellnummer nicht lesbar');
  return match[1];
}

async function toOverview(page: Page): Promise<void> {
  // Klingelt es, trägt auch der Hinweis der Hülle einen solchen Knopf.
  await page.getByRole('main').getByRole('button', { name: 'Zur Übersicht' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

test.describe('Annahme · Neue Bestellung anlegen', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Abholung mit Artikel 23 anlegen: Bestätigung mit Summe vom Server, genau einmal in der Übersicht', async ({
    page,
  }) => {
    const name = 'Abholprobe Eins (erfunden)';
    const phone = '+49 30 23125 701';
    const consoleTexts: string[] = [];
    page.on('console', (message) => consoleTexts.push(message.text()));

    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghiAndWaitForSum(page);
    await fillCustomer(page, name, phone);

    const created = page.waitForResponse((res) =>
      isCreateRequest(new URL(res.url()), res.request().method()),
    );
    const read = page.waitForResponse(
      (res) =>
        /\/api\/orders\/[0-9a-f-]{36}$/.test(new URL(res.url()).pathname) &&
        res.request().method() === 'GET',
    );
    await clickCreate(page);

    const createResponse = await created;
    expect(createResponse.status()).toBe(201);
    const sent: unknown = createResponse.request().postDataJSON();
    expect(sent).toMatchObject({ order_type: 'pickup', contact_name: name, contact_phone: phone });
    expect(sent).toHaveProperty('idempotency_key');
    expect(sent).not.toHaveProperty('channel');

    const detailResponse = await read;
    expect(detailResponse.status()).toBe(200);
    const total = detailTotalOf(await detailResponse.json());

    const orderNumber = await orderNumberOnConfirmation(page);
    await expect(confirmationHeading(page)).toBeFocused();
    const done = page.getByRole('region', { name: `Bestellung ${orderNumber} angelegt` });
    await expect(done).toContainText(amountPattern(total));
    await expect(done).toContainText(F4_TEXT);

    // Keine Personendaten in der Adresse.
    expect(page.url()).not.toContain('23125');
    expect(page.url()).not.toContain('erfunden');

    await toOverview(page);
    await expect(
      lane(page, 'Abholung und Mitnehmen').getByRole('listitem').filter({ hasText: name }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: `Bestellung ${orderNumber} öffnen` }),
    ).toHaveCount(1);

    expect(consoleTexts.filter((text) => text.includes('23125') || text.includes(name))).toEqual(
      [],
    );
  });

  test('ohne Name: das Blatt nennt den fehlenden Namen, „Trotzdem anlegen“ legt an', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghiAndWaitForSum(page);

    await clickCreate(page);
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('list')).toContainText('Name');
    await expect(sheet.getByRole('heading')).toBeFocused();

    const created = page.waitForResponse((res) =>
      isCreateRequest(new URL(res.url()), res.request().method()),
    );
    await sheet.getByRole('button', { name: /Trotzdem anlegen/ }).click();
    expect((await created).status()).toBe(201);

    const orderNumber = await orderNumberOnConfirmation(page);
    await toOverview(page);
    await expect(
      page.getByRole('button', { name: `Bestellung ${orderNumber} öffnen` }),
    ).toHaveCount(1);
  });

  test('Netzabbruch nach dem Absenden: „Erneut versuchen“ ergibt genau eine Bestellung', async ({
    page,
  }) => {
    const name = 'Netzabbruch Probe (erfunden)';
    const sentBodies: string[] = [];
    let dropped = false;
    // Die erste Anlage erreicht den Server und wird dort verarbeitet; ihre Antwort geht verloren.
    await page.route(
      (url) => url.pathname === '/api/orders',
      async (route) => {
        const request = route.request();
        if (request.method() !== 'POST') {
          await route.continue();
          return;
        }
        sentBodies.push(request.postData() ?? '');
        if (dropped) {
          await route.continue();
          return;
        }
        dropped = true;
        const response = await route.fetch();
        expect(response.status()).toBe(201);
        await route.abort('failed');
      },
    );

    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghiAndWaitForSum(page);
    await fillCustomer(page, name, '+49 30 23125 702');
    await clickCreate(page);

    const retry = page.getByRole('button', { name: 'Erneut versuchen' });
    await expect(retry).toBeVisible();
    await expect(page.getByRole('textbox', { name: /^Name/ })).not.toBeEditable();
    // Der Abbruch löst eine Prüfung der Verbindung aus; erst danach ist „Erneut versuchen“ frei.
    await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
    await retry.click();

    const orderNumber = await orderNumberOnConfirmation(page);
    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[1]).toBe(sentBodies[0]);

    await toOverview(page);
    await expect(
      lane(page, 'Abholung und Mitnehmen').getByRole('listitem').filter({ hasText: name }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: `Bestellung ${orderNumber} öffnen` }),
    ).toHaveCount(1);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse auf dem Blatt „Trotzdem anlegen“ und der Bestätigung (${colorScheme})`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await openNewOrder(page, 'Abholung');
      await addFunghiAndWaitForSum(page);

      await clickCreate(page);
      const sheet = page.getByRole('dialog');
      await expect(sheet).toBeVisible();
      await expectNoAxeViolations(page);

      await sheet.getByRole('button', { name: /Trotzdem anlegen/ }).click();
      const orderNumber = await orderNumberOnConfirmation(page);
      await expect(
        page.getByRole('region', { name: `Bestellung ${orderNumber} angelegt` }),
      ).toContainText(/\d+,\d{2}\s*€/);
      await expectNoAxeViolations(page);
    });
  }
});

// --- Anlegen: Breiten, Kontrastdesign, Zustände ---------------------------------------------------------

// Die nächste Anlage erreicht den Server, ihre Antwort geht verloren: der Entwurf ist danach gesperrt.
async function dropNextCreateResponse(page: Page): Promise<void> {
  let dropped = false;
  await page.route(
    (url) => url.pathname === '/api/orders',
    async (route) => {
      if (route.request().method() !== 'POST' || dropped) {
        await route.continue();
        return;
      }
      dropped = true;
      await route.fetch();
      await route.abort('failed');
    },
  );
}

// Die vier Zustände des Anlegens nacheinander: Kundenfelder, Blatt, Hinweis bei unklarem Ausgang,
// Bestätigung. `check` läuft in jedem.
async function walkCreateStates(
  page: Page,
  check: (state: string) => Promise<void>,
): Promise<void> {
  await openNewOrder(page, 'Abholung');
  await addFunghiAndWaitForSum(page);
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 703');
  await check('Kundenfelder');

  await clickCreate(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  await check('Blatt');

  await dropNextCreateResponse(page);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Trotzdem anlegen/ })
    .click();
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
  // Der Abbruch löst eine Prüfung der Verbindung aus; erst danach ist „Erneut versuchen“ frei.
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await check('unklarer Ausgang');

  // Taste statt Tipp: Bei 360 px steht der Knopf in WebKit fast da, wo eben „Trotzdem anlegen“ stand; ein zweiter Tipp
  // binnen 400 ms zählt dort nicht (Tipp-Schutz), und so schnell ist nur die Maschine. `trial` prüft ohne Tipp, dass
  // nichts über dem Knopf liegt.
  const retry = page.getByRole('button', { name: 'Erneut versuchen' });
  await retry.click({ trial: true });
  await retry.press('Enter');
  await expect(confirmationHeading(page)).toBeVisible();
  await check('Bestätigung');
}

test.describe('Annahme · Neue Bestellung anlegen · Darstellung', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const width of [360, 320] as const) {
    test(`${width} px: kein waagerechtes Scrollen bei Kundenfeldern, Blatt, unklarem Ausgang und Bestätigung`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      await signIn(page, seed);
      await walkCreateStates(page, async (state) => {
        await expect
          .poll(() => noHScroll(page), { message: `kein waagerechtes Scrollen (${state})` })
          .toBe(true);
      });
    });
  }

  test('Kontrastdesign (forced-colors): axe ohne Verstöße in allen Zuständen des Anlegens', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await walkCreateStates(page, async () => {
      await expectNoAxeViolations(page);
    });
  });

  test('nur lesbare Kundenfelder sind sichtbar gekennzeichnet (gestrichelter Rand), auch im Kontrastdesign', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghiAndWaitForSum(page);
    await toCustomerStep(page);
    const name = page.getByRole('textbox', { name: /^Name/ });
    expect(await name.evaluate((el) => getComputedStyle(el).borderTopStyle)).not.toBe('dashed');

    await fillCustomer(page, 'Gestrichelt Probe (erfunden)', '+49 30 23125 704');
    await dropNextCreateResponse(page);
    await clickCreate(page);
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();

    expect(await name.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('dashed');
    await page.emulateMedia({ forcedColors: 'active' });
    expect(await name.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('dashed');
  });

  test('die Hinweis-Region zum Anlegen steht leer im Baum, nicht versteckt', async ({ page }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghiAndWaitForSum(page);

    const region = ticket(page).getByRole('alert');
    await expect(region).toHaveCount(1);
    expect(await region.evaluate((el) => getComputedStyle(el).display)).not.toBe('none');
  });

  test('Kontrastdesign: ein nicht verfügbarer Anlegen-Knopf erscheint in der Systemfarbe für Gesperrtes', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    // Ohne Position ist „Bestellung anlegen“ (im Schritt „Kunde“) nicht verfügbar.
    await toCustomerStep(page);
    const button = page.getByRole('button', { name: 'Bestellung anlegen' });
    await expect(button).toHaveAttribute('aria-disabled', 'true');

    const [color, grayText] = await button.evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.color = 'GrayText';
      document.body.append(probe);
      const gray = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).color, gray];
    });
    expect(color).toBe(grayText);
  });
});

test.describe('Annahme · Neue Bestellung anlegen · Hinweis im Zettel', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const width of [1280, 800] as const) {
    test(`${width} px: der Hinweis bei unklarem Ausgang bricht im Zettel um, Knöpfe in voller Breite, nichts läuft über`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await addFunghiAndWaitForSum(page);
      await fillCustomer(page, `Umbruch ${width} (erfunden)`, '+49 30 23125 705');
      await dropNextCreateResponse(page);
      await clickCreate(page);
      await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();

      const note = ticket(page).getByRole('alert').locator('.note');
      const fits = await note.evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(fits, 'Hinweis ohne Überlauf').toBe(true);
      const noteBox = await note.boundingBox();
      for (const name of ['Erneut versuchen', 'Übersicht öffnen', 'Eingabe verwerfen']) {
        const box = await ticket(page).getByRole('button', { name }).boundingBox();
        expect(box, name).not.toBeNull();
        if (box === null || noteBox === null) continue;
        // Volle Breite des Hinweises (abzüglich Innenabstand), nie über seinen Rand hinaus.
        expect(box.x + box.width, `${name} im Hinweis`).toBeLessThanOrEqual(
          noteBox.x + noteBox.width + 0.5,
        );
        expect(box.width, `${name} in voller Breite`).toBeGreaterThan(noteBox.width * 0.7);
      }
      await expect
        .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen' })
        .toBe(true);
    });
  }
});

test.describe('Annahme · Neue Bestellung anlegen · Ränder im Kontrastdesign', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Knöpfe und Hinweise haben im Kontrastdesign einen sichtbaren Rand', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghiAndWaitForSum(page);
    await fillCustomer(page, 'Rand Probe (erfunden)', '+49 30 23125 706');
    await dropNextCreateResponse(page);
    await clickCreate(page);
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();

    const note = ticket(page).getByRole('alert').locator('.note');
    const button = page.getByRole('button', { name: 'Übersicht öffnen' });
    for (const [label, locator] of [
      ['Hinweis', note],
      ['Knopf', button],
    ] as const) {
      const border = await locator.evaluate((el) => {
        const style = getComputedStyle(el);
        return { width: style.borderTopWidth, style: style.borderTopStyle };
      });
      expect(border.style, `${label}: Randart`).toBe('solid');
      expect(border.width, `${label}: Randbreite`).not.toBe('0px');
    }
  });
});

test.describe('Annahme · Neue Bestellung · Schritte und Rufnummer', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Kontrastdesign: der gewählte Schritt-Reiter hat einen Umriss wie die gewählte Bestellart', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    const tab = page.getByRole('tablist', { name: 'Schritte' }).locator('[aria-selected="true"]');
    await page.getByRole('heading', { level: 1, name: 'Neue Bestellung' }).focus();
    expect(await tab.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  });

  test('bis 760 px steht die Rufnummer über der Karte, nicht im Zettel', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    const phone = page.getByRole('textbox', { name: /^Rufnummer/ });
    await expect(phone).toHaveCount(1);
    await expect(ticket(page).getByRole('textbox', { name: /^Rufnummer/ })).toHaveCount(0);
    const phoneBox = await phone.boundingBox();
    const mapBox = await page.getByRole('group', { name: 'Kategorie' }).boundingBox();
    expect(phoneBox).not.toBeNull();
    expect(mapBox).not.toBeNull();
    if (phoneBox !== null && mapBox !== null) expect(phoneBox.y).toBeLessThan(mapBox.y);
  });
});
