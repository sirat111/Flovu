import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Response } from '@playwright/test';
import {
  collapseExtras,
  expandExtras,
  extrasCollapse,
  extrasSearch,
  extrasToggle,
} from './extras-liste.js';

// Ende-zu-Ende der Artikelsuche und des Positionsblatts auf „Neue Bestellung“ (Prototyp
// annahme-bestellung) im echten Browser gegen den echten Server mit Seed-Daten: „23“ ins Suchfeld
// „Artikel · Nummer oder Name“ tippen, der Server sucht (`POST /api/menu/search`, Begriff nur im Body),
// „groß“ aus den Treffern aufnehmen, die Position antippen und im Blatt „extra Käse“ wählen. Die Summe
// kommt jedes Mal aus der Antwort der Vorschau und ändert sich mit dem Extra. Angelegt enthält die
// Bestellung Extra und Positionsnotiz (`GET /api/orders/:id`). Dazu axe hell/dunkel mit Treffern und mit
// offenem Blatt, 360 px und Kontrastdesign. Geraete-Code und PIN kommen aus der Seed-Ausgabe. Keine
// festen Wartezeiten. Namen, Rufnummern und Notizen erfunden.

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

async function openNewOrder(page: Page, typeLabel: 'Abholung' | 'Mitnehmen'): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: new RegExp(typeLabel) }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function searchBox(page: Page): Locator {
  return page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
}

function hits(page: Page): Locator {
  return page.getByRole('list', { name: 'Treffer' });
}

const FUNGHI_LARGE = /^23 Pizza Funghi \(erfunden\), groß /;
const CHEESE = 'extra Käse';

function isPath(res: Response, path: string, method: string): boolean {
  return new URL(res.url()).pathname === path && res.request().method() === method;
}

// „23“ ins Suchfeld; wartet auf die Antwort der Suche und gibt sie zurück.
async function search(page: Page, query: string): Promise<Response> {
  const answered = page.waitForResponse((res) => isPath(res, '/api/menu/search', 'POST'));
  await searchBox(page).fill(query);
  const response = await answered;
  await expect(hits(page)).toBeVisible();
  return response;
}

// Liest die Summe aus der Antwort der Vorschau (nur `quote.charge.computed_total_cents`).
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

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function amountPattern(cents: number): RegExp {
  const text = EURO.format(cents / 100).replace(/\s/g, ' ');
  return new RegExp(text.replace(/[.]/g, '\\.').replace(' ', '\\s*'));
}

function sentItems(res: Response): unknown {
  const body: unknown = res.request().postDataJSON();
  if (typeof body !== 'object' || body === null || !('items' in body)) {
    throw new Error('Anfrage ohne Positionen');
  }
  return body.items;
}

function extraBox(page: Page, name: string): Locator {
  return page.getByRole('dialog').getByRole('checkbox', {
    name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`),
  });
}

// Ein Extra im Blatt anhaken: das Kästchen, dessen Name mit dem Namen beginnt.
async function chooseExtra(page: Page, name: string): Promise<void> {
  await extraBox(page, name).click();
}

// Aus den Treffern „23 groß“ aufnehmen; wartet auf die Vorschau und gibt deren Summe zurück.
async function addLargeFromHits(page: Page): Promise<number> {
  const preview = page.waitForResponse((res) => isPath(res, '/api/orders/preview', 'POST'));
  await hits(page).getByRole('button', { name: FUNGHI_LARGE }).click();
  const response = await preview;
  expect(response.status()).toBe(200);
  const total = totalCentsOf(await response.json());
  await expect(ticket(page)).toContainText(amountPattern(total));
  return total;
}

async function openPosition(page: Page): Promise<void> {
  await ticket(page)
    .getByRole('button', { name: /: Extras und Notiz$/ })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

// Extra wählen; wartet auf die Vorschau, deren Positionen das Extra tragen, und gibt die Summe zurück.
async function chooseExtraAndWait(page: Page, name: string): Promise<number> {
  const preview = page.waitForResponse(
    (res) =>
      isPath(res, '/api/orders/preview', 'POST') &&
      JSON.stringify(res.request().postDataJSON()).includes('option_ids'),
  );
  await chooseExtra(page, name);
  const response = await preview;
  expect(response.status()).toBe(200);
  return totalCentsOf(await response.json());
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

const TARGET_MIN = 52;
const TARGET_COMPACT = 44;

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

test.describe('Annahme · Suche und Extras', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('„23“ tippen, groß wählen, Extra wählen: die Summe kommt vom Server und ändert sich mit dem Extra', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    const searched = await search(page, '23');
    expect(searched.status()).toBe(200);
    expect(searched.request().postDataJSON()).toEqual({ query: '23' });
    expect(new URL(searched.url()).search).toBe('');
    await expect(hits(page).getByRole('listitem').first()).toContainText('Pizza Funghi (erfunden)');

    const plain = await addLargeFromHits(page);
    await expect(searchBox(page)).toBeFocused();

    await openPosition(page);
    await expandExtras(page.getByRole('dialog'));
    const withCheese = await chooseExtraAndWait(page, CHEESE);
    await page.getByRole('dialog').getByRole('button', { name: 'Fertig' }).click();

    expect(withCheese).toBeGreaterThan(plain);
    await expect(ticket(page)).toContainText(amountPattern(withCheese));
    await expect(ticket(page)).toContainText(`+ ${CHEESE}`);
    await expect(page).toHaveURL(/\/neu$/);
  });

  test('mit Extra und Notiz angelegt: die Bestellung enthält beides', async ({ page }) => {
    const note = 'Rand knusprig (erfunden)';
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await search(page, '23');
    await addLargeFromHits(page);
    await openPosition(page);
    await expandExtras(page.getByRole('dialog'));
    await chooseExtraAndWait(page, CHEESE);
    await page
      .getByRole('dialog')
      .getByRole('textbox', { name: /^Notiz/ })
      .fill(note);
    await page.getByRole('dialog').getByRole('button', { name: 'Fertig' }).click();

    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 811');
    await page.getByRole('button', { name: /^Weiter: Kunde$/ }).click();
    await page.getByRole('textbox', { name: /^Name/ }).fill('Extraprobe Eins (erfunden)');

    const created = page.waitForResponse((res) => isPath(res, '/api/orders', 'POST'));
    const read = page.waitForResponse(
      (res) =>
        /^\/api\/orders\/[0-9a-f-]{36}$/.test(new URL(res.url()).pathname) &&
        res.request().method() === 'GET',
    );
    await page.getByRole('button', { name: 'Bestellung anlegen' }).click();

    const createResponse = await created;
    expect(createResponse.status()).toBe(201);
    const items = sentItems(createResponse);
    expect(items).toEqual([
      expect.objectContaining({ quantity: 1, option_ids: [expect.any(String)], note }),
    ]);

    const detail = await read;
    expect(detail.status()).toBe(200);
    expect(await detail.json()).toMatchObject({
      positions: [
        {
          item_number: '23',
          variant_name: 'groß',
          options: [expect.objectContaining({ name: CHEESE })],
          note,
        },
      ],
    });
  });

  test('der Suchbegriff steht nur im Body: nicht in Adressen, Konsole oder Browser-Speicher', async ({
    page,
  }) => {
    const query = 'Fung';
    const consoleTexts: string[] = [];
    const urls: string[] = [];
    page.on('console', (message) => consoleTexts.push(message.text()));
    page.on('request', (request) => urls.push(request.url()));
    page.on('framenavigated', (frame) => urls.push(frame.url()));

    await signIn(page, seed);
    await openNewOrder(page, 'Mitnehmen');
    const searched = await search(page, query);
    expect(searched.request().postDataJSON()).toEqual({ query });
    await hits(page)
      .getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), klein / })
      .click();
    await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);

    expect(urls.filter((url) => url.includes(query))).toEqual([]);
    expect(consoleTexts.filter((text) => text.includes(query))).toEqual([]);
    const stored = await page.evaluate(() =>
      JSON.stringify([{ ...window.localStorage }, { ...window.sessionStorage }]),
    );
    expect(stored).not.toContain(query);
  });

  test('„momentan aus“ in den Treffern: sichtbar mit Grund, nicht wählbar', async ({ page }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await search(page, '24');

    const row = hits(page)
      .getByRole('listitem')
      .filter({ hasText: 'Pizza Tagesangebot (erfunden)' });
    await expect(row).toContainText('momentan aus');
    const large = row.getByRole('button', { name: /, groß / });
    await expect(large).toHaveAttribute('aria-disabled', 'true');
    await large.click({ force: true });

    await expect(row.getByText(/ist momentan aus\. Eine Alternative anbieten\./)).toBeVisible();
    await expect(ticket(page)).toContainText('Noch leer');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse mit Treffern und mit offenem Positionsblatt (${colorScheme})`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await openNewOrder(page, 'Abholung');

      await search(page, '2');
      await expectNoAxeViolations(page);

      await addLargeFromHits(page);
      await openPosition(page);
      await expandExtras(page.getByRole('dialog'));
      await chooseExtraAndWait(page, CHEESE);
      await expect(extraBox(page, CHEESE)).toHaveAttribute('aria-checked', 'true');
      await extrasSearch(page.getByRole('dialog')).fill('k');
      await expectNoAxeViolations(page);

      await collapseExtras(page.getByRole('dialog'));
      await expectNoAxeViolations(page);
    });
  }

  test('schmal (360 px): kein waagerechtes Scrollen mit Treffern und Blatt, Tippziele groß genug', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    await search(page, '2');
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit Treffern' })
      .toBe(true);
    await expectTallEnough(
      hits(page).getByRole('button'),
      'Größen in den Treffern',
      TARGET_COMPACT,
    );
    expect((await searchBox(page).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(TARGET_MIN);
    await expectTallEnough(
      page.getByRole('button', { name: 'Suche leeren' }),
      'Suche leeren',
      TARGET_MIN,
    );

    await addLargeFromHits(page);
    await openPosition(page);
    const dialog = page.getByRole('dialog');
    const closed = await extrasToggle(dialog).boundingBox();
    if (closed === null) throw new Error('Knopf der Extras nicht sichtbar');
    expect(closed.height, 'Knopf der Extras hoch >= 52 px').toBeGreaterThanOrEqual(TARGET_MIN);
    await expandExtras(dialog);

    // Aufgeklappt steht das Suchfeld genau an der Stelle des Knopfs, gleich hoch und gleich breit.
    const field = extrasSearch(dialog);
    const open = await field.boundingBox();
    if (open === null) throw new Error('Suchfeld der Extras nicht sichtbar');
    expect(Math.round(open.height)).toBe(Math.round(closed.height));
    expect(Math.round(open.x)).toBe(Math.round(closed.x));
    expect(Math.round(open.width)).toBe(Math.round(closed.width));
    await expectTallEnough(extrasCollapse(dialog), 'Extras zuklappen', TARGET_COMPACT);
    await field.fill('k');
    const clear = dialog.getByRole('button', { name: 'Suche leeren' });
    await expectTallEnough(clear, 'Suche leeren im Feld der Extras', TARGET_COMPACT);
    // Beide Knöpfe liegen im Feld nebeneinander, und der Text läuft nicht unter sie.
    const [clearBox, collapseBox, textEnd] = await Promise.all([
      clear.boundingBox(),
      extrasCollapse(dialog).boundingBox(),
      field.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.right - parseFloat(getComputedStyle(el).paddingRight);
      }),
    ]);
    if (clearBox === null || collapseBox === null) throw new Error('Knöpfe im Feld nicht sichtbar');
    expect(clearBox.x + clearBox.width).toBeLessThanOrEqual(collapseBox.x + 1);
    expect(textEnd).toBeLessThanOrEqual(clearBox.x + 1);
    expect(collapseBox.x + collapseBox.width).toBeLessThanOrEqual(open.x + open.width);
    await clear.click();
    await expect(field).toHaveValue('');

    await chooseExtraAndWait(page, CHEESE);
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit Blatt' })
      .toBe(true);
    await expectTallEnough(dialog.getByRole('button', { name: 'Fertig' }), 'Fertig', TARGET_MIN);
    await expectTallEnough(dialog.getByRole('checkbox'), 'Kästchen der Extras', TARGET_COMPACT);

    // Zu: Tippziel wie ein Feld, eine lange Wahl endet mit Auslassung statt zu verbreitern.
    await collapseExtras(dialog);
    const toggle = extrasToggle(dialog);
    await expectTallEnough(toggle, 'Knopf der Extras', TARGET_MIN);
    expect(
      await toggle.evaluate((el) => {
        const style = getComputedStyle(el);
        return [style.textOverflow, style.whiteSpace, style.overflowX];
      }),
    ).toEqual(['ellipsis', 'nowrap', 'hidden']);
    await expect
      .poll(() => noHScroll(page), {
        message: 'kein waagerechtes Scrollen mit zugeklappten Extras',
      })
      .toBe(true);
  });

  test('Kontrastdesign (forced-colors): Suchfeld mit sichtbarem Fokus, Blatt ohne Verstoesse', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    await search(page, '23');
    await page.getByRole('heading', { level: 1, name: 'Neue Bestellung' }).focus();
    // Der Feldrand trägt im Kontrastdesign die Systemfarbe des Textes (ohne Fokus gemessen: mit Fokus
    // zeichnet der Browser ihn in der Hervorhebungsfarbe).
    const border = await searchBox(page).evaluate((el) => {
      const style = getComputedStyle(el);
      return { color: style.borderTopColor, text: style.color, style: style.borderTopStyle };
    });
    expect(border.style).toBe('solid');
    expect(border.color).toBe(border.text);
    await searchBox(page).focus();
    expect(await searchBox(page).evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe(
      'none',
    );

    await expectNoAxeViolations(page);

    await addLargeFromHits(page);
    await openPosition(page);
    await expandExtras(page.getByRole('dialog'));
    await chooseExtraAndWait(page, CHEESE);
    const dialog = page.getByRole('dialog');
    expect(await dialog.evaluate((el) => getComputedStyle(el).borderLeftStyle)).toBe('solid');
    // Das Feld der Extras trägt offen wie zu einen durchgehenden Rand (Farben prüft zoom-kontrast).
    const frame = (el: Element) => {
      const style = getComputedStyle(el);
      return style.borderTopStyle === 'solid' && parseFloat(style.borderTopWidth) > 0;
    };
    expect(await extrasSearch(dialog).evaluate(frame)).toBe(true);
    await expectNoAxeViolations(page);

    await collapseExtras(dialog);
    expect(await extrasToggle(dialog).evaluate(frame)).toBe(true);
    await expectNoAxeViolations(page);
  });
});
