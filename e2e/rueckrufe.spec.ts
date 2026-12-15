import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Rückruf-Zettel der Telefon-KI in der Übersicht (ADR 0074), im echten Browser gegen den echten Server: Abschnitt
// „Zurückrufen“, Blatt, Erledigen mit „Rückgängig“ und die Übernahme in eine Eingabe. Geräte-Code und PIN kommen aus der
// Ausgabe der Testdaten. Die Fälle laufen der Reihe nach auf denselben Testdaten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const WITH_DRAFT = '030 23125 121';
const WITH_ORDER = '030 23125 101';

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedAndRead(): SeedData {
  const lines = execSync('pnpm seed:callbacks', { cwd: repoRoot, encoding: 'utf8' }).split(/\r?\n/);
  const person = lines
    .map((line) => /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim()))
    .find((match) => match !== null);
  const code = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  const [, displayName, pin] = person ?? [];
  if (code === undefined || displayName === undefined || pin === undefined) {
    throw new Error('Geräte-Code oder Annahme-Person nicht in der Ausgabe der Testdaten gefunden');
  }
  return { deviceCode: code.trim(), displayName, pin };
}

async function signIn(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of data.pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Zurückrufen' })).toBeVisible();
}

const callRow = (page: Page, text: string) =>
  page.getByRole('region', { name: 'Zurückrufen' }).getByRole('listitem').filter({ hasText: text });

const openTicket = async (page: Page, text: string) => {
  await callRow(page, text)
    .getByRole('button', { name: /^Ansehen/ })
    .click();
  const sheet = page.getByRole('dialog', { name: /^Rückruf von/ });
  await expect(sheet).toBeVisible();
  return sheet;
};

async function expectFits(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    }),
  ).toBeLessThanOrEqual(0);
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Zurückrufen', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('der Abschnitt steht über den Bestellungen, am längsten wartend zuerst', async ({
    page,
  }) => {
    await signIn(page, seed);
    const rows = page.getByRole('region', { name: 'Zurückrufen' }).getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(WITH_DRAFT);
    await expect(rows.nth(1)).toContainText(WITH_ORDER);
    await expect(rows.nth(2)).toContainText('Angaben unvollständig');
    const calls = await page.getByRole('heading', { name: 'Zurückrufen' }).boundingBox();
    const deliveries = await page.getByRole('heading', { name: 'Lieferungen' }).boundingBox();
    expect(calls?.y ?? Infinity).toBeLessThan(deliveries?.y ?? 0);
    await expect(page.getByText('Erledigte Rückrufe der letzten 7 Tage: 1')).toBeVisible();
    await expectNoAxeViolations(page);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Zeilen und Blatt passen in jede Breite, ohne Verstoß (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      for (const width of [1280, 800, 390, 360, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await expectFits(page);
        const sheet = await openTicket(page, WITH_DRAFT);
        await expectFits(page);
        for (const button of await sheet.locator('button, a').all()) {
          const box = await button.boundingBox();
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
          expect((box?.x ?? 0) + (box?.width ?? Infinity)).toBeLessThanOrEqual(width);
        }
        await expectNoAxeViolations(page);
        await page.keyboard.press('Escape');
        await expect(sheet).toBeHidden();
        await expect(
          callRow(page, WITH_DRAFT).getByRole('button', { name: /^Ansehen/ }),
        ).toBeFocused();
      }
    });
  }

  test('die Zurück-Taste schließt nur das Blatt; die Nummer steht nie in der Adresse', async ({
    page,
  }) => {
    await signIn(page, seed);
    const sheet = await openTicket(page, WITH_DRAFT);
    await expect(sheet.getByRole('link', { name: `Anrufen: ${WITH_DRAFT}` })).toBeVisible();
    await expect(sheet.getByText('2×')).toBeVisible();
    expect(page.url()).not.toContain('23125');
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Zurückrufen' })).toBeVisible();
  });

  test('„Bestellung ansehen“ öffnet das Blatt der Bestellung', async ({ page }) => {
    await signIn(page, seed);
    const sheet = await openTicket(page, WITH_ORDER);
    await sheet.getByRole('button', { name: /^Bestellung \d+ ansehen$/ }).click();
    const order = page.getByRole('dialog', { name: /^Bestellung \d+$/ });
    await expect(order).toContainText('Familie Muster (erfunden)');
    await order.getByRole('button', { name: 'Schließen' }).click();
    await expect(order).toBeHidden();
    await expect(callRow(page, WITH_ORDER).getByRole('button', { name: /^Ansehen/ })).toBeFocused();
  });

  test('„In Annahme übernehmen“ füllt eine neue Eingabe, der Zettel bleibt offen', async ({
    page,
  }) => {
    await signIn(page, seed);
    const sheet = await openTicket(page, WITH_DRAFT);
    await sheet.getByRole('button', { name: 'In Annahme übernehmen' }).click();
    await expect(page).toHaveURL(/\/neu$/);
    await expect(page.getByText('Pizza Salami (erfunden)').first()).toBeVisible();
    await expect(page.getByLabel(/Rufnummer/).first()).toHaveValue('+49 30 23125 121');
    await page.getByRole('button', { name: 'Übersicht', exact: true }).click();
    await expect(callRow(page, WITH_DRAFT)).toBeVisible();
  });

  test('„Erledigt“ lässt sich zurücknehmen und gilt sonst nach der Frist am Server', async ({
    page,
  }) => {
    await signIn(page, seed);
    const undo = page.getByRole('button', { name: /^Rückgängig/ });

    await (await openTicket(page, WITH_DRAFT)).getByRole('button', { name: 'Erledigt' }).click();
    await expect(callRow(page, WITH_DRAFT)).toHaveCount(0);
    await undo.click();
    await expect(callRow(page, WITH_DRAFT).getByRole('button', { name: /^Ansehen/ })).toBeFocused();

    const resolved = page.waitForResponse((response) => response.url().endsWith('/resolve'));
    await (await openTicket(page, WITH_DRAFT)).getByRole('button', { name: 'Erledigt' }).click();
    expect((await resolved).status()).toBe(200);
    await expect(undo).toHaveCount(0);
    await expect(page.getByText('Erledigte Rückrufe der letzten 7 Tage: 2')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Zurückrufen' })).toBeVisible();
    await expect(callRow(page, WITH_DRAFT)).toHaveCount(0);
  });
});
