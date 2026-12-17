import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type Cookie,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { expandExtras } from './extras-liste.js';
import { acknowledgeAll } from './live-aufbau.js';

// „Ohne“ im echten Browser gegen den echten Server (ADR 0049): „23 klein ohne Champignons, dafür Zwiebeln“ kostet
// keinen Aufschlag, die Summe kommt vom Server, nach dem Anlegen steht es im Detailblatt und im Verlauf, und Ändern
// behält es. Die Testdaten stammen aus `pnpm seed`: Champignons 0,50 €, Zwiebeln 0,50 € (klein) und 0,80 € (groß).
// Keine festen Wartezeiten. Rufnummer erfunden.

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const MUSHROOMS = 'Champignons';
const ONION = 'Zwiebeln';
// 8,50 € ohne Extras; mit Zwiebeln und ohne Champignons derselbe Preis.
const FUNGHI_SMALL_CENTS = 850;
// Groß: 11,50 € + 0,80 € − 0,50 €.
const FUNGHI_LARGE_OFFSET_CENTS = 1180;

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());
  let displayName: string | undefined;
  let pin: string | undefined;
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim());
    if (match?.[1] === undefined || match[2] === undefined) continue;
    displayName = match[1];
    pin = match[2];
    break;
  }
  const code = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (code === undefined || displayName === undefined || pin === undefined) {
    throw new Error('Seed-Ausgabe nicht lesbar');
  }
  return { deviceCode: code.trim(), displayName, pin };
}

// Sitzung des ersten Anmeldens dieser Datei: Jedes neue Anmelden liefe in die Anmelde-Drossel (ADR 0036).
let sessionCookies: Cookie[] | undefined;

async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    return;
  }
  await page.goto('/');
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of data.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  sessionCookies = await page.context().cookies();
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function amountPattern(cents: number): RegExp {
  const text = EURO.format(cents / 100).replace(/\s/g, ' ');
  return new RegExp(text.replace(/[.]/g, '\\.').replace(' ', '\\s*'));
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

function withoutList(page: Page): Locator {
  return sheet(page).getByRole('list', { name: 'Weggelassen' });
}

function isPreviewOf(response: Response, wanted: (item: Record<string, unknown>) => boolean) {
  const request = response.request();
  if (new URL(request.url()).pathname !== '/api/orders/preview') return false;
  if (request.method() !== 'POST') return false;
  const body: unknown = request.postDataJSON();
  if (typeof body !== 'object' || body === null) return false;
  const items: unknown = Reflect.get(body, 'items');
  if (!Array.isArray(items)) return false;
  return items.some((item: unknown) => {
    if (typeof item !== 'object' || item === null) return false;
    return wanted(Object.fromEntries(Object.entries(item)));
  });
}

// Abholung, Artikel 23 in dieser Größe; die Summe steht, das Blatt ist offen.
async function openFunghi(page: Page, size: 'klein' | 'groß'): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Abholung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: new RegExp(`^23 Pizza Funghi \\(erfunden\\), ${size} `) })
    .click();
  await expect(ticket(page).getByText('Summe', { exact: true })).toBeVisible();
  await ticket(page)
    .getByRole('button', { name: /: Extras und Notiz$/ })
    .click();
  await expect(sheet(page)).toBeVisible();
}

// Nach dem Öffnen und nach jedem Stückwechsel sind die Extras zu: erst aufklappen, dann anhaken.
async function chooseExtra(page: Page, name: string): Promise<void> {
  await expandExtras(sheet(page));
  const box = sheet(page).getByRole('checkbox', { name: new RegExp(`^${name}`) });
  await box.click();
  await expect(box).toHaveAttribute('aria-checked', 'true');
}

async function chooseWithout(page: Page, name: string): Promise<void> {
  const select = sheet(page).getByRole('combobox', { name: 'Ohne' });
  const value = await select
    .locator('option', { hasText: new RegExp(`^− ${name}`) })
    .getAttribute('value');
  if (value === null) throw new Error(`Zutat „${name}“ nicht angeboten`);
  await select.selectOption(value);
  await expect(withoutList(page)).toContainText(name);
}

async function closeSheet(page: Page): Promise<void> {
  await sheet(page).getByRole('button', { name: 'Fertig' }).click();
  await expect(sheet(page)).toBeHidden();
}

interface Created {
  readonly id: string;
  readonly orderNumber: string;
  readonly name: string;
}

interface DetailBody {
  readonly current_revision: number;
  readonly total_cents: number;
  readonly positions: readonly {
    readonly removals: readonly { readonly name: string; readonly credit_cents: number }[];
    readonly credit_cents: number;
    readonly quantity: number;
  }[];
}

interface MenuBody {
  readonly categories: readonly {
    readonly items: readonly {
      readonly id: string;
      readonly name: string;
      readonly variants: readonly { readonly id: string; readonly name: string }[];
      readonly options: readonly { readonly id: string; readonly name: string }[];
      readonly ingredients: readonly { readonly id: string; readonly name: string }[];
    }[];
  }[];
}

async function getJson<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  // Die Antworten prüft schon der Server gegen sein Schema.
  return (await response.json()) as T;
}

// „23 klein ohne Champignons, dafür Zwiebeln“ über die Route, in der Sitzung des Browsers.
async function createOffsetOrder(page: Page): Promise<Created> {
  const menu = await getJson<MenuBody>(page, '/api/menu');
  const item = menu.categories
    .flatMap((category) => category.items)
    .find((candidate) => candidate.name.startsWith('Pizza Funghi'));
  const variant = item?.variants.find((candidate) => candidate.name === 'klein');
  const onion = item?.options.find((candidate) => candidate.name === ONION);
  const mushrooms = item?.ingredients.find((candidate) => candidate.name === MUSHROOMS);
  if (
    item === undefined ||
    variant === undefined ||
    onion === undefined ||
    mushrooms === undefined
  ) {
    throw new Error('Pizza Funghi unvollständig');
  }
  const name = `Ohne ${randomUUID().slice(0, 8)} (erfunden)`;
  const response = await page.request.post('/api/orders', {
    data: {
      order_type: 'pickup',
      idempotency_key: randomUUID(),
      contact_name: name,
      contact_phone: '+49 30 23125 715',
      items: [
        {
          item_id: item.id,
          variant_id: variant.id,
          quantity: 1,
          option_ids: [onion.id],
          removed_ingredient_ids: [mushrooms.id],
        },
      ],
    },
  });
  expect(response.status()).toBe(201);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null) throw new Error('Antwort ohne Inhalt');
  const id: unknown = Reflect.get(body, 'order_id');
  const orderNumber: unknown = Reflect.get(body, 'order_number');
  if (typeof id !== 'string' || typeof orderNumber !== 'string')
    throw new Error('Antwort unlesbar');
  return { id, orderNumber, name };
}

async function openDetail(page: Page, order: Created): Promise<Locator> {
  await page.goto(`/?order=${order.id}`);
  const dialog = page.getByRole('dialog', { name: `Bestellung ${order.orderNumber}` });
  await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
  return dialog;
}

let seed: SeedData;

test.beforeAll(() => {
  seed = seedAndRead();
});

test.describe('Annahme · Positionsblatt: Ohne', () => {
  test('„ohne Champignons, dafür Zwiebeln“ kostet nichts extra, die Summe kommt vom Server', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openFunghi(page, 'klein');

    // Die Zutaten stehen zwischen Extras und Notiz.
    const titles = await sheet(page).getByRole('heading', { level: 3 }).allTextContents();
    expect(titles.slice(-2)).toEqual(['Extras', 'Ohne']);
    await expect(
      sheet(page).getByText('Weglassen allein macht nicht billiger', { exact: false }),
    ).toBeVisible();

    await chooseExtra(page, ONION);
    const answered = page.waitForResponse((response) =>
      isPreviewOf(response, (item) => Array.isArray(item['removed_ingredient_ids'])),
    );
    await chooseWithout(page, MUSHROOMS);
    const response = await answered;
    expect(response.status()).toBe(200);
    const body: unknown = await response.json();
    expect(body).toMatchObject({
      quote: {
        goods: {
          lines: [
            {
              piece_total_cents: FUNGHI_SMALL_CENTS,
              credit_cents: 50,
              removals_snapshot: [{ name: MUSHROOMS, credit_cents: 50 }],
            },
          ],
          subtotal_cents: FUNGHI_SMALL_CENTS,
        },
        charge: { computed_total_cents: FUNGHI_SMALL_CENTS },
      },
    });

    await expect(withoutList(page).getByRole('listitem')).toContainText(/Ausgleich bis 0,50\s*€/);
    await expect(sheet(page).getByText(/^Ausgleich: −0,50\s*€/)).toBeVisible();
    await expect(sheet(page).locator('.piece-row .piece').first()).toContainText(
      `− ${MUSHROOMS}, + ${ONION}`,
    );
    await expect(sheet(page).locator('.pos__price')).toContainText(
      amountPattern(FUNGHI_SMALL_CENTS),
    );

    await closeSheet(page);
    await expect(ticket(page).locator('.cart__line')).toContainText(`− ${MUSHROOMS}, + ${ONION}`);
    await expect(ticket(page).locator('.cart__line')).toContainText(
      amountPattern(FUNGHI_SMALL_CENTS),
    );
    await expect(ticket(page).locator('.sum')).toContainText(amountPattern(FUNGHI_SMALL_CENTS));
  });

  test('Weglassen allein macht nicht billiger', async ({ page }) => {
    await signIn(page, seed);
    await openFunghi(page, 'klein');

    const answered = page.waitForResponse((response) =>
      isPreviewOf(response, (item) => Array.isArray(item['removed_ingredient_ids'])),
    );
    await chooseWithout(page, MUSHROOMS);
    const body: unknown = await (await answered).json();
    expect(body).toMatchObject({
      quote: { goods: { lines: [{ piece_total_cents: FUNGHI_SMALL_CENTS, credit_cents: 0 }] } },
    });
    await expect(
      sheet(page).getByText('Weglassen allein macht nicht billiger', { exact: false }),
    ).toBeVisible();
    await expect(sheet(page).locator('.pos__price')).toContainText(
      amountPattern(FUNGHI_SMALL_CENTS),
    );
  });

  test('bei „groß“ bleibt der Rest der teureren Zwiebeln zu zahlen', async ({ page }) => {
    await signIn(page, seed);
    await openFunghi(page, 'groß');
    await chooseExtra(page, ONION);
    await chooseWithout(page, MUSHROOMS);

    await expect(sheet(page).locator('.pos__price')).toContainText(
      amountPattern(FUNGHI_LARGE_OFFSET_CENTS),
    );
    await closeSheet(page);
    await expect(ticket(page).locator('.sum')).toContainText(
      amountPattern(FUNGHI_LARGE_OFFSET_CENTS),
    );
  });

  test('Zurücknehmen: der Aufpreis der Zwiebeln gilt wieder, ganz ohne Rechnung im Blatt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openFunghi(page, 'klein');
    await chooseExtra(page, ONION);
    await chooseWithout(page, MUSHROOMS);
    await expect(sheet(page).getByText(/^Ausgleich: −0,50\s*€/)).toBeVisible();

    await withoutList(page)
      .getByRole('button', { name: `ohne ${MUSHROOMS} zurücknehmen` })
      .click();

    await expect(withoutList(page)).toBeHidden();
    await expect(sheet(page).getByRole('combobox', { name: 'Ohne' })).toBeFocused();
    await expect(sheet(page).locator('.pos__price')).toContainText(amountPattern(900));
  });

  test('getrennte Stücke tragen je eigene Weglassungen und je eigenen Ausgleich', async ({
    page,
  }) => {
    await signIn(page, seed);
    const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
    await group.getByRole('button', { name: /Abholung/ }).click();
    const small = page
      .getByRole('tabpanel')
      .getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), klein / });
    await small.click();
    await small.click();
    await ticket(page)
      .getByRole('button', { name: /: Extras und Notiz$/ })
      .click();

    await chooseExtra(page, ONION);
    await chooseWithout(page, MUSHROOMS);
    const pieces = sheet(page).locator('.piece-row .piece');
    await expect(pieces.nth(0).locator('.piece__sum')).toHaveText(amountPattern(850));
    await pieces.nth(1).click();
    await expect(sheet(page).getByRole('list', { name: 'Weggelassen' })).toBeHidden();
    await chooseExtra(page, ONION);
    await expect(pieces.nth(1).locator('.piece__sum')).toHaveText(amountPattern(900));

    await closeSheet(page);
    await expect(ticket(page).locator('.cart__line')).toHaveCount(2);
    await expect(ticket(page).locator('.sum')).toContainText(amountPattern(1750));
  });

  test('nach dem Anlegen steht es im Detailblatt, und Ändern behält es', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOffsetOrder(page);

    const dialog = await openDetail(page, order);
    const positions = dialog.getByRole('list', { name: 'Positionen' });
    await expect(positions).toContainText(`− ${MUSHROOMS}`);
    await expect(positions).toContainText(ONION);
    await expect(positions).toContainText(/Ausgleich −0,50\s*€/);
    await expect(positions).toContainText(amountPattern(FUNGHI_SMALL_CENTS));

    await dialog.getByRole('button', { name: 'Ändern', exact: true }).click();
    const view = page.getByRole('region', { name: `Bestellung ${order.orderNumber} ändern` });
    await expect(view.getByRole('list', { name: 'Positionen' })).toContainText(
      `− ${MUSHROOMS}, + ${ONION}`,
    );

    // Eine zweite gleiche Pizza: Die Weglassung bleibt, der Server rechnet.
    await view.getByRole('button', { name: 'Eins mehr' }).click();
    const save = view.getByRole('button', { name: 'Änderung speichern' });
    await expect(save).not.toHaveAttribute('aria-disabled', 'true');
    await save.click();
    await expect(
      page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
    ).toBeFocused();

    const detail = await getJson<DetailBody>(page, `/api/orders/${order.id}`);
    expect(detail.current_revision).toBe(2);
    expect(detail.total_cents).toBe(FUNGHI_SMALL_CENTS * 2);
    expect(detail.positions).toMatchObject([
      {
        quantity: 2,
        removals: [{ name: MUSHROOMS, credit_cents: 50 }],
        credit_cents: 50,
      },
    ]);

    // Der Verlauf nennt je Fassung, was weggelassen ist, und keinen Betrag.
    await page.getByRole('button', { name: 'Fertig' }).click();
    await page
      .getByRole('dialog', { name: `Bestellung ${order.orderNumber}` })
      .getByRole('button', { name: 'Schließen' })
      .click();
    await page.getByRole('link', { name: 'Heute', exact: true }).click();
    const row = page.getByRole('table').getByRole('row').filter({ hasText: order.name });
    await row.getByText(order.name).click();
    const today = page.getByRole('dialog', { name: `Bestellung ${order.orderNumber}` });
    const history = today.getByRole('region', { name: 'Verlauf' });
    await expect(history.getByText(`Angelegt von Hand · ohne ${MUSHROOMS}`)).toBeVisible();
    await expect(history.getByText(`Geändert (Fassung 2) · ohne ${MUSHROOMS}`)).toBeVisible();
    await expect(history).not.toContainText('€');
    await expect(history).not.toContainText(order.name);
    await expect(today.getByRole('list', { name: 'Positionen' })).toContainText(`− ${MUSHROOMS}`);
  });

  test.describe('bei 320 px', () => {
    test.use({ viewport: { width: 320, height: 640 } });

    test('läuft nichts über, und die Knöpfe bleiben groß genug', async ({ page }) => {
      await signIn(page, seed);
      await openFunghi(page, 'klein');
      await chooseExtra(page, ONION);
      await chooseWithout(page, MUSHROOMS);
      const overflow = await sheet(page).evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      const pageOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(pageOverflow).toBeLessThanOrEqual(0);
      const button = withoutList(page).getByRole('button', {
        name: `ohne ${MUSHROOMS} zurücknehmen`,
      });
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      if (box === null) throw new Error('Knopf nicht sichtbar');
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    });

    for (const colorScheme of ['light', 'dark'] as const) {
      test(`axe ohne Verstöße mit Weggelassenem (${colorScheme}, 320 px)`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await signIn(page, seed);
        // Klingelt es, klebt der Hinweis oben im Blatt; axe hält ein gerade darunter gerolltes Feld für zu klein.
        await acknowledgeAll(page);
        await openFunghi(page, 'klein');
        await chooseExtra(page, ONION);
        await chooseWithout(page, MUSHROOMS);
        const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
        expect(results.violations).toEqual([]);
      });
    }
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße im Blatt und im Detail (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openFunghi(page, 'klein');
      const plain = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(plain.violations).toEqual([]);
      await chooseExtra(page, ONION);
      await chooseWithout(page, MUSHROOMS);
      const chosen = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(chosen.violations).toEqual([]);

      const order = await createOffsetOrder(page);
      await openDetail(page, order);
      const detail = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(detail.violations).toEqual([]);
    });
  }

  test('Tastatur: Pfeile blättern, Enter nimmt auf, der Fokus bleibt im Blatt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openFunghi(page, 'klein');
    const select = sheet(page).getByRole('combobox', { name: 'Ohne' });
    await select.focus();
    await page.keyboard.press('ArrowDown');
    await expect(withoutList(page)).toBeHidden();
    await page.keyboard.press('Enter');
    await expect(withoutList(page)).toContainText('Tomatensoße');
    await expect(withoutList(page).getByRole('listitem')).toContainText('ohne Ausgleich');
    expect(
      await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null),
    ).toBe(true);
  });
});
