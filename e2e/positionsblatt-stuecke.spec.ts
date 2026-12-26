import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type Cookie,
  type Locator,
  type Page,
  type Request,
  type Response,
} from '@playwright/test';
import { expandExtras, extrasCollapse, extrasSearch, extrasToggle } from './extras-liste.js';

// Stücke im Positionsblatt im echten Browser gegen den echten Server: Das Blatt zieht alle Positionen eines
// Gerichts als einzelne Stücke zusammen, jedes Stück bekommt eigene Größe, Extras und Notiz, und beim
// Schließen werden gleiche Stücke wieder zu einer Position. Beträge kommen aus der Antwort des Servers.
// Öffnen und Schließen ohne Änderung fragen nicht neu; pro offenem Blatt steht genau ein Eintrag im Verlauf.
// Bei den Maßen des Tablets scrollt die Stückliste mit dem Inhalt, Preiszeile und Knöpfe stehen fest. Der
// Service Worker ist gesperrt, damit er `page.route` nicht umgeht. Geräte-Code und PIN kommen aus der
// Seed-Ausgabe. Keine festen Wartezeiten. Rufnummern erfunden.

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const PRICE_OFFLINE = 'Preis ohne Verbindung nicht verfügbar. Keinen Betrag nennen.';
const EURO_SIGN = /€/;

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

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
  if (codeLine === undefined) throw new Error('Geräte-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');

  return { deviceCode: codeLine.trim(), person };
}

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Sitzung des ersten Anmeldens dieser Datei: jedes neue Anmelden liefe in die Anmelde-Drossel des Servers
// (ADR 0036), um die es hier nicht geht.
let sessionCookies: Cookie[] | undefined;

async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    return;
  }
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
  sessionCookies = await page.context().cookies();
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function arrayAt(value: unknown, key: string): readonly unknown[] {
  if (!isRecord(value)) throw new Error(`kein Objekt für ${key}`);
  const found = value[key];
  if (!Array.isArray(found)) throw new Error(`keine Liste unter ${key}`);
  const list: readonly unknown[] = found;
  return list;
}

function numberAt(value: unknown, path: readonly string[]): number {
  let at = value;
  for (const key of path) {
    if (!isRecord(at)) throw new Error(`kein Objekt für ${key}`);
    at = at[key];
  }
  if (typeof at !== 'number') throw new Error(`keine Zahl unter ${path.join('.')}`);
  return at;
}

function isPreview(request: Request): boolean {
  return new URL(request.url()).pathname === '/api/orders/preview' && request.method() === 'POST';
}

interface QuoteAmounts {
  readonly lines: readonly number[];
  // Preis eines Stücks je Zeile.
  readonly pieces: readonly number[];
  // Summe des ersten Gerichts.
  readonly itemTotal: number;
  readonly total: number;
}

async function amountsOf(response: Response): Promise<QuoteAmounts> {
  expect(response.status()).toBe(200);
  const answer: unknown = await response.json();
  if (!isRecord(answer) || !isRecord(answer.quote)) throw new Error('Vorschau-Antwort ohne quote');
  const [firstItem] = arrayAt(answer.quote.goods, 'item_totals');
  return {
    lines: arrayAt(answer.quote.goods, 'lines').map((line) => numberAt(line, ['line_total_cents'])),
    pieces: arrayAt(answer.quote.goods, 'lines').map((line) =>
      numberAt(line, ['piece_total_cents']),
    ),
    itemTotal: numberAt(firstItem, ['total_cents']),
    total: numberAt(answer, ['quote', 'charge', 'computed_total_cents']),
  };
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function amountPattern(cents: number): RegExp {
  const text = EURO.format(cents / 100).replace(/\s/g, ' ');
  return new RegExp(text.replace(/[.]/g, '\\.').replace(' ', '\\s*'));
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function ticketRows(page: Page): Locator {
  return ticket(page).locator('.cart__line');
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

function priceLine(page: Page): Locator {
  return sheet(page).locator('.pos__price');
}

function pieceList(page: Page): Locator {
  return sheet(page).locator('.pieces');
}

function piece(page: Page, n: number): Locator {
  return sheet(page)
    .locator('.piece-row .piece')
    .nth(n - 1);
}

function allPieces(page: Page): Locator {
  return sheet(page).getByRole('button', { name: /^Alle alle \d+ gleich ändern$/ });
}

function sizeChip(page: Page, name: string): Locator {
  return sheet(page)
    .getByRole('group', { name: 'Größe' })
    .getByRole('button', { name: new RegExp(`^${name}\\s`) });
}

function done(page: Page): Locator {
  return sheet(page).getByRole('button', { name: 'Fertig' });
}

function noteBox(page: Page): Locator {
  return sheet(page).getByRole('textbox', { name: /^Notiz/ });
}

function historyLength(page: Page): Promise<number> {
  return page.evaluate(() => window.history.length);
}

// Nach dem Öffnen und nach jedem Stückwechsel sind die Extras zu: erst aufklappen, dann anhaken.
async function chooseExtra(page: Page, name: string): Promise<void> {
  await expandExtras(sheet(page));
  const box = sheet(page).getByRole('checkbox', { name: new RegExp(`^${name}`) });
  await box.click();
  await expect(box).toHaveAttribute('aria-checked', 'true');
}

// Abholung, Artikel 23 groß `quantity`-mal, die Summe steht; das Blatt ist noch zu.
async function ticketWithFunghi(page: Page, quantity: number): Promise<QuoteAmounts> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Abholung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  const large = page
    .getByRole('tabpanel')
    .getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / });
  for (let n = 1; n < quantity; n += 1) await large.click();
  // Die Antwort zur letzten Menge: Die Tipp-Pause fasst schnelles Tippen zusammen.
  const answered = page.waitForResponse((res) => {
    if (!isPreview(res.request())) return false;
    const [first] = arrayAt(res.request().postDataJSON(), 'items');
    return isRecord(first) && first.quantity === quantity;
  });
  await large.click();
  const amounts = await amountsOf(await answered);
  await expect(ticket(page)).toContainText(amountPattern(amounts.total));
  return amounts;
}

async function openFirstLine(page: Page): Promise<void> {
  // Taste statt Tipp: Der nächste Tipp trifft sofort das Blatt (Tipp-Schutz).
  await ticket(page)
    .getByRole('button', { name: /: Extras und Notiz$/ })
    .first()
    .press('Enter');
  await expect(sheet(page)).toBeVisible();
}

// Fünf Stücke, zwei davon mit Extras, das Blatt offen und die Beträge vom Server da.
async function fivePieces(page: Page): Promise<void> {
  await signIn(page, seed);
  await ticketWithFunghi(page, 5);
  await openFirstLine(page);
  await chooseExtra(page, 'extra Käse');
  await piece(page, 2).click();
  await chooseExtra(page, 'Zwiebeln');
  await expect(priceLine(page).locator('b')).toBeVisible();
}

async function expectHittable(page: Page, target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  if (box === null) throw new Error(`${label}: nicht sichtbar`);
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('kein Fenster');
  expect(box.y, `${label}: oben im Bild`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${label}: unten im Bild`).toBeLessThanOrEqual(viewport.height);
  const hit = await target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return top !== null && (top === element || element.contains(top));
  });
  expect(hit, `${label}: nicht verdeckt`).toBe(true);
}

// Ein Element samt Fokus-Umriss (3 px Linie, 3 px Abstand) liegt ganz über dem festen Bereich.
async function expectAboveFixedArea(page: Page, target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  const fixed = await sheet(page).locator('.sheet__actions').boundingBox();
  if (box === null || fixed === null) throw new Error(`${label}: nicht sichtbar`);
  expect(box.y, `${label}: oben im Bild`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height + 6, `${label}: über dem festen Bereich`).toBeLessThanOrEqual(fixed.y);
}

async function expectFixedArea(page: Page, removeName: string): Promise<void> {
  await expectHittable(page, priceLine(page).locator('b'), 'Betrag');
  await expectHittable(page, done(page), 'Fertig');
  await expectHittable(page, sheet(page).getByRole('button', { name: removeName }), removeName);
}

let seed: SeedData;

test.beforeAll(() => {
  seed = seedAndRead();
});

test.describe('Annahme · Positionsblatt: Stücke', () => {
  test('„23 groß, 2 Stück“: ein Stück klein, beim anderen ein Extra, dann wieder gleich', async ({
    page,
  }) => {
    await signIn(page, seed);
    await ticketWithFunghi(page, 2);
    await expect(ticketRows(page)).toHaveCount(1);

    await openFirstLine(page);
    await expect(sheet(page).getByRole('heading', { name: 'Stücke (2)' })).toBeVisible();

    await sizeChip(page, 'klein').click();
    await expect(piece(page, 1)).toContainText('klein · normal');
    await piece(page, 2).click();
    await expect(sheet(page).locator('.pos__for')).toHaveText('Änderungen gelten für Stück 2.');

    const answered = page.waitForResponse((res) => {
      if (!isPreview(res.request())) return false;
      return arrayAt(res.request().postDataJSON(), 'items').some(
        (item) => isRecord(item) && Array.isArray(item.option_ids) && item.option_ids.length === 1,
      );
    });
    await chooseExtra(page, 'extra Käse');
    const split = await amountsOf(await answered);
    expect(split.lines).toHaveLength(2);
    const [smallTotal, largeTotal] = split.lines;
    if (smallTotal === undefined || largeTotal === undefined) throw new Error('zwei Zeilen');
    expect(smallTotal).not.toBe(largeTotal);

    // Je Stück und in der Preiszeile die Beträge des Servers.
    await expect(piece(page, 1).locator('.piece__sum')).toHaveText(amountPattern(smallTotal));
    await expect(piece(page, 2).locator('.piece__sum')).toHaveText(amountPattern(largeTotal));
    await expect(priceLine(page)).toContainText(amountPattern(split.itemTotal));
    await expect(priceLine(page)).toContainText('2 Stück');

    await done(page).click();
    await expect(sheet(page)).toBeHidden();
    await expect(ticketRows(page)).toHaveCount(2);
    await expect(ticketRows(page).nth(0)).toContainText(amountPattern(smallTotal));
    await expect(ticketRows(page).nth(1)).toContainText(amountPattern(largeTotal));
    await expect(ticket(page)).toContainText(amountPattern(split.total));

    await openFirstLine(page);
    await expect(sheet(page).getByRole('heading', { name: 'Stücke (2)' })).toBeVisible();
    await sizeChip(page, 'groß').click();
    await piece(page, 2).click();
    const together = page.waitForResponse((res) => {
      if (!isPreview(res.request())) return false;
      const items = arrayAt(res.request().postDataJSON(), 'items');
      const [first] = items;
      return items.length === 1 && isRecord(first) && first.quantity === 2;
    });
    await expandExtras(sheet(page));
    const cheese = sheet(page).getByRole('checkbox', { name: /^extra Käse/ });
    await cheese.click();
    await expect(cheese).toHaveAttribute('aria-checked', 'false');
    const merged = await amountsOf(await together);

    await done(page).click();
    await expect(sheet(page)).toBeHidden();
    await expect(ticketRows(page)).toHaveCount(1);
    await expect(ticketRows(page).first().locator('.qty__n')).toHaveText('2');
    await expect(ticket(page)).toContainText(amountPattern(merged.total));
  });

  test('je Stück der Preis eines Stücks vom Server, auch wenn die Zeile mehrere trägt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await ticketWithFunghi(page, 3);
    await openFirstLine(page);

    const answered = page.waitForResponse((res) => {
      if (!isPreview(res.request())) return false;
      return arrayAt(res.request().postDataJSON(), 'items').length === 2;
    });
    await chooseExtra(page, 'extra Käse');
    const { lines, pieces, itemTotal } = await amountsOf(await answered);

    const [withExtra, plain] = pieces;
    const [, plainLine] = lines;
    if (withExtra === undefined || plain === undefined || plainLine === undefined) {
      throw new Error('zwei Zeilen');
    }
    expect(plainLine).toBe(plain * 2);
    expect(withExtra).toBeGreaterThan(plain);
    await expect(piece(page, 1).locator('.piece__sum')).toHaveText(amountPattern(withExtra));
    await expect(piece(page, 2).locator('.piece__sum')).toHaveText(amountPattern(plain));
    await expect(piece(page, 3).locator('.piece__sum')).toHaveText(amountPattern(plain));
    await expect(priceLine(page)).toContainText('3 Stück');
    await expect(priceLine(page)).toContainText(amountPattern(itemTotal));
  });

  test('die Ansage nennt bei „Alle“ den vollen Satz mit der Warnung, nie einen Betrag', async ({
    page,
  }) => {
    await signIn(page, seed);
    await ticketWithFunghi(page, 2);
    await openFirstLine(page);
    await sizeChip(page, 'klein').click();
    await expect(piece(page, 1)).toContainText('klein · normal');

    await allPieces(page).click();

    const sentence = 'Änderungen gelten für alle 2 Stück, auch wenn sie bisher verschieden sind.';
    await expect(page.getByRole('status').filter({ hasText: sentence })).toHaveCount(1);
    for (const region of await page.getByRole('status').all()) {
      await expect(region).not.toContainText(EURO_SIGN);
    }
  });

  test('Öffnen und Schließen ohne Änderung: keine Anfrage, Zettel und Summe bleiben stehen', async ({
    page,
  }) => {
    await signIn(page, seed);
    const before = await ticketWithFunghi(page, 3);
    const previews: Request[] = [];
    page.on('request', (request) => {
      if (isPreview(request)) previews.push(request);
    });
    const rows = await ticketRows(page).allInnerTexts();
    const foot = await ticket(page).locator('.ticket__foot').textContent();
    if (foot === null) throw new Error('Fuß des Zettels ohne Inhalt');

    await openFirstLine(page);
    await expect(ticket(page).locator('.ticket__foot')).toHaveText(foot);
    await expect(priceLine(page)).toContainText(amountPattern(before.total));
    await piece(page, 2).click();
    await allPieces(page).click();
    await done(page).click();
    await expect(sheet(page)).toBeHidden();

    expect(await ticketRows(page).allInnerTexts()).toEqual(rows);
    await expect(ticket(page).locator('.ticket__foot')).toHaveText(foot);

    // Eine Anfrage ginge nach der Tipp-Pause hinaus: Sie wird sichtbar, sobald die nächste Änderung fragt.
    const next = page.waitForResponse((res) => isPreview(res.request()));
    await ticket(page)
      .getByRole('button', { name: /Eins mehr/ })
      .click();
    await next;
    expect(previews).toHaveLength(1);
  });

  test('„Alle“ ändert jedes Stück; der Satz nennt den Unterschied', async ({ page }) => {
    await signIn(page, seed);
    await ticketWithFunghi(page, 2);
    await openFirstLine(page);
    await sizeChip(page, 'klein').click();
    await expect(piece(page, 1)).toContainText('klein · normal');

    await allPieces(page).click();
    await expect(sheet(page).locator('.pos__for')).toHaveText(
      'Änderungen gelten für alle 2 Stück, auch wenn sie bisher verschieden sind.',
    );
    await sizeChip(page, 'groß').click();

    await expect(sheet(page).locator('.pos__for')).toHaveText(
      'Änderungen gelten für alle 2 Stück.',
    );
    await expect(piece(page, 1)).toContainText('groß · normal');
    await expect(piece(page, 2)).toContainText('groß · normal');
    await expect(sizeChip(page, 'groß')).toBeFocused();
  });

  test('Fokus: beim Öffnen auf dem Stück, nach „Noch ein Stück“ auf dem neuen, nach dem Entfernen auf dem gewählten', async ({
    page,
  }) => {
    await signIn(page, seed);
    await ticketWithFunghi(page, 2);
    await openFirstLine(page);
    await expect(piece(page, 1)).toBeFocused();

    await sheet(page).getByRole('button', { name: 'Noch ein Stück' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Stücke (3)' })).toBeVisible();
    await expect(piece(page, 3)).toBeFocused();
    await expect(piece(page, 3)).toHaveAttribute('aria-pressed', 'true');

    await sheet(page).getByRole('button', { name: 'Stück 3 entfernen' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Stücke (2)' })).toBeVisible();
    await expect(piece(page, 1)).toBeFocused();
  });

  test('der Cursor der Notiz bleibt stehen, auch wenn die Beschreibung auf „mit Notiz“ wechselt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await ticketWithFunghi(page, 2);
    await openFirstLine(page);
    const note = noteBox(page);

    await note.click();
    await page.keyboard.type('abc');
    await expect(piece(page, 1)).toContainText('mit Notiz');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('X');

    await expect(note).toHaveValue('aXbc');
    await expect(note).toBeFocused();
    await expect(pieceList(page)).not.toContainText('aXbc');
  });

  test('Zurück-Taste: Stückwahl und „Alle“ ändern den Verlauf nicht, Zurück schließt und bündelt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await ticketWithFunghi(page, 2);
    const closedEntries = await historyLength(page);
    await openFirstLine(page);
    const openEntries = await historyLength(page);
    expect(openEntries).toBe(closedEntries + 1);

    await piece(page, 2).click();
    await allPieces(page).click();
    await piece(page, 1).click();
    await sizeChip(page, 'klein').click();
    await sheet(page).getByRole('button', { name: 'Noch ein Stück' }).click();
    await sheet(page).getByRole('button', { name: 'Stück 3 entfernen' }).click();
    await piece(page, 1).click();
    await sizeChip(page, 'groß').click();
    await expect(piece(page, 1)).toContainText('groß · normal');
    expect(await historyLength(page)).toBe(openEntries);

    await page.goBack();

    await expect(sheet(page)).toBeHidden();
    await expect(page).toHaveURL(/\/neu$/);
    await expect(ticketRows(page)).toHaveCount(1);
    await expect(ticketRows(page).first().locator('.qty__n')).toHaveText('2');
  });

  test('offline steht kein Stückpreis und kein Teil-Betrag da', async ({ page, context }) => {
    await signIn(page, seed);
    await ticketWithFunghi(page, 2);
    await openFirstLine(page);
    await expect(priceLine(page).locator('b')).toBeVisible();

    await context.setOffline(true);

    await expect(priceLine(page)).toHaveText(`2 Stück${PRICE_OFFLINE}`);
    await expect(pieceList(page)).not.toContainText(EURO_SIGN);
    await context.setOffline(false);
  });

  test.describe('mit Touch', () => {
    test.use({ hasTouch: true });

    test('ein Tipp wählt ein Stück und entfernt eines; das Blatt bleibt und der Fokus folgt', async ({
      page,
    }) => {
      await signIn(page, seed);
      await ticketWithFunghi(page, 3);
      await openFirstLine(page);

      await piece(page, 2).tap();
      await expect(piece(page, 2)).toHaveAttribute('aria-pressed', 'true');
      await expect(piece(page, 2)).toBeFocused();

      await sheet(page).getByRole('button', { name: 'Stück 2 entfernen' }).tap();
      await expect(sheet(page).getByRole('heading', { name: 'Stücke (2)' })).toBeVisible();
      await expect(piece(page, 1)).toBeFocused();
    });

    test('ein Tipp klappt die Extras auf, der Fokus steht im Suchfeld', async ({ page }) => {
      await signIn(page, seed);
      await ticketWithFunghi(page, 1);
      await openFirstLine(page);

      await extrasToggle(sheet(page)).tap();
      await expect(extrasCollapse(sheet(page))).toHaveAttribute('aria-expanded', 'true');
      await expect(extrasSearch(sheet(page))).toBeFocused();
    });
  });

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 1280, height: 755 },
    { width: 1280, height: 700 },
    { width: 800, height: 600 },
    { width: 360, height: 740 },
    { width: 1280, height: 400 },
  ]) {
    test.describe(`${viewport.width} × ${viewport.height}`, () => {
      test.use({ viewport });

      test('die Stückliste scrollt mit dem Inhalt, der feste Bereich bleibt', async ({ page }) => {
        await fivePieces(page);

        await expectFixedArea(page, 'Alle 5 entfernen');
        await piece(page, 5).focus();
        await expectAboveFixedArea(page, piece(page, 5), 'letztes Stück mit Fokus');
        await expectFixedArea(page, 'Alle 5 entfernen');

        const add = sheet(page).getByRole('button', { name: 'Noch ein Stück' });
        await add.focus();
        await expectAboveFixedArea(page, add, '„Noch ein Stück“ mit Fokus');

        await sheet(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
        await expectFixedArea(page, 'Alle 5 entfernen');

        const overflow = await sheet(page).evaluate((el) => el.scrollWidth > el.clientWidth);
        expect(overflow, 'kein Scrollen zur Seite').toBe(false);
      });

      test('Tippziele der Stücke sind mindestens 44 px hoch', async ({ page }) => {
        await fivePieces(page);

        const heights = await sheet(page)
          .locator('.piece, .piece__rm')
          .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
        expect(heights.length).toBeGreaterThan(0);
        for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
        const rm = await sheet(page).locator('.piece__rm').first().boundingBox();
        expect(rm?.width ?? 0).toBeGreaterThanOrEqual(44);
      });
    });
  }

  test.describe('Tastatur offen', () => {
    test.use({ viewport: { width: 1280, height: 755 } });

    test('mit vielen Stücken bleiben Notiz, Preiszeile und Knöpfe im Bild', async ({ page }) => {
      await fivePieces(page);
      const note = noteBox(page);

      await note.focus();
      await page.setViewportSize({ width: 1280, height: 400 });

      await expect(async () => {
        await expectAboveFixedArea(page, note, 'Notiz mit Fokus');
      }).toPass();
      await expectFixedArea(page, 'Alle 5 entfernen');
      await page.keyboard.type('x');
      await expect(note).toBeFocused();
      await expect(piece(page, 2)).toContainText('mit Notiz');
      await expectAboveFixedArea(page, note, 'Notiz nach dem Tippen');
    });
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße im Blatt mit Stücken (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await fivePieces(page);

      const one = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect.soft(one.violations, 'ein Stück gewählt').toEqual([]);

      await allPieces(page).click();
      await expect(allPieces(page)).toHaveAttribute('aria-pressed', 'true');
      const all = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect.soft(all.violations, '„Alle“ gewählt').toEqual([]);
    });
  }
});
