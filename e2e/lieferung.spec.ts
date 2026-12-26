import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Response } from '@playwright/test';
import { acknowledgeAll } from './live-aufbau.js';

// Ende-zu-Ende einer Lieferung von Hand im echten Browser gegen den echten Server mit Seed-Daten:
// Lieferung über den Kopfknopf öffnen, Artikel 23 „Pizza Funghi (erfunden)“ groß auf den Zettel.
// Ohne Ort fragt die Vorschau ohne Adresse: Der Warenwert des Servers steht da, die Liefergebühr folgt mit
// dem Ort, eine Summe nicht. Im Schritt „Kunde und Adresse“ den Ort „Altdorf (erfunden)“ (eigene Zone, PLZ
// 99911) wählen: Gebühr und Summe kommen dazu, und unter dem Mindestwert bleiben alle Beträge neben dem
// Fehlbetrag stehen; Anlegen geht nur als Ausnahme
// nach Rückfrage im Blatt. Über „Artikel ergänzen“ ein zweites Mal Artikel 23 — jetzt über dem
// Mindestwert, die Summe ist genau die der Vorschau. Anlegen: der Body trägt PLZ und Ortsteil des
// Ortes, die Bestätigung die Summe aus `GET /api/orders/:id`, die Bestellung steht genau einmal unter
// „Lieferungen“. Unter dem Mindestwert „Trotzdem anlegen“ ergibt genau eine Bestellung ohne Vermerk
// (FA-05 Ausnahme 4b). Bei verlorener Antwort führt „Erneut versuchen“ zu genau einer Bestellung. Dazu
// axe hell/dunkel im Schritt „Kunde und Adresse“ und mit offenem Blatt. Geraete-Code und PIN kommen
// aus der Seed-Ausgabe. Offline steht kein Betrag da (ADR 0013). Keine festen Wartezeiten. Namen,
// Rufnummern und Adressen erfunden.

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
  // Nach einem Themenwechsel läuft der Farbübergang der Knöpfe noch: Mitten darin mäße axe eine Mischfarbe, die
  // es in keinem Thema gibt, und meldete zufällig zu wenig Kontrast.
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

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

const FUNGHI = 'Pizza Funghi (erfunden)';
const MINIMUM_SHEET_TITLE = 'Unter dem Mindestbestellwert — trotzdem anlegen?';
const BOTH_SHEET_TITLE = 'Unter dem Mindestbestellwert, nicht alles ausgefüllt — trotzdem anlegen?';
const ALTDORF = 'Altdorf (erfunden)';
// Der Eintrag der Zonenauswahl: Name, PLZ dahinter (ADR 0053).
const ALTDORF_OPTION = `${ALTDORF} · 99911`;
const OUTSIDE_AREA_HINT = 'Nicht im Liefergebiet?';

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

// Vorschau mit gewähltem Ort: Eine Lieferung fragt schon ohne Ort, diese Antwort kann noch unterwegs sein.
function isPreviewWithPlace(res: Response): boolean {
  return isPreview(res) && (res.request().postData() ?? '').includes('"delivery_address"');
}

function isCreateRequest(url: URL, method: string): boolean {
  return url.pathname === '/api/orders' && method === 'POST';
}

function placeField(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Zone' });
}

// Schritt „Kunde und Adresse“ über „Weiter“ im Zettel, falls er noch nicht offen ist.
async function toAddressStep(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde und Adresse$/ });
  // Taste statt Tipp: „Bestellung anlegen“ folgt sofort (Tipp-Schutz).
  if ((await next.count()) > 0) await next.press('Enter');
  await expect(placeField(page)).toBeVisible();
}

async function fillAddressAndContact(
  page: Page,
  contact: { readonly name: string; readonly phone: string },
): Promise<void> {
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(contact.phone);
  await toAddressStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill(contact.name);
  await streetBox(page).fill('Linienweg (erfunden)');
  await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
  // Lieferung mit Straße: „Adresse merken?“ mit Nein beantworten, sonst fragt das Blatt vor dem Anlegen (ADR 0066, FA-05 T3).
  await page
    .getByRole('group', { name: 'Adresse merken?' })
    .getByRole('button', { name: 'Nein' })
    .click();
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
  // Klingelt es, trägt auch der Hinweis der Hülle einen solchen Knopf.
  await page.getByRole('main').getByRole('button', { name: 'Zur Übersicht' }).click();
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
  const preview = page.waitForResponse(isPreviewWithPlace);
  await placeField(page).selectOption({ label: ALTDORF_OPTION });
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

  test('ohne Ort der Warenwert; mit Ort unter dem Mindestwert alle Beträge und der Fehlbetrag; darüber anlegen, genau einmal unter „Lieferungen“', async ({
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
    const goods = page.waitForResponse(isPreview);
    await funghiLarge(page).click();

    // Ohne Ort: die Vorschau fragt ohne Adresse; Warenwert des Servers, keine Summe.
    const goodsResponse = await goods;
    expect(goodsResponse.status()).toBe(200);
    expect(goodsResponse.request().postDataJSON()).not.toHaveProperty('delivery_address');
    const goodsBody: unknown = await goodsResponse.json();
    expect(stringAt(goodsBody, ['verdict', 'incomplete'])).toBe('delivery_place_missing');
    const goodsValue = numberAt(goodsBody, ['quote', 'goods', 'subtotal_cents']);
    await expect(ticket(page).getByRole('list', { name: 'Positionen' })).toContainText(
      `23 ${FUNGHI}, groß`,
    );
    await expect(ticket(page)).toContainText(new RegExp(`Warenwert\\s*${euroPattern(goodsValue)}`));
    await expect(ticket(page)).toContainText('Liefergebühr folgt mit der Zone.');
    await expect(ticket(page)).not.toContainText(ANY_TOTAL);

    // Kundenangaben, Straße und Hausnummer ändern keinen Betrag.
    await fillAddressAndContact(page, { name, phone });
    await expect(ticket(page)).not.toContainText(ANY_TOTAL);
    expect(previews).toHaveLength(1);

    // Ort mit Ortsteil: Vorschau für PLZ und Ortsteil, unter dem Mindestwert.
    const below = page.waitForResponse(isPreviewWithPlace);
    await placeField(page).selectOption({ label: ALTDORF_OPTION });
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
    // Alle Beträge des Servers bleiben stehen; der Fehlbetrag steht als Grund daneben.
    const fee = numberAt(belowBody, ['quote', 'delivery', 'terms', 'delivery_fee_cents']);
    const belowTotal = numberAt(belowBody, ['quote', 'charge', 'computed_total_cents']);
    await expect(ticket(page)).toContainText(new RegExp(`Warenwert\\s*${euroPattern(goodsValue)}`));
    await expect(ticket(page)).toContainText(new RegExp(`Liefergebühr .*${euroPattern(fee)}`));
    await expect(ticket(page)).toContainText(new RegExp(`Summe\\s*${euroPattern(belowTotal)}`));
    await expect(ticket(page)).not.toContainText('Keine Summe');
    // Nicht gesperrt: Anlegen nur als Ausnahme, mit dem Mindestwert des Servers als Hinweis.
    await expect(createButton(page)).not.toHaveAttribute('aria-disabled');
    await expect(createButton(page)).not.toHaveAttribute('disabled');
    await expect(ticket(page)).toContainText(
      new RegExp(
        `Unter dem Mindestbestellwert von ${euroPattern(minimum)} — Anlegen nur als Ausnahme\\.`,
      ),
    );

    // Im Schritt „Artikel“ nennt der Zettel Mindestwert und Fehlbetrag selbst.
    await page.getByRole('button', { name: 'Artikel ergänzen' }).click();
    await expect(ticket(page)).toContainText(
      new RegExp(
        `Unter dem Mindestbestellwert von ${euroPattern(minimum)}: noch ${euroPattern(shortfall)}\\.`,
      ),
    );
    await expect(ticket(page)).toContainText(new RegExp(`Summe\\s*${euroPattern(belowTotal)}`));

    // Über den Mindestwert: die Summe ist genau die der Vorschau.
    const above = page.waitForResponse(isPreview);
    await funghiLarge(page).click();
    const aboveResponse = await above;
    expect(aboveResponse.status()).toBe(200);
    const aboveBody: unknown = await aboveResponse.json();
    expect(valueAt(aboveBody, ['verdict', 'ok'])).toBe(true);
    const previewTotal = numberAt(aboveBody, ['quote', 'charge', 'computed_total_cents']);
    const aboveFee = numberAt(aboveBody, ['quote', 'delivery', 'terms', 'delivery_fee_cents']);
    await expect(ticket(page)).toContainText(new RegExp(`Summe\\s*${euroPattern(previewTotal)}`));
    await expect(ticket(page)).toContainText(amountPattern(aboveFee));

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

  test('offline steht auch ohne Ort kein Betrag da; nach der Rückkehr kommt der Warenwert wieder', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openDelivery(page);
    await funghiLarge(page).click();
    const goodsValue = /Warenwert\s*\d+,\d{2}\s*€/;
    await expect(ticket(page)).toContainText(goodsValue);

    await page.context().setOffline(true);
    await expect(ticket(page)).toContainText('Keinen Betrag nennen');
    await expect(ticket(page)).not.toContainText('€');

    await page.context().setOffline(false);
    await expect(ticket(page)).toContainText(goodsValue);
  });

  test('Bestätigung einer Lieferung: Straße und Hausnummer, dann die Summe des Servers; die Ansage nennt nichts davon', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAltdorf(page, {
      name: 'Lieferprobe Bestätigung (erfunden)',
      phone: '+49 30 23125 805',
    });
    await topUpWithFunghi(page);
    await toAddressStep(page);

    const read = page.waitForResponse(
      (res) =>
        /\/api\/orders\/[0-9a-f-]{36}$/.test(new URL(res.url()).pathname) &&
        res.request().method() === 'GET',
    );
    await createButton(page).click();
    const total = numberAt(await (await read).json(), ['total_cents']);

    const orderNumber = await orderNumberOnConfirmation(page);
    const done = page.getByRole('region', { name: `Bestellung ${orderNumber} angelegt` });
    await expect(done).toContainText(
      new RegExp(`Linienweg \\(erfunden\\) 7a · Summe\\s*${euroPattern(total)}`),
    );
    await expect(done).not.toContainText('Lieferprobe Bestätigung');
    await expect(done).not.toContainText('23125');
    await expect(done.getByRole('status')).toHaveText('Summe steht da.');
  });

  test('Lieferung ohne Straße und Hausnummer: Das Blatt nennt beides, „Trotzdem anlegen“ legt eine Bestellung an', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAltdorf(page, {
      name: 'Lieferprobe Lücke (erfunden)',
      phone: '+49 30 23125 806',
    });
    await topUpWithFunghi(page);
    await toAddressStep(page);
    await streetBox(page).fill('');
    await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('');

    await createButton(page).click();

    const sheet = page.getByRole('dialog', { name: 'Nicht alles ausgefüllt' });
    await expect(sheet).toContainText('Straße leer.');
    await expect(sheet).toContainText('Hausnummer leer.');
    await expect(sheet).toContainText('Die Bestellung trägt dann „Adresse nachtragen“.');
    await expectNoAxeViolations(page);

    const created = page.waitForResponse(
      (res) => isCreateRequest(new URL(res.url()), res.request().method()) && res.status() === 201,
    );
    await sheet.getByRole('button', { name: 'Trotzdem anlegen' }).click();
    await created;

    await orderNumberOnConfirmation(page);
  });

  test('Adresse nachtragen: Kennzeichnung in der Übersicht, Blatt im Detail, danach Adresse da und Verlauf ohne Wert', async ({
    page,
  }) => {
    const name = 'Lieferprobe Nachtrag (erfunden)';
    const street = 'Nachtragsgasse (erfunden)';
    await signIn(page, seed);
    await deliveryAtAltdorf(page, { name, phone: '+49 30 23125 808' });
    await topUpWithFunghi(page);
    await toAddressStep(page);
    await streetBox(page).fill('');
    await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('');
    await createButton(page).click();
    await page
      .getByRole('dialog', { name: 'Nicht alles ausgefüllt' })
      .getByRole('button', { name: 'Trotzdem anlegen' })
      .click();
    const orderNumber = await orderNumberOnConfirmation(page);
    await toOverview(page);

    const open = page.getByRole('button', { name: `Bestellung ${orderNumber} öffnen` });
    await expect(open.locator('xpath=ancestor::li[1]')).toContainText('Adresse nachtragen');
    await open.click();

    const detail = page.getByRole('dialog', { name: `Bestellung ${orderNumber}` });
    await expect(detail.locator('.who')).toContainText('Adresse nachtragen');
    await detail.getByRole('button', { name: 'Adresse nachtragen' }).click();

    const sheet = page.getByRole('dialog', { name: 'Adresse nachtragen' });
    await expect(sheet).toContainText(
      'Später lässt sich die Adresse über „Ändern“ im Detailblatt korrigieren.',
    );
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectNoAxeViolations(page);
    }
    await page.emulateMedia({ colorScheme: 'light' });

    await sheet.getByRole('textbox', { name: /^Straße/ }).fill(street);
    await sheet.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
    const saved = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith('/delivery-address') &&
        res.request().method() === 'POST',
    );
    await sheet.getByRole('button', { name: 'Adresse speichern' }).click();
    expect((await saved).status()).toBe(200);

    await expect(sheet).toHaveCount(0);
    await expect(detail.locator('.who')).toContainText(`${street} 7a`);
    await expect(detail.locator('.who')).not.toContainText('Adresse nachtragen');
    await expect(detail.getByRole('button', { name: 'Adresse nachtragen' })).toHaveCount(0);
    await expect(detail.getByRole('button', { name: 'Schließen' })).toBeFocused();
    await expect(page).not.toHaveURL(/Nachtragsgasse/);

    await detail.getByRole('button', { name: 'Schließen' }).click();
    await expect(open.locator('xpath=ancestor::li[1]')).not.toContainText('Adresse nachtragen');

    await page
      .getByRole('navigation', { name: 'Ansichten' })
      .getByRole('link', { name: 'Heute' })
      .click();
    await page.getByRole('table').getByText(name).click();
    const today = page.getByRole('dialog', { name: `Bestellung ${orderNumber}` });
    const history = today.getByRole('region', { name: 'Verlauf' });
    await expect(history).toContainText('Adresse nachgetragen');
    await expect(history).not.toContainText(street);
  });

  test('Ein eingefügtes unsichtbares Zeichen in der Straße: Der Server lehnt ab, das Feld nennt den Ausweg', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAltdorf(page, {
      name: 'Lieferprobe Zeichen (erfunden)',
      phone: '+49 30 23125 807',
    });
    await topUpWithFunghi(page);
    await toAddressStep(page);
    const zeroWidthSpace = String.fromCodePoint(0x200b);
    await streetBox(page).fill(`Linien${zeroWidthSpace}weg (erfunden)`);

    const rejected = page.waitForResponse((res) =>
      isCreateRequest(new URL(res.url()), res.request().method()),
    );
    await createButton(page).click();
    expect((await rejected).status()).toBe(400);

    await expect(streetBox(page)).toBeFocused();
    await expect(streetBox(page)).toHaveAccessibleDescription(/Feld leeren und neu tippen/);
    await expect(confirmationHeading(page)).toHaveCount(0);

    await streetBox(page).fill('Linienweg (erfunden)');
    await createButton(page).click();

    await orderNumberOnConfirmation(page);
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
    // Eine gesperrte Eingabe zeigt die Straße als schreibgeschütztes Textfeld, ohne Vorschläge.
    await expect(page.getByRole('textbox', { name: 'Straße', exact: true })).not.toBeEditable();
    // Der Abbruch löst eine Prüfung der Verbindung aus; erst danach ist „Erneut versuchen“ frei.
    await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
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
    // Klingelt es, steht im Blatt zuerst „1 Minute stumm“; geprüft wird hier die Rückfrage selbst.
    await acknowledgeAll(page);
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
    test(`${width} px: kein waagerechtes Scrollen im Schritt „Kunde und Adresse“; Ort und „Artikel ergänzen“ groß genug, Hinweis zur Abholung ohne Knopf`, async ({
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
      await expectTallEnough(placeField(page), 'Zone');
      await expectTallEnough(
        page.getByRole('tablist', { name: 'Schritte' }).getByRole('tab'),
        'Schritt-Reiter',
      );
      await expect(page.getByRole('button', { name: 'Zu Abholung wechseln' })).toHaveCount(0);
      await expect(page.getByText(OUTSIDE_AREA_HINT)).toBeVisible();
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

  test('Zonen nicht geladen: „Zonen neu laden“ ist groß genug und lädt die Zonen', async ({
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

    const reload = page.getByRole('button', { name: 'Zonen neu laden' });
    await expect(reload).toBeVisible();
    await expectTallEnough(reload, 'Zonen neu laden');
    await expect.poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen' }).toBe(true);

    await reload.click();
    await expect(placeField(page)).toBeFocused();
    await expect(placeField(page).getByRole('option', { name: ALTDORF })).toHaveCount(1);
  });
});

// --- Straßenvorschläge ---------------------------------------------------------------------------

function streetBox(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Straße', exact: true });
}

function streetSuggestions(page: Page): Locator {
  return page.getByRole('listbox', { name: 'Straßenvorschläge' });
}

function chosenPlace(page: Page): Locator {
  return placeField(page).locator('option:checked');
}

// Vorbedingung der Scroll-, Tastatur- und axe-Prüfungen: die offene Liste läuft wirklich über (der Seed
// hat genug „Lin“-Straßen).
async function expectListOverflows(page: Page): Promise<void> {
  await expect(streetSuggestions(page).getByRole('option').first()).toBeVisible();
  const overflows = await streetSuggestions(page).evaluate(
    (list) => list.scrollHeight > list.clientHeight,
  );
  expect(overflows, 'Vorschlagsliste läuft über').toBe(true);
}

// Lieferung mit Funghi groß im Schritt „Kunde und Adresse“, noch ohne Ort und Straße.
async function deliveryAtAddressStep(page: Page): Promise<void> {
  await openDelivery(page);
  await funghiLarge(page).click();
  await toAddressStep(page);
  await expect(chosenPlace(page)).toHaveText('Bitte wählen');
}

test.describe('Annahme · Lieferung von Hand · Straßenvorschläge', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Tablet hochkant: der Kasten reicht über Straße und Hausnummer, nichts läuft seitlich über', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lin');
    await expect(streetSuggestions(page).getByRole('option').first()).toBeVisible();

    const layout = await streetSuggestions(page).evaluate((list) => {
      const box = list.parentElement;
      const row = list.closest('.form__row--street');
      if (box === null || row === null) return null;
      const boxRect = box.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      return {
        coversRow: boxRect.left <= rowRect.left + 0.5 && boxRect.right >= rowRect.right - 0.5,
        listOverflowsSideways: list.scrollWidth > list.clientWidth + 1,
      };
    });
    expect(layout).not.toBeNull();
    expect(layout?.coversRow).toBe(true);
    expect(layout?.listOverflowsSideways).toBe(false);
  });

  test('„Lin“ tippen: Vorschläge mit OpenStreetMap-Hinweis; Straße mit eindeutiger Zone wählen setzt die Zone; der Anfang steht nur im Body', async ({
    page,
  }) => {
    const searches: { readonly url: string; readonly body: unknown }[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/streets/search') {
        searches.push({ url: request.url(), body: request.postDataJSON() });
      }
    });
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lin');

    await expect(streetBox(page)).toHaveAttribute('aria-expanded', 'true');
    const list = streetSuggestions(page);
    await expect(list.getByRole('option', { name: /Linienweg \(erfunden\)/ })).toBeVisible();
    await expect(list.getByRole('option', { name: /Lindenhof \(erfunden\)/ })).toBeVisible();
    const attribution = page.getByRole('link', { name: '© OpenStreetMap-Mitwirkende' });
    await expect(attribution).toBeVisible();
    await expect(attribution).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
    await expect(attribution).toHaveAttribute('target', '_blank');
    await expect(attribution).toHaveAttribute('rel', 'noopener noreferrer');
    await expectNoAxeViolations(page);

    await list.getByRole('option', { name: /Linienweg \(erfunden\)/ }).click();

    await expect(streetBox(page)).toHaveValue('Linienweg (erfunden)');
    await expect(streetBox(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(chosenPlace(page)).toHaveText(ALTDORF_OPTION);

    expect(searches.length).toBeGreaterThan(0);
    for (const search of searches) {
      expect(new URL(search.url).search).toBe('');
      expect(search.url).not.toContain('Lin');
    }
    expect(searches.some((search) => JSON.stringify(search.body) === '{"prefix":"Lin"}')).toBe(
      true,
    );
  });

  test('„Lindenhof (erfunden)“ auf der geteilten PLZ: die Zone bleibt leer, „bitte Zone wählen“ steht da', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lindenh');
    const option = streetSuggestions(page).getByRole('option', { name: /Lindenhof \(erfunden\)/ });
    await expect(option).toBeVisible();
    await option.click();

    await expect(streetBox(page)).toHaveValue('Lindenhof (erfunden)');
    await expect(chosenPlace(page)).toHaveText('Bitte wählen');
    // Der Hinweis steht am Ort (als Beschreibung des Feldes), nicht nur in der Ansage.
    await expect(placeField(page)).toHaveAccessibleDescription(/bitte Zone wählen/i);

    await placeField(page).selectOption({ label: 'Neudorf/Nord (erfunden) · 99912' });
    await expect(placeField(page)).not.toHaveAccessibleDescription(/bitte Zone wählen/i);
  });

  test('freie Straße ohne Vorschlag bleibt möglich; Escape schließt die Liste und leert das Feld nicht', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Zzfreiweg (erfunden)');
    await expect(page.getByText(/Keine Straße gefunden/i)).toBeVisible();
    await expect(page.getByRole('link', { name: '© OpenStreetMap-Mitwirkende' })).toHaveCount(0);

    await streetBox(page).press('Escape');
    await expect(streetBox(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(streetBox(page)).toHaveValue('Zzfreiweg (erfunden)');

    await streetBox(page).fill('Lin');
    await expect(streetSuggestions(page).getByRole('option').first()).toBeVisible();
    await streetBox(page).press('Escape');
    await expect(streetBox(page)).toHaveValue('Lin');
    await expect(chosenPlace(page)).toHaveText('Bitte wählen');
  });

  test('OpenStreetMap-Hinweis bleibt als Fußzeile des Kastens sichtbar; nur die Liste scrollt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lin');
    await expectListOverflows(page);
    const attribution = page.getByRole('link', { name: '© OpenStreetMap-Mitwirkende' });
    await expect(attribution).toBeInViewport({ ratio: 1 });

    // Der Hinweis wird von keinem scrollenden Vorfahren abgeschnitten, und der Kasten um Liste und
    // Hinweis scrollt selbst nicht — scrollen darf nur die Liste.
    const layout = await attribution.evaluate((link) => {
      const listbox = document.querySelector('[role="listbox"]');
      let box: Element | null = listbox;
      while (box !== null && !box.contains(link)) box = box.parentElement;
      const linkRect = link.getBoundingClientRect();
      const clipped: string[] = [];
      for (
        let el = link.parentElement;
        el !== null && el !== document.body;
        el = el.parentElement
      ) {
        const { overflowY } = getComputedStyle(el);
        if (overflowY === 'visible') continue;
        const rect = el.getBoundingClientRect();
        if (linkRect.top < rect.top - 0.5 || linkRect.bottom > rect.bottom + 0.5) {
          clipped.push(el.className);
        }
      }
      return {
        clipped,
        listInBox: box !== null && listbox !== null && box !== listbox,
        // Ein Element mit overflow: visible ist kein Scrollbereich; seine scrollHeight sagt dann
        // nichts darüber, ob der Kasten scrollt.
        boxScrolls:
          box === null
            ? true
            : ['auto', 'scroll'].includes(getComputedStyle(box).overflowY) &&
              box.scrollHeight > box.clientHeight + 1,
      };
    });
    expect(layout.clipped).toEqual([]);
    expect(layout.listInBox).toBe(true);
    expect(layout.boxScrolls).toBe(false);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße mit offener Vorschlagsliste und aktiver Zeile (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await deliveryAtAddressStep(page);

      await streetBox(page).fill('Lin');
      await expectListOverflows(page);
      await streetBox(page).press('ArrowDown');
      await expect(streetBox(page)).toHaveAttribute('aria-activedescendant', /.+/);

      await expectNoAxeViolations(page);
    });
  }

  test('Vorschlagszeilen sind mindestens 52 px hoch, der OpenStreetMap-Link mindestens 44 px', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lin');
    const options = streetSuggestions(page).getByRole('option');
    await expect(options.first()).toBeVisible();
    const count = await options.count();
    expect(count).toBeGreaterThan(1);
    for (let index = 0; index < count; index += 1) {
      const box = await options.nth(index).boundingBox();
      expect(box?.height ?? 0, `Vorschlagszeile ${index + 1} hoch`).toBeGreaterThanOrEqual(
        TARGET_MIN,
      );
    }

    const link = await page
      .getByRole('link', { name: '© OpenStreetMap-Mitwirkende' })
      .boundingBox();
    expect(link?.height ?? 0, 'OpenStreetMap-Link hoch').toBeGreaterThanOrEqual(44);
    expect(link?.width ?? 0, 'OpenStreetMap-Link breit').toBeGreaterThanOrEqual(44);
  });

  test('Tastatur: Pfeil nach unten bis zur letzten Zeile hält sie in der Liste sichtbar, Enter übernimmt sie', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lin');
    const options = streetSuggestions(page).getByRole('option');
    await expectListOverflows(page);
    const count = await options.count();
    expect(count).toBeGreaterThan(1);

    for (let index = 0; index < count; index += 1) await streetBox(page).press('ArrowDown');
    const last = options.nth(count - 1);
    await expect(last).toHaveAttribute('aria-selected', 'true');
    await expect(streetBox(page)).toHaveAttribute(
      'aria-activedescendant',
      (await last.getAttribute('id')) ?? '',
    );

    // Die letzte Zeile liegt ganz im sichtbaren Bereich der scrollenden Liste.
    const inside = await last.evaluate((option) => {
      const listbox = option.closest('[role="listbox"]');
      if (listbox === null) return false;
      const outer = listbox.getBoundingClientRect();
      const inner = option.getBoundingClientRect();
      return inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
    });
    expect(inside).toBe(true);

    // Der Straßenname steht vor dem unsichtbaren Trenner „, “ (ohne eindeutigen Ort fehlt er).
    const street = ((await last.textContent()) ?? '').split(',')[0]?.trim() ?? '';
    expect(street).not.toBe('');
    await streetBox(page).press('Enter');

    await expect(streetBox(page)).toHaveValue(street);
    await expect(streetBox(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('textbox', { name: /^Hausnummer/ })).toBeFocused();
  });

  test('Enter mit getipptem Text ohne markierten Vorschlag: der Text bleibt, Fokus auf der Hausnummer, nichts wird abgeschickt', async ({
    page,
  }) => {
    const creates: string[] = [];
    page.on('request', (request) => {
      if (isCreateRequest(new URL(request.url()), request.method())) creates.push(request.url());
    });
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Freiweg (erfunden)');
    await streetBox(page).press('Enter');

    await expect(streetBox(page)).toHaveValue('Freiweg (erfunden)');
    const house = page.getByRole('textbox', { name: /^Hausnummer/ });
    await expect(house).toBeFocused();
    await expect(streetSuggestions(page)).toHaveCount(0);

    // Ein gehaltenes oder zweites Enter trifft die Hausnummer und löst dort nichts aus.
    await page.keyboard.press('Enter');
    await expect(house).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(creates).toEqual([]);
  });

  test('Enter bei offener Liste ohne markierte Zeile: der getippte Anfang bleibt, Liste zu, Fokus auf der Hausnummer', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lin');
    await expect(streetSuggestions(page).getByRole('option').first()).toBeVisible();
    await streetBox(page).press('Enter');

    await expect(streetBox(page)).toHaveValue('Lin');
    await expect(streetSuggestions(page)).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: /^Hausnummer/ })).toBeFocused();
  });

  test('Enter im leeren Feld Straße: nichts passiert, der Fokus bleibt', async ({ page }) => {
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).focus();
    await page.keyboard.press('Enter');

    await expect(streetBox(page)).toBeFocused();
    await expect(streetBox(page)).toHaveValue('');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  // Die Liste ist kein eigener Tab-Halt (`tabindex="-1"`): ihre Zeilen erreicht man über die Combobox.
  // axe nimmt das Aufklappfeld einer Combobox von `scrollable-region-focusable` aus, deshalb läuft die
  // Prüfung ohne Ausnahme.
  test('Tab aus dem Straßenfeld bei überlaufender Liste: Fokus auf die Hausnummer, Liste zu, axe ohne Verstöße', async ({
    page,
  }) => {
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lin');
    await expectListOverflows(page);
    await expectNoAxeViolations(page);

    await streetBox(page).press('Tab');

    await expect(page.getByRole('textbox', { name: /^Hausnummer/ })).toBeFocused();
    await expect(streetBox(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(streetSuggestions(page)).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test('Feld „Ort“: genau ein Pfeil, er liegt im Feld', async ({ page }) => {
    await signIn(page, seed);
    await openDelivery(page);
    await funghiLarge(page).click();
    await toAddressStep(page);
    await expect(placeField(page)).toBeVisible();

    // Zwei Elemente mit dieser Klasse drehen den Pfeil doppelt und schieben ihn aus dem Feld.
    const chevron = placeField(page).locator('..').locator('.field__chevron');
    await expect(chevron).toHaveCount(1);
    const field = await placeField(page).boundingBox();
    const arrow = await chevron.boundingBox();
    if (field === null || arrow === null) throw new Error('Feld oder Pfeil ohne Maße');
    expect(arrow.y).toBeGreaterThanOrEqual(field.y);
    expect(arrow.y + arrow.height).toBeLessThanOrEqual(field.y + field.height);
    expect(arrow.x + arrow.width).toBeLessThanOrEqual(field.x + field.width);
  });
});
