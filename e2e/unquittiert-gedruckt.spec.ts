import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Der Bon kam von selbst, weil niemand quittiert hat (FA-06 2a, ADR 0010): Die Übersicht sagt es in der Jetzt-Leiste
// und in der Zeile, und beides passt auf jede Tablet- und Handybreite. Echter Server mit Testdaten; nur das Merkmal
// `printed_unacknowledged` und eine lange Adresse setzt der Test in die Antwort der Liste ein, denn die Testdaten haben
// keinen Drucker, der einen Bon bestätigt. Ohne Service Worker, der `page.route` umginge. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const LONG_STREET = 'Straße der erfundenen Einigkeit (erfunden)';
const WIDTHS = [1180, 900, 800, 768, 700, 600, 360];

interface SeedData {
  readonly deviceCode: string;
  readonly personName: string;
  readonly pin: string;
}

// Setzt die Test-DB neu und liest Geräte-Code und eine Annahme-Person aus der Ausgabe, nie hart kodiert.
function seedAndRead(): SeedData {
  const lines = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim());
  const person = lines
    .map((line) => /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line))
    .find((match) => match !== null);
  const deviceCode = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line));
  if (person?.[1] === undefined || person[2] === undefined || deviceCode === undefined) {
    throw new Error('Geräte-Code oder Person nicht in der Seed-Ausgabe gefunden');
  }
  return { deviceCode, personName: person[1], pin: person[2] };
}

async function signIn(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(data.personName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of data.pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

// Unquittierte Lieferungen der Liste stehen als gedruckt da, mit langer Adresse.
async function printWithoutAcknowledging(page: Page): Promise<void> {
  await page.route('**/api/orders?view=open*', async (route) => {
    const response = await route.fetch();
    const body: unknown = await response.json();
    const orders: unknown = Reflect.get(Object(body), 'orders');
    if (!Array.isArray(orders)) throw new Error('keine Liste in der Antwort');
    for (const order of orders) {
      if (order.acknowledged !== false || order.delivery_address === null) continue;
      order.printed_unacknowledged = true;
      order.delivery_address.street = LONG_STREET;
    }
    await route.fulfill({ response, json: body });
  });
}

test('gedruckt ohne Quittieren: Leiste und Zeile sagen es und passen auf jede Breite', async ({
  page,
}) => {
  await printWithoutAcknowledging(page);
  await signIn(page, seedAndRead());

  const now = page.getByRole('region', { name: 'Jetzt' });
  const row = page
    .getByRole('region', { name: /^Quittieren/ })
    .getByRole('listitem')
    .first();
  await expect(now).toContainText('Unquittiert gedruckt');
  await expect(now.getByRole('button', { name: /^Nachträglich quittieren/ })).toBeVisible();
  await expect(row.getByText('unquittiert gedruckt', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: /öffnen, unquittiert gedruckt$/ })).toBeVisible();

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const layout = await now.evaluate((bar) => {
      const boxOf = (selector: string) => {
        const part = bar.querySelector(selector);
        if (part === null) throw new Error(`fehlt: ${selector}`);
        return part.getBoundingClientRect();
      };
      const what = boxOf('.now__what');
      const actions = boxOf('.now__actions');
      const bounds = bar.getBoundingClientRect();
      const root = document.documentElement;
      return {
        whatWidth: what.width,
        overlaps:
          what.right > actions.left + 1 &&
          actions.right > what.left + 1 &&
          what.bottom > actions.top + 1 &&
          actions.bottom > what.top + 1,
        actionsInside: actions.right <= bounds.right + 1 && actions.bottom <= bounds.bottom + 1,
        scrollsSideways: root.scrollWidth > root.clientWidth,
      };
    });
    expect(layout, `Breite ${width}`).toMatchObject({
      overlaps: false,
      actionsInside: true,
      scrollsSideways: false,
    });
    // Nummer und Adresse bleiben lesbar und brechen nicht Wort für Wort um.
    expect(layout.whatWidth, `Platz für die Adresse bei ${width}`).toBeGreaterThanOrEqual(200);
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
});
