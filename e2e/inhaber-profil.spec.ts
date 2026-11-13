import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Seite „Profil“ im echten Browser gegen den echten Server (Prototyp inhaber-profil, ADR 0050): wer angemeldet ist,
// das Thema dieses Geräts, Abmelden. Der wichtigste Handgriff, der etwas ändert und bleibt, ist die Wahl des Themas;
// sie gilt nur für dieses Gerät und übersteht ein Neuladen. Dazu Barrierefreiheit (axe, hell und dunkel) und kein
// waagerechter Überlauf von 360 bis 1280 px. Testdaten aus `pnpm seed`. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';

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

function themeGroup(page: Page): Locator {
  return page.getByRole('group', { name: 'Thema' });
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

async function openProfile(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Ansichten' })
    .getByRole('link', { name: /^Profil/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Profil', level: 1 })).toBeVisible();
}

test.describe('Inhaberbereich: Profil', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('wählt das Thema „Dunkel“, es bleibt nach dem Neuladen gewählt', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);
    await openProfile(page);

    const signedIn = page.getByRole('region', { name: 'Angemeldet' });
    await expect(signedIn).toContainText(seed.owner.name);
    await expect(signedIn).toContainText('Inhaber');

    await themeGroup(page).getByRole('button', { name: 'Dunkel' }).click();
    await expect(themeGroup(page).getByRole('button', { name: 'Dunkel' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Profil', level: 1 })).toBeVisible();
    await expect(themeGroup(page).getByRole('button', { name: 'Dunkel' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`lädt, axe ohne Verstöße und kein Überlauf von 360 bis 1280 px (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      await setUpDevice(page, seed);
      await enterOwnerArea(page, seed);
      await openProfile(page);
      await expect(page.getByRole('heading', { name: 'Angemeldet' })).toBeVisible();
      await expectNoAxeViolations(page);
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(() => noHScroll(page), { message: `Profil ${width} px` }).toBe(true);
      }

      await page.setViewportSize({ width: 360, height: 740 });
      const signOut = await page.getByRole('button', { name: 'Abmelden' }).boundingBox();
      expect(signOut?.height ?? 0, 'Höhe „Abmelden“').toBeGreaterThanOrEqual(44);
      expect(signOut?.width ?? 0, 'Breite „Abmelden“').toBeGreaterThanOrEqual(44);
      const dark = await themeGroup(page).getByRole('button', { name: 'Dunkel' }).boundingBox();
      expect(dark?.height ?? 0, 'Höhe „Dunkel“').toBeGreaterThanOrEqual(44);
    });
  }
});
