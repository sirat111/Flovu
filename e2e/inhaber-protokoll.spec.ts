import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Seite „Protokoll“ im echten Browser gegen den echten Server (Prototyp inhaber-protokoll, FA-12, ADR 0050): Der
// Inhaber legt eine Lieferzone an und findet die Änderung danach im Protokoll unter „Zeiten und Zonen“; ein anderer
// Bereich zeigt sie nicht. Dazu Barrierefreiheit (axe, hell und dunkel) und kein waagerechter Überlauf von 360 bis
// 1280 px. Testdaten aus `pnpm seed`. Keine festen Wartezeiten.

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

async function openProtokoll(page: Page): Promise<void> {
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Protokoll/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Protokoll', level: 1 })).toBeVisible();
}

// Eine protokollierte Handlung erzeugen: eine Lieferzone anlegen, dann zurück zur Übersicht.
async function createZone(page: Page, name: string): Promise<void> {
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Lieferzonen/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Lieferzonen', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Neue Zone' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Neue Zone' })).toBeVisible();
  await sheet(page).getByLabel('Name', { exact: true }).fill(name);
  await sheet(page).getByLabel('PLZ', { exact: true }).fill('99955');
  await sheet(page).getByLabel('Liefergebühr in €').fill('3,00');
  await sheet(page).getByLabel('Mindestbestellwert in €').fill('18,00');
  await sheet(page).getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page
      .getByRole('region', { name: 'Lieferzonen' })
      .getByRole('listitem')
      .filter({ hasText: name }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Übersicht' }).first().click();
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
}

test.describe('Inhaberbereich: Protokoll', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('zeigt die soeben angelegte Zone unter „Zeiten und Zonen“, ein anderer Bereich nicht', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);

    const name = `Protokollzone ${randomUUID().slice(0, 6)} (erfunden)`;
    await createZone(page, name);
    await openProtokoll(page);

    const areas = page.getByRole('group', { name: 'Bereich wählen' });
    await areas.getByRole('button', { name: 'Zeiten und Zonen' }).click();
    const entry = page.getByText(`${name} angelegt`);
    await expect(entry).toBeVisible();

    // Ein anderer Bereich zeigt die Zonen-Änderung nicht.
    await areas.getByRole('button', { name: 'Speisekarte' }).click();
    await expect(page.getByText(`${name} angelegt`)).toHaveCount(0);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`lädt, axe ohne Verstöße und kein Überlauf von 360 bis 1280 px (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      await setUpDevice(page, seed);
      await enterOwnerArea(page, seed);
      await openProtokoll(page);
      await expect(page.getByRole('heading', { name: 'Änderungen' })).toBeVisible();
      await expect(page.getByRole('group', { name: 'Bereich wählen' })).toBeVisible();
      await expectNoAxeViolations(page);
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(() => noHScroll(page), { message: `Protokoll ${width} px` }).toBe(true);
      }
    });
  }
});
