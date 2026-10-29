import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Response } from '@playwright/test';

// Ende-zu-Ende einer Lieferung von Hand im echten Browser gegen den echten Server mit Seed-Daten:
// Lieferung über den Kopfknopf öffnen, Artikel 23 „Pizza Funghi (erfunden)“ groß auf den Zettel.
// Ohne Ort steht keine Summe da und keine Vorschau geht hinaus. Im Schritt „Kunde und Adresse“ den
// Ort „Altdorf (erfunden)“ (Zone Nord, mit Ortsteil) wählen: der Warenwert liegt unter dem
// Mindestwert, der Fehlbetrag des Servers steht da, eine Summe nicht; Anlegen geht nur als Ausnahme
// nach Rückfrage im Blatt. Über „Artikel ergänzen“ ein zweites Mal Artikel 23 — jetzt über dem
// Mindestwert, die Summe ist genau die der Vorschau. Anlegen: der Body trägt PLZ und Ortsteil des
// Ortes, die Bestätigung die Summe aus `GET /api/orders/:id`, die Bestellung steht genau einmal unter
// „Lieferungen“. Unter dem Mindestwert „Trotzdem anlegen“ ergibt genau eine Bestellung ohne Vermerk
// (FA-05 Ausnahme 4b). Bei verlorener Antwort führt „Erneut versuchen“ zu genau einer Bestellung. Dazu
// axe hell/dunkel im Schritt „Kunde und Adresse“ und mit offenem Blatt. Geraete-Code und PIN kommen
// aus der Seed-Ausgabe. Keine festen Wartezeiten. Namen, Rufnummern und Adressen erfunden.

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

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

const FUNGHI = 'Pizza Funghi (erfunden)';
const MINIMUM_SHEET_TITLE = 'Unter dem Mindestbestellwert — trotzdem anlegen?';
const BOTH_SHEET_TITLE = 'Unter dem Mindestbestellwert, nicht alles ausgefüllt — trotzdem anlegen?';
const ALTDORF = 'Altdorf (erfunden)';

// Nur in der Karte (Kategorien oder Treffer): nach dem Aufnehmen steht die Pizza auch im Zettel.
function funghiLarge(page: Page): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  return page.getByRole('region', { name: 'Karte' }).getByRole('button', {
    name: new RegExp(`^23 ${FUNGHI.replace(/[()]/g, '\\$&')}, groß `),
  });
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function euroPattern(cents: number): string {
  return EURO.format(cents / 100)
    .replace(/\s/g, ' ')
    .replace(/[.]/g, '\\.')
    .replace(' ', '\\s*');
}

// Betrag wie auf dem Bildschirm, mit beliebigem Leerraum vor dem Euro-Zeichen.
function amountPattern(cents: number): RegExp {
  return new RegExp(euroPattern(cents));
}

// Eine Summe mit Betrag im Zettel, gleich welcher.
const ANY_TOTAL = /Summe\s*\d+,\d{2}\s*€/;

// Liest einen Wert an einem Pfad der JSON-Antwort, ohne ein eigenes Schema nachzubauen.
function valueAt(body: unknown, path: readonly string[]): unknown {
  let current: unknown = body;
  for (const key of path) {
    if (typeof current !== 'object' || current === null || !(key in current)) {
      throw new Error(`Antwort ohne ${path.join('.')}`);
    }
    const next: unknown = Reflect.get(current, key);
    current = next;
  }
  return current;
}

function numberAt(body: unknown, path: readonly string[]): number {
  const value = valueAt(body, path);
  if (typeof value !== 'number') throw new Error(`${path.join('.')} ist keine Zahl`);
  return value;
}

function stringAt(body: unknown, path: readonly string[]): string {
  const value = valueAt(body, path);
  if (typeof value !== 'string') throw new Error(`${path.join('.')} ist kein Text`);
  return value;
}

function isPreview(res: Response): boolean {
  return res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST';
}

function isCreateRequest(url: URL, method: string): boolean {
  return url.pathname === '/api/orders' && method === 'POST';
}

function placeField(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Ort' });
}

// Schritt „Kunde und Adresse“ über „Weiter“ im Zettel, falls er noch nicht offen ist.
async function toAddressStep(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde und Adresse$/ });
  if ((await next.count()) > 0) await next.click();
  await expect(placeField(page)).toBeVisible();
}

async function fillAddressAndContact(
  page: Page,
  contact: { readonly name: string; readonly phone: string },
): Promise<void> {
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(contact.phone);
  await toAddressStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill(contact.name);
  await page.getByLabel(/^Straße/).fill('Linienweg (erfunden)');
  await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
}

function createButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Bestellung anlegen' });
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
  await page.getByRole('button', { name: 'Zur Übersicht' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

function deliveryLane(page: Page): Locator {
  return page.getByRole('region', { name: /^Lieferungen\b/ });
}

// Lieferung mit Funghi groß, Adresse und Kontakt, Ort Altdorf gewählt; gibt die Antwort der
// Vorschau.
async function deliveryAtAltdorf(
  page: Page,
  contact: { readonly name: string; readonly phone: string },
): Promise<Response> {
  await openDelivery(page);
  await funghiLarge(page).click();
  await fillAddressAndContact(page, contact);
  const preview = page.waitForResponse(isPreview);
  await placeField(page).selectOption({ label: ALTDORF });
  return preview;
}

// Über „Artikel ergänzen“ ein zweites Funghi groß; gibt die Antwort der neuen Vorschau.
async function topUpWithFunghi(page: Page): Promise<Response> {
  await page.getByRole('button', { name: 'Artikel ergänzen' }).click();
  const preview = page.waitForResponse(isPreview);
  await funghiLarge(page).click();
  return preview;
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Lieferung von Hand', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('ohne Ort keine Summe und keine Vorschau; mit Ort unter dem Mindestwert der Fehlbetrag des Servers; darüber anlegen, genau einmal unter „Lieferungen“', async ({
    page,
  }) => {
    const name = 'Lieferprobe Eins (erfunden)';
    const phone = '+49 30 23125 801';
    const previews: unknown[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/api/orders/preview')) previews.push(request.postDataJSON());
    });

    await signIn(page, seed);
    await openDelivery(page);
    await funghiLarge(page).click();

    // Ohne Ort: keine Summe, keine Vorschau.
    await expect(ticket(page).getByRole('list', { name: 'Positionen' })).toContainText(
      `23 ${FUNGHI}, groß`,
    );
    await expect(ticket(page)).toContainText('Summe nach Ortswahl');
    await expect(ticket(page)).not.toContainText('€');

    await fillAddressAndContact(page, { name, phone });
    await expect(ticket(page)).not.toContainText('€');
    expect(previews).toEqual([]);

    // Ort mit Ortsteil: Vorschau für PLZ und Ortsteil, unter dem Mindestwert.
    const below = page.waitForResponse(isPreview);
    await placeField(page).selectOption({ label: ALTDORF });
    const belowResponse = await below;
    expect(belowResponse.status()).toBe(200);
    expect(belowResponse.request().postDataJSON()).toMatchObject({
      order_type: 'delivery',
      delivery_address: { postal_code: '99911', city_district: ALTDORF },
    });
    expect(JSON.stringify(belowResponse.request().postDataJSON())).not.toContain('Linienweg');
    const belowBody: unknown = await belowResponse.json();
    expect(stringAt(belowBody, ['verdict', 'error'])).toBe('below_minimum_order');
    const shortfall = numberAt(belowBody, ['quote', 'charge', 'minimum_order_shortfall_cents']);
    const minimum = numberAt(belowBody, ['quote', 'delivery', 'terms', 'min_order_cents']);
    const zoneName = stringAt(belowBody, ['quote', 'delivery', 'terms', 'zone_name']);
    expect(shortfall).toBeGreaterThan(0);

    await expect(page.getByRole('tabpanel')).toContainText(zoneName);
    await expect(page.getByRole('tabpanel')).toContainText(
      new RegExp(
        `noch ${euroPattern(shortfall)} bis zum Mindestbestellwert ${euroPattern(minimum)}`,
      ),
    );
    await expect(ticket(page)).not.toContainText(ANY_TOTAL);
    // Nicht gesperrt: Anlegen nur als Ausnahme, mit dem Mindestwert des Servers als Hinweis.
    await expect(createButton(page)).not.toHaveAttribute('aria-disabled');
    await expect(createButton(page)).not.toHaveAttribute('disabled');
    await expect(ticket(page)).toContainText(
      new RegExp(
        `Unter dem Mindestbestellwert von ${euroPattern(minimum)} — Anlegen nur als Ausnahme\\.`,
      ),
    );

    // Über den Mindestwert: die Summe ist genau die der Vorschau.
    const aboveResponse = await topUpWithFunghi(page);
    expect(aboveResponse.status()).toBe(200);
    const aboveBody: unknown = await aboveResponse.json();
    expect(valueAt(aboveBody, ['verdict', 'ok'])).toBe(true);
    const previewTotal = numberAt(aboveBody, ['quote', 'charge', 'total_cents']);
    const fee = numberAt(aboveBody, ['quote', 'delivery', 'terms', 'delivery_fee_cents']);
    await expect(ticket(page)).toContainText(new RegExp(`Summe\\s*${euroPattern(previewTotal)}`));
    await expect(ticket(page)).toContainText(amountPattern(fee));

    // Anlegen.
    await toAddressStep(page);
    const created = page.waitForResponse((res) =>
      isCreateRequest(new URL(res.url()), res.request().method()),
    );
    const read = page.waitForResponse(
      (res) =>
        /\/api\/orders\/[0-9a-f-]{36}$/.test(new URL(res.url()).pathname) &&
        res.request().method() === 'GET',
    );
    await createButton(page).click();

    const createResponse = await created;
    expect(createResponse.status()).toBe(201);
    const sent: unknown = createResponse.request().postDataJSON();
    expect(sent).toMatchObject({
      order_type: 'delivery',
      contact_name: name,
      contact_phone: phone,
      delivery_address: {
        street: 'Linienweg (erfunden)',
        house_number: '7a',
        postal_code: '99911',
        city_district: ALTDORF,
      },
    });
    expect(sent).not.toHaveProperty('channel');

    const total = numberAt(await (await read).json(), ['total_cents']);
    const orderNumber = await orderNumberOnConfirmation(page);
    await expect(confirmationHeading(page)).toBeFocused();
    await expect(
      page.getByRole('region', { name: `Bestellung ${orderNumber} angelegt` }),
    ).toContainText(amountPattern(total));

    // Keine Personendaten in der Adresse.
    expect(page.url()).not.toContain('23125');
    expect(page.url()).not.toContain('Linienweg');

    await toOverview(page);
    await expect(
      deliveryLane(page).getByRole('button', { name: `Bestellung ${orderNumber} öffnen` }),
    ).toHaveCount(1);
  });

  test('Netzabbruch nach dem Absenden einer Lieferung: „Erneut versuchen“ ergibt genau eine Bestellung', async ({
    page,
  }) => {
    const name = 'Lieferprobe Netzabbruch (erfunden)';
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
    await deliveryAtAltdorf(page, { name, phone: '+49 30 23125 802' });
    await topUpWithFunghi(page);
    await expect(ticket(page)).toContainText(ANY_TOTAL);
    await toAddressStep(page);
    await createButton(page).click();

    const retry = page.getByRole('button', { name: 'Erneut versuchen' });
    await expect(retry).toBeVisible();
    await expect(page.getByLabel(/^Straße/)).not.toBeEditable();
    await retry.click();

    const orderNumber = await orderNumberOnConfirmation(page);
    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[1]).toBe(sentBodies[0]);

    await toOverview(page);
    await expect(
      deliveryLane(page).getByRole('button', { name: `Bestellung ${orderNumber} öffnen` }),
    ).toHaveCount(1);
  });

  test('unter dem Mindestwert „Trotzdem anlegen“: genau eine Bestellung unter „Lieferungen“, ohne Vermerk', async ({
    page,
  }) => {
    await signIn(page, seed);
    const preview = await deliveryAtAltdorf(page, {
      name: 'Lieferprobe Drei (erfunden)',
      phone: '+49 30 23125 804',
    });
    expect(stringAt(await preview.json(), ['verdict', 'error'])).toBe('below_minimum_order');

    await createButton(page).click();
    const sheet = page.getByRole('dialog', { name: MINIMUM_SHEET_TITLE });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('heading', { name: MINIMUM_SHEET_TITLE })).toBeFocused();

    const created = page.waitForResponse((res) =>
      isCreateRequest(new URL(res.url()), res.request().method()),
    );
    await sheet.getByRole('button', { name: 'Trotzdem anlegen' }).click();
    const createResponse = await created;
    expect(createResponse.status()).toBe(201);
    expect(createResponse.request().postDataJSON()).toMatchObject({
      order_type: 'delivery',
      waive_minimum_order: true,
    });

    const orderNumber = await orderNumberOnConfirmation(page);
    const done = page.getByRole('region', { name: `Bestellung ${orderNumber} angelegt` });
    await expect(done).not.toContainText(/Mindestbestellwert|Ausnahme/);

    await toOverview(page);
    const card = deliveryLane(page).getByRole('button', {
      name: `Bestellung ${orderNumber} öffnen`,
    });
    await expect(card).toHaveCount(1);
    await expect(deliveryLane(page)).not.toContainText(/Mindestbestellwert|Ausnahme/);
  });

  test('Doppelklick auf „Bestellung anlegen“ unter dem Mindestwert: das Blatt ist offen, keine Anfrage gesendet', async ({
    page,
  }) => {
    const creates: string[] = [];
    page.on('request', (request) => {
      if (isCreateRequest(new URL(request.url()), request.method())) creates.push(request.url());
    });
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await deliveryAtAltdorf(page, {
      name: 'Lieferprobe Doppelklick (erfunden)',
      phone: '+49 30 23125 808',
    });

    await createButton(page).dblclick();

    const sheet = page.getByRole('dialog', { name: MINIMUM_SHEET_TITLE });
    await expect(sheet).toBeVisible();
    expect(creates).toEqual([]);
  });

  test('Tastatur, Mindestwert und Name leer: ein Blatt; Enter auf der Überschrift sendet nichts, Enter auf „Trotzdem anlegen“ genau einmal mit Ausnahme', async ({
    page,
  }) => {
    const creates: unknown[] = [];
    page.on('request', (request) => {
      if (isCreateRequest(new URL(request.url()), request.method())) {
        creates.push(request.postDataJSON());
      }
    });
    await signIn(page, seed);
    await deliveryAtAltdorf(page, { name: '', phone: '+49 30 23125 806' });

    await createButton(page).click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    const sheet = page.getByRole('dialog', { name: BOTH_SHEET_TITLE });
    await expect(sheet.getByRole('heading', { name: BOTH_SHEET_TITLE })).toBeFocused();
    await expect(sheet.getByRole('listitem')).toHaveCount(2);
    // Enter auf der Überschrift löst nichts aus.
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    expect(creates).toEqual([]);

    await page.keyboard.press('Tab');
    await expect(sheet.getByRole('button', { name: 'Trotzdem anlegen' })).toBeFocused();
    const created = page.waitForResponse((res) =>
      isCreateRequest(new URL(res.url()), res.request().method()),
    );
    await page.keyboard.press('Enter');
    // Ein zweites Enter direkt danach trifft „Bestellung anlegen“ (Fokus nach dem Schließen), das
    // gerade sendet: keine zweite Anfrage, kein neues Blatt.
    await page.keyboard.press('Enter');
    expect((await created).status()).toBe(201);
    await orderNumberOnConfirmation(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    expect(creates).toHaveLength(1);
    expect(creates[0]).toMatchObject({ waive_minimum_order: true });
    expect(creates[0]).not.toHaveProperty('contact_name');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    for (const [variant, name, title] of [
      ['nur Mindestwert', 'Lieferprobe Blatt (erfunden)', MINIMUM_SHEET_TITLE],
      ['Mindestwert und Name leer', '', BOTH_SHEET_TITLE],
    ] as const) {
      test(`axe ohne Verstöße mit offenem Blatt, ${variant} (${colorScheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await signIn(page, seed);
        await deliveryAtAltdorf(page, { name, phone: '+49 30 23125 805' });
        await createButton(page).click();
        await expect(page.getByRole('dialog', { name: title })).toBeVisible();

        await expectNoAxeViolations(page);
      });
    }
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße im Schritt „Kunde und Adresse“ unter dem Mindestwert (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await deliveryAtAltdorf(page, {
        name: 'Lieferprobe Kontrast (erfunden)',
        phone: '+49 30 23125 803',
      });
      await expect(page.getByRole('button', { name: 'Artikel ergänzen' })).toBeVisible();

      await expectNoAxeViolations(page);
    });
  }
});

// --- Darstellung: schmale Breiten und Tippziele --------------------------------------------------

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

// --target-min aus tokens.css: Tippziel in der Annahme.
const TARGET_MIN = 52;

async function expectTallEnough(locator: Locator, label: string): Promise<void> {
  const count = await locator.count();
  expect(count, `mindestens ein Tippziel „${label}“`).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const box = await locator.nth(index).boundingBox();
    expect(box?.height ?? 0, `Tippziel „${label}“ hoch >= ${TARGET_MIN} px`).toBeGreaterThanOrEqual(
      TARGET_MIN,
    );
    expect(box?.width ?? 0, `Tippziel „${label}“ breit >= ${TARGET_MIN} px`).toBeGreaterThanOrEqual(
      TARGET_MIN,
    );
  }
}

test.describe('Annahme · Lieferung von Hand · Darstellung', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const width of [360, 320] as const) {
    test(`${width} px: kein waagerechtes Scrollen im Schritt „Kunde und Adresse“; Ort, „Zu Abholung wechseln“ und „Artikel ergänzen“ groß genug`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      await signIn(page, seed);
      const preview = await deliveryAtAltdorf(page, {
        name: 'Lieferprobe Schmal (erfunden)',
        phone: '+49 30 23125 804',
      });
      expect(preview.status()).toBe(200);
      await expect(page.getByRole('button', { name: 'Artikel ergänzen' })).toBeVisible();

      await expect
        .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen' })
        .toBe(true);
      await expectTallEnough(placeField(page), 'Ort');
      await expectTallEnough(
        page.getByRole('tablist', { name: 'Schritte' }).getByRole('tab'),
        'Schritt-Reiter',
      );
      await expectTallEnough(
        page.getByRole('button', { name: 'Zu Abholung wechseln' }),
        'Zu Abholung wechseln',
      );
      await expectTallEnough(
        page.getByRole('button', { name: 'Artikel ergänzen' }),
        'Artikel ergänzen',
      );
    });
  }

  for (const width of [360, 320] as const) {
    for (const [name, title, back] of [
      ['Lieferprobe Blatt schmal (erfunden)', MINIMUM_SHEET_TITLE, 'Artikel ergänzen'],
      ['', BOTH_SHEET_TITLE, 'Zurück zum Ausfüllen'],
    ] as const) {
      test(`${width} px: Blatt ohne waagerechtes Scrollen, „Trotzdem anlegen“ und „${back}“ groß genug`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 740 });
        await signIn(page, seed);
        await deliveryAtAltdorf(page, { name, phone: '+49 30 23125 807' });
        await createButton(page).click();
        const sheet = page.getByRole('dialog', { name: title });
        await expect(sheet).toBeVisible();

        // Überschrift und Knöpfe brechen um, statt die Seite zu verbreitern.
        await expect
          .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen' })
          .toBe(true);
        await expectTallEnough(
          sheet.getByRole('button', { name: 'Trotzdem anlegen' }),
          'Trotzdem anlegen',
        );
        await expectTallEnough(sheet.getByRole('button', { name: back }), back);
      });
    }
  }

  test('Orte nicht geladen: „Orte neu laden“ ist groß genug und lädt die Orte', async ({
    page,
  }) => {
    let failed = false;
    await page.route(
      (url) => url.pathname === '/api/delivery-places',
      async (route) => {
        if (failed) {
          await route.continue();
          return;
        }
        failed = true;
        await route.abort('failed');
      },
    );
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await openDelivery(page);
    await toAddressStep(page);

    const reload = page.getByRole('button', { name: 'Orte neu laden' });
    await expect(reload).toBeVisible();
    await expectTallEnough(reload, 'Orte neu laden');
    await expect.poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen' }).toBe(true);

    await reload.click();
    await expect(placeField(page)).toBeFocused();
    await expect(placeField(page).getByRole('option', { name: ALTDORF })).toHaveCount(1);
  });
});
