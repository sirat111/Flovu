import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Seite „Öffnungszeiten und Urlaub“ im echten Browser gegen den echten Server (Prototyp inhaber-oeffnungszeiten,
// FA-18, ADR 0050): Der Inhaber trägt eine Ausnahme (Urlaub) für einen weit in der Zukunft liegenden Zeitraum ein;
// danach steht sie in der Liste. Der weit entfernte Zeitraum liegt in keiner Vorbestellung und ist nicht vergangen,
// deshalb keine Rückfrage. Dazu Barrierefreiheit (axe, hell und dunkel) und kein waagerechter Überlauf von 360 bis
// 1280 px. Testdaten aus `pnpm seed`. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
// Der Zeitraum liegt immer einige Jahre voraus: Der Server lehnt vergangene Zeiträume ab, ein festes
// Jahr würde den Test irgendwann rot machen.
const VACATION_YEAR = new Date().getFullYear() + 3;
const FROM = `${VACATION_YEAR}-03-10`;
const TO = `${VACATION_YEAR}-03-14`;

interface Seed {
  readonly link: string;
  readonly owner: { readonly name: string };
}

function seedAndRead(): Seed {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trim());
  const link = lines.find((line) => line.startsWith('/einladung#t='));
  if (link === undefined) throw new Error('Einrichtungs-Link nicht in der Seed-Ausgabe gefunden');
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}owner\s+PIN\s+\d{4,6}$/.exec(line);
    if (match?.[1] !== undefined) return { link, owner: { name: match[1] } };
  }
  throw new Error('keine Person mit Rolle owner in der Seed-Ausgabe');
}

function escapeForRegExp(text: string): string {
  return text.replace(/[()]/g, '\\$&');
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

async function tapDigits(page: Page, pin: string): Promise<void> {
  const keys = page.getByRole('group', { name: 'Ziffernfeld' });
  for (const digit of pin) await keys.getByRole('button', { name: digit, exact: true }).click();
}

async function setUpDevice(page: Page, seed: Seed): Promise<void> {
  await page.goto(seed.link);
  await expect(page.getByRole('heading', { name: 'Wähle deine PIN' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByRole('heading', { name: 'PIN noch einmal' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

async function enterOwnerArea(page: Page, seed: Seed): Promise<void> {
  await page.getByRole('button', { name: /^Inhaber/ }).click();
  await expect(page.getByRole('heading', { name: 'Inhaber anmelden' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(escapeForRegExp(seed.owner.name)) }).click();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
}

async function openHours(page: Page): Promise<void> {
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Öffnungszeiten/ })
    .click();
  await expect(page.getByRole('heading', { name: /^Öffnungszeiten/, level: 1 })).toBeVisible();
}

test.describe('Inhaberbereich: Öffnungszeiten und Urlaub', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('trägt einen Urlaub ein, danach steht er in der Liste', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);
    await openHours(page);

    await page.getByRole('button', { name: 'Eintragen' }).click();
    await expect(
      sheet(page).getByRole('heading', { name: 'Urlaub oder einzelner Tag' }),
    ).toBeVisible();
    await sheet(page).getByLabel('Von', { exact: true }).fill(FROM);
    await sheet(page).getByLabel('Bis', { exact: true }).fill(TO);
    await sheet(page).getByRole('button', { name: 'Eintragen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const closures = page.getByRole('region', { name: 'Urlaub und einzelne Tage' });
    const row = closures.getByRole('listitem').filter({ hasText: 'Urlaub' });
    await expect(row).toContainText('10.03.');
    await expect(row).toContainText('14.03.');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`lädt, axe ohne Verstöße und kein Überlauf von 360 bis 1280 px (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      await setUpDevice(page, seed);
      await enterOwnerArea(page, seed);
      await openHours(page);
      await expect(page.getByRole('button', { name: 'Eintragen' })).toBeVisible();
      await expectNoAxeViolations(page);
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect
          .poll(() => noHScroll(page), { message: `Öffnungszeiten ${width} px` })
          .toBe(true);
      }

      await page.setViewportSize({ width: 360, height: 740 });
      await page.getByRole('button', { name: 'Eintragen' }).click();
      await expect(
        sheet(page).getByRole('heading', { name: 'Urlaub oder einzelner Tag' }),
      ).toBeVisible();
      await expectNoAxeViolations(page);
      const save = sheet(page).getByRole('button', { name: 'Eintragen' });
      const box = await save.boundingBox();
      expect(box?.height ?? 0, 'Höhe „Eintragen“').toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0, 'Breite „Eintragen“').toBeGreaterThanOrEqual(44);
      await sheet(page).getByRole('button', { name: 'Zurück' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }
});
