import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Response } from '@playwright/test';
import { acknowledgeAll } from './live-aufbau.js';

// Ende-zu-Ende „Gesamtpreis von Hand“ (ADR 0046, ADR 0048) im echten Browser gegen den echten Server mit
// Seed-Daten: Die Summenzeile im Zettel ist ein Knopf „…, Gesamtpreis ändern“; das Blatt nimmt einen
// Betrag in Euro, der Server rechnet und nennt zahlbaren und berechneten Betrag; angelegt wird genau mit
// dem gesetzten Betrag, die Bestätigung zeigt ihn ohne Abweichungswarnung. Gleich der berechneten Summe
// ist keine Ausnahme. Offline gibt es den Knopf nicht (ADR 0013). Dazu axe hell/dunkel mit offenem
// Blatt, Tastaturbedienung und der Modus „Tastatur offen“ (1280 × 400). Nach dem Anlegen ist der gesetzte
// Preis überall erkennbar: Bestätigung, Merkmal „Preis von Hand“ in Übersicht und auf „Heute“, beide Beträge
// im Detail-Blatt, Verlauf ohne Betrag (ADR 0048 §7). Geräte-Code und PIN kommen aus der Seed-Ausgabe.
// Keine festen Wartezeiten. Namen und Rufnummern erfunden.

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

type OrderTypeLabel = 'Abholung' | 'Lieferung';

// Oeffnet „Neue Bestellung“ ueber den Kopfknopf der Bestellart und wartet auf die geladene Karte.
async function openNewOrder(page: Page, typeLabel: OrderTypeLabel): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: new RegExp(typeLabel) }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

const FUNGHI = 'Pizza Funghi (erfunden)';
const ALTDORF = 'Altdorf (erfunden)';
// Der Eintrag der Zonenauswahl: Name, PLZ dahinter (ADR 0053).
const ALTDORF_OPTION = `${ALTDORF} · 99911`;

// Nur in der Karte: nach dem Aufnehmen steht die Pizza auch im Zettel.
function funghiLarge(page: Page): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  return page.getByRole('region', { name: 'Karte' }).getByRole('button', {
    name: new RegExp(`^23 ${FUNGHI.replace(/[()]/g, '\\$&')}, groß `),
  });
}

function searchBox(page: Page): Locator {
  return page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function euroPattern(cents: number): string {
  return EURO.format(cents / 100)
    .replace(/\s/g, ' ')
    .replace(/[.]/g, '\\.')
    .replace(' ', '\\s*');
}

function amountPattern(cents: number): RegExp {
  return new RegExp(euroPattern(cents));
}

// Betrag als Eingabe im Feld („14,50“), ohne Euro-Zeichen.
function inputText(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

function valueAt(body: unknown, path: readonly string[]): unknown {
  let node: unknown = body;
  for (const key of path) {
    if (typeof node !== 'object' || node === null || !(key in node)) {
      throw new Error(`Antwort ohne ${path.join('.')}`);
    }
    node = Reflect.get(node, key);
  }
  return node;
}

function numberAt(body: unknown, path: readonly string[]): number {
  const value = valueAt(body, path);
  if (typeof value !== 'number') throw new Error(`${path.join('.')} ist keine Zahl`);
  return value;
}

function isPreview(res: Response): boolean {
  return res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST';
}

// Vorschau, die den gesetzten Betrag mitschickt (oder ausdrücklich ohne ihn: `null`).
// Vorschau mit gewähltem Ort: Eine Lieferung fragt schon ohne Ort, diese Antwort kann noch unterwegs sein.
function isPreviewWithPlace(res: Response): boolean {
  return isPreview(res) && (res.request().postData() ?? '').includes('"delivery_address"');
}

function isPreviewWith(res: Response, manualCents: number | null): boolean {
  if (!isPreview(res)) return false;
  const body: unknown = res.request().postDataJSON();
  const sent =
    typeof body === 'object' && body !== null && 'manual_total_cents' in body
      ? Reflect.get(body, 'manual_total_cents')
      : null;
  return sent === manualCents;
}

function isCreate(res: Response): boolean {
  return new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST';
}

function isDetail(res: Response): boolean {
  return (
    /\/api\/orders\/[0-9a-f-]{36}$/.test(new URL(res.url()).pathname) &&
    res.request().method() === 'GET'
  );
}

const SUM_BUTTON = /Gesamtpreis ändern$/;

function sumButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: SUM_BUTTON });
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog', { name: /Gesamtpreis/ });
}

function amountField(page: Page): Locator {
  return sheet(page).getByRole('textbox', { name: /^Gesamtpreis in Euro/ });
}

function applyButton(page: Page): Locator {
  return sheet(page).getByRole('button', { name: /^Übernehmen$/ });
}

function changedHint(page: Page): Locator {
  return ticket(page).getByText(/^Gesamtpreis von Hand/);
}

// Abholung mit Funghi groß; gibt die berechnete Summe der Vorschau.
async function pickupWithFunghi(page: Page): Promise<number> {
  await openNewOrder(page, 'Abholung');
  const preview = page.waitForResponse(isPreview);
  await funghiLarge(page).click();
  const response = await preview;
  expect(response.status()).toBe(200);
  const computed = numberAt(await response.json(), ['quote', 'charge', 'computed_total_cents']);
  await expect(sumButton(page)).toBeVisible();
  return computed;
}

// Setzt den Betrag über das Blatt und wartet auf die Antwort des Servers dazu.
async function setManualTotal(page: Page, text: string, cents: number): Promise<unknown> {
  await sumButton(page).click();
  await expect(sheet(page)).toBeVisible();
  await amountField(page).fill(text);
  const preview = page.waitForResponse((res) => isPreviewWith(res, cents));
  await applyButton(page).click();
  const response = await preview;
  expect(response.status()).toBe(200);
  return response.json();
}

async function toCustomerStep(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde/ });
  if ((await next.count()) > 0) await next.click();
}

async function fillPickupCustomer(page: Page, name: string, phone: string): Promise<void> {
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(phone);
  await toCustomerStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill(name);
}

function createButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Bestellung anlegen' });
}

function confirmation(page: Page): Locator {
  return page.getByRole('region', { name: /^Bestellung .+ angelegt$/ });
}

function offlineStatus(page: Page): Locator {
  return page.getByRole('banner').getByText(/^Offline$/);
}

const MARK = 'Preis von Hand';
const ANY_AMOUNT = /\d+,\d{2}\s*€/;
const ANY_AMOUNT_ALL = /\d+,\d{2}\s*€/g;

function confirmationHint(computed: number): RegExp {
  return new RegExp(`Gesamtpreis von Hand · berechnet ${euroPattern(computed)}`);
}

// Legt die Abholung mit gesetztem Betrag an und wartet auf die fertige Bestätigung; gibt die berechnete
// Summe der Vorschau.
async function createPickupWithManualTotal(
  page: Page,
  person: { readonly name: string; readonly phone: string },
  amount: { readonly text: string; readonly cents: number },
): Promise<number> {
  const computed = await pickupWithFunghi(page);
  expect(computed).not.toBe(amount.cents);
  await setManualTotal(page, amount.text, amount.cents);
  await fillPickupCustomer(page, person.name, person.phone);
  const created = page.waitForResponse(isCreate);
  const read = page.waitForResponse(isDetail);
  await createButton(page).click();
  expect((await created).status()).toBe(201);
  expect((await read).status()).toBe(200);
  await expect(confirmation(page)).toContainText(amountPattern(amount.cents));
  return computed;
}

// Lieferung nach Altdorf mit gesetztem Betrag; gibt die berechnete Summe und die Gebühr der Vorschau.
async function createDeliveryWithManualTotal(
  page: Page,
  person: { readonly name: string; readonly phone: string },
  amount: { readonly text: string; readonly cents: number },
): Promise<{ readonly computed: number; readonly fee: number }> {
  await openNewOrder(page, 'Lieferung');
  await funghiLarge(page).click();
  await funghiLarge(page).click();
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(person.phone);
  await toCustomerStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill(person.name);
  await page.getByRole('combobox', { name: 'Straße', exact: true }).fill('Linienweg (erfunden)');
  await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
  // Lieferung mit Straße: „Adresse merken?“ mit Nein beantworten, sonst fragt das Blatt vor dem Anlegen (ADR 0066, FA-05 T3).
  await page
    .getByRole('group', { name: 'Adresse merken?' })
    .getByRole('button', { name: 'Nein' })
    .click();
  const preview = page.waitForResponse(isPreviewWithPlace);
  await page.getByRole('combobox', { name: 'Zone' }).selectOption({ label: ALTDORF_OPTION });
  const body: unknown = await (await preview).json();
  const computed = numberAt(body, ['quote', 'charge', 'computed_total_cents']);
  const fee = numberAt(body, ['quote', 'delivery', 'terms', 'delivery_fee_cents']);
  expect(computed).not.toBe(amount.cents);
  expect(fee).toBeGreaterThan(0);

  await expect(sumButton(page)).toBeVisible();
  await setManualTotal(page, amount.text, amount.cents);
  const created = page.waitForResponse(isCreate);
  const read = page.waitForResponse(isDetail);
  await createButton(page).click();
  expect((await created).status()).toBe(201);
  expect((await read).status()).toBe(200);
  await expect(confirmation(page)).toContainText(amountPattern(amount.cents));
  return { computed, fee };
}

async function toOverview(page: Page): Promise<void> {
  await confirmation(page)
    .getByRole('button', { name: /^Zur Übersicht$/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

function overviewRow(page: Page, laneTitle: string, name: string): Locator {
  return page
    .getByRole('region', { name: new RegExp(`^${laneTitle}`) })
    .getByRole('listitem')
    .filter({ hasText: name });
}

async function openOverviewSheet(row: Locator, page: Page): Promise<Locator> {
  const button = row.getByRole('button', { name: /öffnen$/ });
  const label = (await button.textContent()) ?? '';
  const number = /^Bestellung (.+) öffnen$/.exec(label.trim())?.[1];
  if (number === undefined) throw new Error('Bestellnummer nicht aus dem Zeilenknopf lesbar');
  await button.click();
  const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
  await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
  return dialog;
}

async function openToday(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Ansichten' })
    .getByRole('link', { name: 'Heute' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
}

function todayRow(page: Page, name: string): Locator {
  return page.getByRole('table').getByRole('row').filter({ hasText: name });
}

// Die Zeile trägt das Merkmal als sichtbaren Text und genau einen Betrag.
async function expectMarkedRow(row: Locator, cents: number): Promise<void> {
  await expect(row.getByText(MARK)).toBeVisible();
  await expect(row).toContainText(amountPattern(cents));
  const text = (await row.textContent()) ?? '';
  expect(text.match(ANY_AMOUNT_ALL)).toHaveLength(1);
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

// Weder die Seite noch die Zeile laufen seitlich über, und das Merkmal steht ganz im Bild.
async function expectRowFits(page: Page, row: Locator, viewportWidth: number): Promise<void> {
  await expect(row.getByText(MARK)).toBeVisible();
  await expect
    .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen der Seite' })
    .toBe(true);
  const rowBox = await row.boundingBox();
  const markBox = await row.getByText(MARK).boundingBox();
  if (rowBox === null || markBox === null) throw new Error('Zeile oder Merkmal ohne Maße');
  expect(rowBox.x + rowBox.width, 'Zeile endet im Bild').toBeLessThanOrEqual(viewportWidth);
  expect(markBox.x + markBox.width, 'Merkmal endet in der Zeile').toBeLessThanOrEqual(
    rowBox.x + rowBox.width,
  );
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Gesamtpreis von Hand', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Abholung: Summe antippen, 12,50 setzen; der Zettel nennt beide Beträge des Servers; angelegt mit 12,50 €, ohne Abweichungswarnung', async ({
    page,
  }) => {
    await signIn(page, seed);
    const computed = await pickupWithFunghi(page);
    expect(computed).not.toBe(1250);

    const answer = await setManualTotal(page, '12,50', 1250);
    expect(numberAt(answer, ['manual_total', 'total_cents'])).toBe(1250);
    expect(numberAt(answer, ['manual_total', 'computed_total_cents'])).toBe(computed);

    await expect(sheet(page)).toHaveCount(0);
    await expect(changedHint(page)).toHaveText(
      new RegExp(`Gesamtpreis von Hand ${euroPattern(1250)} · berechnet ${euroPattern(computed)}`),
    );

    await fillPickupCustomer(page, 'Preisprobe Eins (erfunden)', '+49 30 23125 721');
    const created = page.waitForResponse(isCreate);
    const read = page.waitForResponse(isDetail);
    await createButton(page).click();

    const createResponse = await created;
    expect(createResponse.status()).toBe(201);
    expect(createResponse.request().postDataJSON()).toMatchObject({
      order_type: 'pickup',
      manual_total_cents: 1250,
    });
    const detail: unknown = await (await read).json();
    expect(numberAt(detail, ['total_cents'])).toBe(1250);
    expect(numberAt(detail, ['manual_total', 'computed_total_cents'])).toBe(computed);

    await expect(confirmation(page)).toContainText(amountPattern(1250));
    await expect(confirmation(page)).not.toContainText('Vorschau war');
  });

  test('Bestätigung mit gesetztem Betrag: Name, dann der zahlbare Betrag; der Absatz zum Gesamtpreis von Hand bleibt', async ({
    page,
  }) => {
    const name = 'Preisprobe Bestätigung (erfunden)';
    await signIn(page, seed);
    const computed = await pickupWithFunghi(page);
    expect(computed).not.toBe(1250);
    await setManualTotal(page, '12,50', 1250);
    await fillPickupCustomer(page, name, '+49 30 23125 722');

    await createButton(page).click();

    await expect(confirmation(page)).toContainText(
      new RegExp(`Preisprobe Bestätigung \\(erfunden\\) · Summe\\s*${euroPattern(1250)}`),
    );
    await expect(confirmation(page)).toContainText(confirmationHint(computed));
    await expect(confirmation(page)).not.toContainText('Vorschau war');
    await expect(confirmation(page).getByRole('status')).not.toContainText(name);
    await expect(confirmation(page).getByRole('status')).not.toContainText(ANY_AMOUNT);
  });

  test('Lieferung (Altdorf): das Blatt nennt die berechnete Summe mit Liefergebühr; angelegt mit dem gesetzten Betrag', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Lieferung');
    await funghiLarge(page).click();
    await funghiLarge(page).click();
    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 722');
    await toCustomerStep(page);
    await page.getByRole('textbox', { name: /^Name/ }).fill('Preisprobe Lieferung (erfunden)');
    await page.getByRole('combobox', { name: 'Straße', exact: true }).fill('Linienweg (erfunden)');
    await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
    // Lieferung mit Straße: „Adresse merken?“ mit Nein beantworten, sonst fragt das Blatt vor dem Anlegen (ADR 0066, FA-05 T3).
    await page
      .getByRole('group', { name: 'Adresse merken?' })
      .getByRole('button', { name: 'Nein' })
      .click();
    const preview = page.waitForResponse(isPreviewWithPlace);
    await page.getByRole('combobox', { name: 'Zone' }).selectOption({ label: ALTDORF_OPTION });
    const body: unknown = await (await preview).json();
    const computed = numberAt(body, ['quote', 'charge', 'computed_total_cents']);
    const fee = numberAt(body, ['quote', 'delivery', 'terms', 'delivery_fee_cents']);
    expect(fee).toBeGreaterThan(0);

    await expect(sumButton(page)).toBeVisible();
    await sumButton(page).click();
    await expect(sheet(page)).toContainText(
      new RegExp(
        `berechnet: ${euroPattern(computed)} \\(inkl\\. Liefergebühr ${euroPattern(fee)}\\)`,
      ),
    );
    await expect(amountField(page)).toHaveValue(inputText(computed));
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);

    await setManualTotal(page, '20,00', 2000);
    await expect(changedHint(page)).toHaveText(
      new RegExp(`Gesamtpreis von Hand ${euroPattern(2000)} · berechnet ${euroPattern(computed)}`),
    );

    const created = page.waitForResponse(isCreate);
    const read = page.waitForResponse(isDetail);
    await createButton(page).click();
    expect((await created).status()).toBe(201);
    const detail: unknown = await (await read).json();
    expect(numberAt(detail, ['total_cents'])).toBe(2000);
    await expect(confirmation(page)).toContainText(amountPattern(2000));
    await expect(confirmation(page)).not.toContainText('Vorschau war');
  });

  test('gleich der berechneten Summe: keine Ausnahme, das Blatt bleibt offen mit sichtbarem Hinweis; „Abbrechen“ schließt; angelegt ohne manual_total_cents', async ({
    page,
  }) => {
    const manualPreviews: unknown[] = [];
    page.on('request', (request) => {
      if (!request.url().endsWith('/api/orders/preview')) return;
      const body: unknown = request.postDataJSON();
      if (typeof body === 'object' && body !== null && 'manual_total_cents' in body) {
        manualPreviews.push(body);
      }
    });
    await signIn(page, seed);
    const computed = await pickupWithFunghi(page);

    await sumButton(page).click();
    await amountField(page).fill(inputText(computed));
    await applyButton(page).click();

    // Sichtbar am Feld im Blatt, nicht nur in der versteckten Statusregion der Seite.
    await expect(sheet(page)).toBeVisible();
    await expect(
      sheet(page)
        .getByRole('status')
        .filter({ hasText: /entspricht der berechneten Summe/ }),
    ).toBeVisible();
    await sheet(page)
      .getByRole('button', { name: /^Abbrechen$/ })
      .click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(changedHint(page)).toHaveCount(0);
    expect(manualPreviews).toEqual([]);

    await fillPickupCustomer(page, 'Preisprobe Gleich (erfunden)', '+49 30 23125 723');
    const created = page.waitForResponse(isCreate);
    await createButton(page).click();
    const response = await created;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).not.toHaveProperty('manual_total_cents');
  });

  test('10.000,01 €: Fehlertext im Blatt am Feld, keine Anfrage mit dem Betrag', async ({
    page,
  }) => {
    const manualPreviews: unknown[] = [];
    page.on('request', (request) => {
      if (!request.url().endsWith('/api/orders/preview')) return;
      const body: unknown = request.postDataJSON();
      if (typeof body === 'object' && body !== null && 'manual_total_cents' in body) {
        manualPreviews.push(body);
      }
    });
    await signIn(page, seed);
    await pickupWithFunghi(page);

    await sumButton(page).click();
    await amountField(page).fill('10000,01');
    await applyButton(page).click();

    await expect(sheet(page)).toBeVisible();
    await expect(amountField(page)).toHaveAttribute('aria-invalid', 'true');
    const alert = sheet(page).getByRole('alert');
    await expect(alert).toBeVisible();
    const describedBy = (await amountField(page).getAttribute('aria-describedby')) ?? '';
    const alertId = await alert.getAttribute('id');
    expect(alertId).not.toBeNull();
    expect(describedBy.split(/\s+/)).toContain(alertId);
    expect(manualPreviews).toEqual([]);
  });

  test('lehnt der Server den gesetzten Betrag ab, steht der Grund im Zettel', async ({ page }) => {
    // Der Parser lässt nichts über die Grenze durch; die Ablehnung des Servers wird hier nachgestellt,
    // indem seine echte Antwort für eine Vorschau mit gesetztem Betrag zur Ablehnung umgeschrieben wird.
    await page.route(
      (url) => url.pathname === '/api/orders/preview',
      async (route) => {
        const response = await route.fetch();
        const sent: unknown = route.request().postDataJSON();
        const withManual =
          typeof sent === 'object' && sent !== null && 'manual_total_cents' in sent;
        if (!withManual) {
          await route.fulfill({ response });
          return;
        }
        const json: unknown = await response.json();
        if (typeof json !== 'object' || json === null) throw new Error('Antwort ohne Objekt');
        await route.fulfill({
          response,
          json: {
            ...json,
            verdict: { ok: false, error: 'manual_total_exceeds_limit' },
            manual_total: null,
          },
        });
      },
    );
    await signIn(page, seed);
    await pickupWithFunghi(page);

    await setManualTotal(page, '9999,99', 999_999);

    await expect(ticket(page)).toContainText(
      'Gesamtpreis von Hand über der Obergrenze für eine Bestellung.',
    );
    // Der gesetzte Preis ist nie unsichtbar: Merkmal mit „Zurücknehmen“, volles Tippziel (--target-min).
    const revert = ticket(page).getByRole('button', {
      name: /^Zurücknehmen: Gesamtpreis von Hand$/,
    });
    await expect(revert).toBeVisible();
    const box = await revert.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(52);
  });

  test('Verbindung weg bei offenem Blatt: „Übernehmen“ gesperrt mit Hinweis, kein Betrag des Servers, Escape schließt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await pickupWithFunghi(page);
    await sumButton(page).click();
    await expect(sheet(page)).toBeVisible();

    await page.context().setOffline(true);
    await expect(offlineStatus(page)).toBeVisible();

    await expect(sheet(page)).toBeVisible();
    await expect(applyButton(page)).toHaveAttribute('aria-disabled', 'true');
    const describedBy = (await applyButton(page).getAttribute('aria-describedby')) ?? '';
    expect(describedBy).not.toBe('');
    const texts = await Promise.all(
      describedBy.split(/\s+/).map((id) => page.locator(`[id="${id}"]`).textContent()),
    );
    expect(texts.join(' ')).toContain('Keine Verbindung — Betrag kann nicht geprüft werden.');
    await expect(sheet(page)).not.toContainText('berechnet');

    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await page.context().setOffline(false);
  });

  test('offline: kein Knopf, kein Blatt; der gesetzte Betrag bleibt und geht nach der Rückkehr wieder mit', async ({
    page,
  }) => {
    await signIn(page, seed);
    const computed = await pickupWithFunghi(page);
    await setManualTotal(page, '12,50', 1250);
    await expect(changedHint(page)).toBeVisible();

    await page.context().setOffline(true);
    await expect(offlineStatus(page)).toBeVisible();

    await expect(sumButton(page)).toHaveCount(0);
    await expect(sheet(page)).toHaveCount(0);
    await expect(ticket(page)).not.toContainText(/\d+,\d{2}\s*€/);

    const again = page.waitForResponse((res) => isPreviewWith(res, 1250));
    await page.context().setOffline(false);
    await expect(offlineStatus(page)).toHaveCount(0);
    expect((await again).status()).toBe(200);
    await expect(changedHint(page)).toHaveText(
      new RegExp(`Gesamtpreis von Hand ${euroPattern(1250)} · berechnet ${euroPattern(computed)}`),
    );
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße mit offenem Blatt „Gesamtpreis ändern“ (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await setManualTotal(page, '12,50', 1250);
      await expect(changedHint(page)).toBeVisible();

      // Zettel mit gesetztem Betrag.
      await expectNoAxeViolations(page);

      await sumButton(page).click();
      await expect(sheet(page)).toBeVisible();
      await expectNoAxeViolations(page);

      // Mit Fehlertext im Blatt.
      await amountField(page).fill('abc');
      await applyButton(page).click();
      await expect(sheet(page).getByRole('alert')).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  test('Tastatur: Enter öffnet, Fokus auf der Überschrift, Tab ins Feld und zu „Übernehmen“, Tab kreist, Escape schließt und der Fokus steht wieder auf der Summe', async ({
    page,
  }) => {
    await signIn(page, seed);
    // Klingelt es, steht im Blatt zuerst „1 Minute stumm“; geprüft wird hier der Weg durch das Blatt.
    await acknowledgeAll(page);
    await pickupWithFunghi(page);

    await sumButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByRole('heading')).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(amountField(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(applyButton(page)).toBeFocused();

    // Tab bleibt im Blatt: nach dem letzten Element wieder vorne.
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(
        () => document.activeElement?.closest('[role="dialog"]') !== null,
      );
      expect(inside, 'Fokus bleibt im Blatt').toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await expect(sumButton(page)).toBeFocused();
    await expect(changedHint(page)).toHaveCount(0);
  });

  test('Tastatur: Betrag tippen und mit Enter auf „Übernehmen“ setzen', async ({ page }) => {
    await signIn(page, seed);
    await pickupWithFunghi(page);

    await sumButton(page).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(amountField(page)).toBeFocused();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('11,90');
    const preview = page.waitForResponse((res) => isPreviewWith(res, 1190));
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    expect((await preview).status()).toBe(200);
    await expect(changedHint(page)).toContainText(amountPattern(1190));
  });

  test('1280 × 400 (Tastatur offen): der Summen-Knopf ist im Bild und tippbar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 755 });
    await signIn(page, seed);
    await pickupWithFunghi(page);

    await searchBox(page).focus();
    await expect(searchBox(page)).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 400 });
    // Modus „Tastatur offen“: die Leiste „Ansichten“ ist weg.
    await expect(page.getByRole('navigation', { name: 'Ansichten' })).toBeHidden();

    await expect(sumButton(page)).toBeInViewport({ ratio: 1 });
    await sumButton(page).click({ trial: true });
    await sumButton(page).click();
    await expect(sheet(page)).toBeVisible();
  });

  test('1280 × 400 (Tastatur offen), Blatt mit Fehlertext: „Übernehmen“ und „Abbrechen“ im Bild', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 755 });
    await signIn(page, seed);
    await pickupWithFunghi(page);
    await sumButton(page).click();
    await expect(sheet(page)).toBeVisible();

    await amountField(page).focus();
    await page.setViewportSize({ width: 1280, height: 400 });
    await amountField(page).fill('abc');
    await applyButton(page).click();

    await expect(sheet(page).getByRole('alert')).toBeVisible();
    await expect(applyButton(page)).toBeInViewport();
    await expect(sheet(page).getByRole('button', { name: /^Abbrechen$/ })).toBeInViewport();
  });

  test('Abholung komplett: Bestätigung mit berechnetem Betrag, Merkmal in der Zeile, im Blatt beide Beträge und „an der Kasse“ der gesetzte', async ({
    page,
  }) => {
    const name = 'Preisprobe Anzeige Abholung (erfunden)';
    await signIn(page, seed);
    const computed = await createPickupWithManualTotal(
      page,
      { name, phone: '+49 30 23125 731' },
      { text: '12,50', cents: 1250 },
    );

    await expect(confirmation(page)).toContainText(confirmationHint(computed));
    await expect(confirmation(page)).not.toContainText('Vorschau war');
    await expect(confirmation(page).getByText(/^Gesamtpreis von Hand · berechnet/)).toBeVisible();

    await toOverview(page);
    const row = overviewRow(page, 'Abholung und Mitnehmen', name);
    await expectMarkedRow(row, 1250);

    const dialog = await openOverviewSheet(row, page);
    await expect(dialog).toContainText(
      new RegExp(
        `Zwischensumme\\s*${euroPattern(computed)}\\s*Berechnet\\s*${euroPattern(computed)}\\s*Gesamtpreis von Hand\\s*${euroPattern(1250)}`,
      ),
    );
    await expect(dialog.getByText('Summe', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText(/flovu kassiert nicht/)).toContainText(
      new RegExp(`flovu kassiert nicht: ${euroPattern(1250)} an der Kasse des Restaurants`),
    );
  });

  test('Lieferung komplett: dasselbe Blatt mit der Zeile Liefergebühr, ohne Hinweis auf die Kasse', async ({
    page,
  }) => {
    const name = 'Preisprobe Anzeige Lieferung (erfunden)';
    await signIn(page, seed);
    const { computed, fee } = await createDeliveryWithManualTotal(
      page,
      { name, phone: '+49 30 23125 732' },
      { text: '20,00', cents: 2000 },
    );

    await expect(confirmation(page)).toContainText(confirmationHint(computed));
    await expect(confirmation(page)).not.toContainText('Vorschau war');

    await toOverview(page);
    const row = overviewRow(page, 'Lieferungen', name);
    await expectMarkedRow(row, 2000);

    const dialog = await openOverviewSheet(row, page);
    await expect(dialog).toContainText(
      new RegExp(
        `Zwischensumme\\s*${euroPattern(computed - fee)}\\s*Liefergebühr [^€]*?${euroPattern(fee)}\\s*Berechnet\\s*${euroPattern(computed)}\\s*Gesamtpreis von Hand\\s*${euroPattern(2000)}`,
      ),
    );
    await expect(dialog.getByText('Summe', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText(/flovu kassiert nicht/)).toHaveCount(0);
  });

  test('Heute: Zeile mit Merkmal, Blatt mit beiden Beträgen, Verlauf mit Merkmal und ohne Betrag', async ({
    page,
  }) => {
    const name = 'Preisprobe Anzeige Heute (erfunden)';
    await signIn(page, seed);
    const computed = await createPickupWithManualTotal(
      page,
      { name, phone: '+49 30 23125 733' },
      { text: '12,50', cents: 1250 },
    );
    await toOverview(page);
    await openToday(page);

    const row = todayRow(page, name);
    await expectMarkedRow(row, 1250);

    await row.getByText(name).click();
    const dialog = page.getByRole('dialog', { name: /^Bestellung / });
    const history = dialog.getByRole('region', { name: 'Verlauf' });
    await expect(history.getByRole('listitem').first()).toBeVisible();
    await expect(dialog).toContainText(
      new RegExp(
        `Berechnet\\s*${euroPattern(computed)}\\s*Gesamtpreis von Hand\\s*${euroPattern(1250)}`,
      ),
    );
    await expect(history).toContainText('Angelegt von Hand · Gesamtpreis von Hand');
    await expect(history).not.toContainText(ANY_AMOUNT);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße auf Bestätigung, Übersicht mit Merkmal und Detail-Blatt (${colorScheme})`, async ({
      page,
    }) => {
      const name = `Preisprobe Axe ${colorScheme} (erfunden)`;
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      const computed = await createPickupWithManualTotal(
        page,
        { name, phone: colorScheme === 'light' ? '+49 30 23125 734' : '+49 30 23125 735' },
        { text: '12,50', cents: 1250 },
      );

      await expect(confirmation(page)).toContainText(confirmationHint(computed));
      await expectNoAxeViolations(page);

      await toOverview(page);
      const row = overviewRow(page, 'Abholung und Mitnehmen', name);
      await expect(row.getByText(MARK)).toBeVisible();
      await expectNoAxeViolations(page);

      const dialog = await openOverviewSheet(row, page);
      await expect(dialog.getByText('Gesamtpreis von Hand', { exact: true })).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  for (const { width, height, phone } of [
    { width: 320, height: 568, phone: '+49 30 23125 738' },
    { width: 360, height: 740, phone: '+49 30 23125 736' },
    { width: 1280, height: 800, phone: '+49 30 23125 737' },
  ]) {
    test(`${width} × ${height}: die Zeile mit Merkmal läuft in Übersicht und auf „Heute“ nicht seitlich über`, async ({
      page,
    }) => {
      const name = `Preisprobe Breite ${width} (erfunden)`;
      await signIn(page, seed);
      // Der größte erlaubte Betrag ist die breiteste Zeile, die es geben kann.
      await createPickupWithManualTotal(page, { name, phone }, { text: '9999,99', cents: 999_999 });
      await toOverview(page);
      await page.setViewportSize({ width, height });

      await expectRowFits(page, overviewRow(page, 'Abholung und Mitnehmen', name), width);

      await openToday(page);
      await expectRowFits(page, todayRow(page, name), width);
    });
  }
});
