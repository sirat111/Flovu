import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Response } from '@playwright/test';

// Ende-zu-Ende „Adresse merken?“ und gemerkter Kunde (ADR 0066, FA-05 T1–T3) im echten Browser gegen den echten
// Server mit Seed-Daten. Eine Lieferung mit „Ja, merken“ anlegen; bei der nächsten Lieferung dieselbe Rufnummer in
// anderer Schreibweise tippen: unter der Rufnummer steht der gemerkte Kunde, ein Tipp übernimmt Name und Adresse,
// wählt die Zone und setzt „merken“ auf Ja; anlegen geht ohne Rückfrage. Mit „Nein“ schlägt die nächste Bestellung
// zur selben Nummer nichts vor. Bleibt die Frage offen, nennt das Blatt sie, „Trotzdem anlegen“ schickt `not_asked`.
// Die Rufnummer steht nur im Body, nie in einer Adresse, und nichts davon im Browser-Speicher. Dazu axe mit offenem
// Vorschlag. Gerätecode und PIN kommen aus der Seed-Ausgabe. Keine festen Wartezeiten. Namen, Rufnummern und
// Adressen erfunden.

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
  // Mitten in einem Farbübergang mäße axe eine Mischfarbe; erst die laufenden Übergänge abwarten.
  await page.evaluate(async () => {
    const transitions = document.getAnimations().filter((item) => item instanceof CSSTransition);
    await Promise.allSettled(transitions.map((item) => item.finished));
  });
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

// Oeffnet „Neue Bestellung“ als Lieferung ueber den Kopfknopf und wartet auf die geladene Karte.
async function openDelivery(page: Page): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Lieferung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
  const pressed = page.getByRole('group', { name: 'Bestellart' }).getByRole('button', {
    name: 'Lieferung',
  });
  await expect(pressed).toHaveAttribute('aria-pressed', 'true');
}

const FUNGHI = 'Pizza Funghi (erfunden)';
const ALTDORF = 'Altdorf (erfunden)';
// Der Eintrag der Zonenauswahl: Name, PLZ dahinter (ADR 0053).
const ALTDORF_OPTION = `${ALTDORF} · 99911`;
const STREET = 'Linienweg (erfunden)';
const HOUSE = '7a';
const FLOOR = '2. OG (erfunden)';

const SUGGESTION_LABEL = 'Gemerkter Kunde';
const INCOMPLETE_HINT = 'Ist die Rufnummer vollständig, erscheint ein gemerkter Kunde.';
const NOT_ASKED_TEXT = 'Nicht gefragt: wird nicht gemerkt.';
const TAKEN_OVER_HINT = 'Gemerkter Kunde übernommen.';

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

// Nur in der Karte: nach dem Aufnehmen steht die Pizza auch im Zettel.
function funghiLarge(page: Page): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  return page.getByRole('region', { name: 'Karte' }).getByRole('button', {
    name: new RegExp(`^23 ${FUNGHI.replace(/[()]/g, '\\$&')}, groß `),
  });
}

// Die Rufnummer ist ein Textfeld und wird mit einem Vorschlag zur Combobox: über die Beschriftung finden.
function phoneField(page: Page): Locator {
  return page.getByLabel(/^Rufnummer/);
}

function placeField(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Zone' });
}

function streetBox(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Straße', exact: true });
}

function nameField(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Name/ });
}

function houseField(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Hausnummer/ });
}

function floorField(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Stockwerk/ });
}

function rememberGroup(page: Page): Locator {
  return page.getByRole('group', { name: 'Adresse merken?' });
}

function suggestionList(page: Page): Locator {
  return page.getByRole('listbox', { name: SUGGESTION_LABEL });
}

function createButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Bestellung anlegen' });
}

function isPreview(res: Response): boolean {
  return res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST';
}

function isPreviewWithPlace(res: Response): boolean {
  return isPreview(res) && (res.request().postData() ?? '').includes('"delivery_address"');
}

function isCustomerSearch(res: Response): boolean {
  return (
    new URL(res.url()).pathname === '/api/customers/search' && res.request().method() === 'POST'
  );
}

function isCreate(res: Response): boolean {
  return new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST';
}

// Schritt „Kunde und Adresse“ über „Weiter“ im Zettel, falls er noch nicht offen ist.
async function toAddressStep(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde und Adresse$/ });
  if ((await next.count()) > 0) await next.click();
  await expect(placeField(page)).toBeVisible();
}

// Neue Lieferung mit zweimal Funghi groß (über dem Mindestwert von Altdorf), im Schritt „Kunde und Adresse“.
async function deliveryWithTwoFunghi(page: Page): Promise<void> {
  await openDelivery(page);
  await funghiLarge(page).click();
  const second = page.waitForResponse(isPreview);
  await funghiLarge(page).click();
  await second;
  await toAddressStep(page);
}

// Tippt die Rufnummer und wartet die Antwort der Kundensuche ab.
async function typePhone(page: Page, phone: string): Promise<Response> {
  const search = page.waitForResponse(isCustomerSearch);
  await phoneField(page).fill(phone);
  return search;
}

// Name, Adresse und Zone von Hand; wartet die Vorschau mit Zone ab.
async function fillByHand(page: Page, name: string): Promise<void> {
  await nameField(page).fill(name);
  await streetBox(page).fill(STREET);
  await houseField(page).fill(HOUSE);
  await floorField(page).fill(FLOOR);
  const preview = page.waitForResponse(isPreviewWithPlace);
  await placeField(page).selectOption({ label: ALTDORF_OPTION });
  expect((await preview).status()).toBe(200);
}

// Legt an und gibt den gesendeten Body zurück; wartet auf die Bestätigung.
async function createAndRead(page: Page, click: () => Promise<void>): Promise<unknown> {
  const created = page.waitForResponse(isCreate);
  await click();
  const response = await created;
  expect(response.status()).toBe(201);
  await expect(page.getByRole('heading', { name: /^Bestellung .+ angelegt$/ })).toBeVisible();
  const body: unknown = response.request().postDataJSON();
  return body;
}

async function toOverview(page: Page): Promise<void> {
  // Klingelt es, trägt auch der Hinweis der Hülle einen solchen Knopf.
  await page.getByRole('main').getByRole('button', { name: 'Zur Übersicht' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

// Kein Wert der Kundin in Adresse, Verlauf oder Browser-Speicher.
async function expectNothingStored(page: Page, values: readonly string[]): Promise<void> {
  const stored = await page.evaluate(() => {
    const local = Object.keys(localStorage).map((key) => `${key}=${localStorage.getItem(key)}`);
    const session = Object.keys(sessionStorage).map(
      (key) => `${key}=${sessionStorage.getItem(key)}`,
    );
    return [
      window.location.href,
      JSON.stringify(window.history.state ?? null),
      ...local,
      ...session,
    ].join('\n');
  });
  for (const value of values) expect(stored).not.toContain(value);
}

// Scrollt das Dokument selbst (die ganze Seite)?
function pageScrolls(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement;
    return doc.scrollHeight > doc.clientHeight + 1;
  });
}

// Ganz im Bild: nicht oben abgeschnitten und über der Leiste „Ansichten“.
async function expectInView(page: Page, locator: Locator, label: string): Promise<void> {
  const box = await locator.boundingBox();
  const nav = await page.getByRole('navigation', { name: 'Ansichten' }).boundingBox();
  if (box === null || nav === null) throw new Error(`„${label}“ oder die Leiste hat keine Fläche`);
  expect(box.y, `„${label}“ oben nicht abgeschnitten`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `„${label}“ über der Leiste`).toBeLessThanOrEqual(nav.y + 1);
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Adresse merken und gemerkten Kunden übernehmen', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('mit „Ja, merken“ angelegt: die nächste Lieferung schlägt den Kunden zur Nummer in anderer Schreibweise vor, die Übernahme füllt alles', async ({
    page,
  }) => {
    const name = 'Merkprobe Ja (erfunden)';
    const searchUrls: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/')) searchUrls.push(request.url());
    });

    await signIn(page, seed);
    await deliveryWithTwoFunghi(page);
    const first = await typePhone(page, '+49 30 23125 881');
    expect(await first.json()).toEqual({ customer: null });
    await expect(page.getByText(INCOMPLETE_HINT)).toBeVisible();
    await fillByHand(page, name);

    await rememberGroup(page).getByRole('button', { name: 'Ja, merken' }).click();
    await expect(rememberGroup(page).getByRole('button', { name: 'Ja, merken' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const sentYes = await createAndRead(page, () => createButton(page).click());
    expect(sentYes).toMatchObject({ order_type: 'delivery', remember_customer: 'yes' });

    // Nächste Lieferung, dieselbe Nummer in Inlandsform.
    await toOverview(page);
    await deliveryWithTwoFunghi(page);
    const search = await typePhone(page, '030 23125-881');
    expect(search.request().postDataJSON()).toEqual({ phone: '030 23125-881' });
    expect(search.status()).toBe(200);

    const list = suggestionList(page);
    await expect(list).toBeVisible();
    await expect(list.getByRole('option')).toHaveCount(1);
    await expect(list.getByRole('option')).toContainText(name);
    await expect(list.getByRole('option')).toContainText(`${STREET} ${HOUSE}`);
    await expect(list.getByRole('option')).toContainText(ALTDORF);
    await expect(phoneField(page)).toHaveAttribute('aria-expanded', 'true');
    await expectNoAxeViolations(page);

    const preview = page.waitForResponse(isPreviewWithPlace);
    await list.getByRole('option').click();
    expect((await preview).status()).toBe(200);

    await expect(suggestionList(page)).toHaveCount(0);
    await expect(phoneField(page)).toHaveValue('030 23125-881');
    await expect(nameField(page)).toHaveValue(name);
    await expect(streetBox(page)).toHaveValue(STREET);
    await expect(houseField(page)).toHaveValue(HOUSE);
    await expect(floorField(page)).toHaveValue(FLOOR);
    await expect(placeField(page).locator('option:checked')).toHaveText(ALTDORF_OPTION);
    await expect(rememberGroup(page).getByRole('button', { name: 'Ja, merken' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(ticket(page).getByText(TAKEN_OVER_HINT, { exact: true })).toBeVisible();
    await expect(ticket(page)).toContainText(/Summe\s*\d+,\d{2}\s*€/);

    const sentTakenOver = await createAndRead(page, () => createButton(page).click());
    expect(sentTakenOver).toMatchObject({
      order_type: 'delivery',
      contact_name: name,
      contact_phone: '030 23125-881',
      remember_customer: 'yes',
      delivery_address: {
        street: STREET,
        house_number: HOUSE,
        postal_code: '99911',
        city_district: ALTDORF,
        floor: FLOOR,
      },
    });

    // Die Rufnummer steht nur im Body: keine Adresse einer Anfrage, kein Speicher trägt sie.
    for (const url of searchUrls) {
      expect(url).not.toContain('23125');
      expect(url).not.toContain('Merkprobe');
    }
    await expectNothingStored(page, ['23125', 'Merkprobe', 'Linienweg']);
  });

  for (const { width, height } of [
    { width: 1138, height: 712 },
    { width: 1280, height: 700 },
  ] as const) {
    test(`${width} × ${height} unter dem Mindestwert mit übernommenem Kunden: der Satz unter der Rufnummer kostet kein Scrollen der Seite, „Bestellung anlegen“ und „Eingabe verwerfen“ im Bild`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await signIn(page, seed);
      await openDelivery(page);
      await funghiLarge(page).click();
      await toAddressStep(page);
      await typePhone(page, '030 23125-881');
      const option = suggestionList(page).getByRole('option');
      await expect(option).toHaveCount(1);
      const preview = page.waitForResponse(isPreviewWithPlace);
      await option.click();
      expect((await preview).status()).toBe(200);
      const takenOver = ticket(page).getByText(TAKEN_OVER_HINT, { exact: true });
      await expect(takenOver).toBeVisible();
      await expect(ticket(page).locator('.warn-note')).toContainText(
        /Unter dem Mindestbestellwert/,
      );

      // Ohne fokussiertes Feld: die Rufnummer hatte zuletzt den Fokus.
      const heading = page.getByRole('heading', { level: 1, name: 'Neue Bestellung' });
      await heading.focus();
      await expect(heading).toBeFocused();

      expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
      await expectInView(page, takenOver, 'Satz unter der Rufnummer');
      await expectInView(page, createButton(page), 'Bestellung anlegen');
      await expectInView(
        page,
        ticket(page).getByRole('button', { name: 'Eingabe verwerfen' }),
        'Eingabe verwerfen',
      );
    });
  }

  test('mit „Nein“ angelegt: zur selben Nummer schlägt die nächste Lieferung nichts vor', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryWithTwoFunghi(page);
    await typePhone(page, '+49 30 23125 882');
    await fillByHand(page, 'Merkprobe Nein (erfunden)');

    await rememberGroup(page).getByRole('button', { name: 'Nein' }).click();
    const sentNo = await createAndRead(page, () => createButton(page).click());
    expect(sentNo).toMatchObject({ order_type: 'delivery', remember_customer: 'no' });

    await toOverview(page);
    await deliveryWithTwoFunghi(page);
    const search = await typePhone(page, '+49 30 23125 882');
    expect(await search.json()).toEqual({ customer: null });
    await expect(page.getByText(INCOMPLETE_HINT)).toBeVisible();
    await expect(suggestionList(page)).toHaveCount(0);
  });

  test('ohne Antwort nennt das Blatt die offene Frage; „Trotzdem anlegen“ schickt not_asked und merkt nichts', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryWithTwoFunghi(page);
    await typePhone(page, '+49 30 23125 883');
    await fillByHand(page, 'Merkprobe offen (erfunden)');

    await createButton(page).click();
    const sheet = page.getByRole('dialog', { name: 'Nicht alles ausgefüllt' });
    await expect(sheet.getByRole('list')).toHaveText(NOT_ASKED_TEXT);

    const sent = await createAndRead(page, () =>
      sheet.getByRole('button', { name: 'Trotzdem anlegen' }).click(),
    );
    expect(sent).toMatchObject({ order_type: 'delivery', remember_customer: 'not_asked' });

    await toOverview(page);
    await deliveryWithTwoFunghi(page);
    const search = await typePhone(page, '+49 30 23125 883');
    expect(await search.json()).toEqual({ customer: null });
    await expect(suggestionList(page)).toHaveCount(0);
  });

  test('bei Abholung steht „Adresse merken?“ nicht da', async ({ page }) => {
    await signIn(page, seed);
    await openDelivery(page);
    await page
      .getByRole('group', { name: 'Bestellart' })
      .getByRole('button', { name: 'Abholung' })
      .click();
    await funghiLarge(page).click();
    await page.getByRole('button', { name: /^Weiter/ }).click();

    await expect(nameField(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Adresse merken?' })).toHaveCount(0);
  });
});
