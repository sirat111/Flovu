import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Seite „Mitarbeiter und Geräte“ im echten Browser gegen den echten Server (Prototyp inhaber-mitarbeiter, ADR 0025,
// ADR 0026, ADR 0050): Der Inhaber legt eine Person mit PIN an, danach öffnet und schließt er das Blatt „Gerät
// einrichten“, ohne den Code zu erzeugen. Dazu Barrierefreiheit (axe, hell und dunkel) und kein waagerechter Überlauf
// von 360 bis 1280 px. Testdaten aus `pnpm seed`. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const PERSON_PIN = '7391';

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

async function openStaff(page: Page): Promise<void> {
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Mitarbeiter und Geräte/ })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Mitarbeiter und Geräte', level: 1 }),
  ).toBeVisible();
}

test.describe('Inhaberbereich: Mitarbeiter und Geräte', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('legt eine Person mit PIN an und öffnet das Blatt „Gerät einrichten“ wieder', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);
    await openStaff(page);

    const person = `Mia Beispiel ${randomUUID().slice(0, 6)} (erfunden)`;
    await page.getByRole('button', { name: 'Person anlegen' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Person anlegen' })).toBeVisible();
    await sheet(page).getByLabel('Name', { exact: true }).fill(person);
    await sheet(page).getByRole('button', { name: 'Weiter zum PIN' }).click();

    await expect(
      sheet(page).getByRole('heading', { name: `Neuer PIN für ${person}` }),
    ).toBeVisible();
    await tapDigits(page, PERSON_PIN);
    await sheet(page).getByRole('button', { name: 'Setzen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const row = page
      .getByRole('region', { name: 'Personen' })
      .getByRole('listitem')
      .filter({ hasText: person });
    await expect(row).toContainText('PIN gesetzt');

    // Das Blatt „Gerät einrichten“ nur öffnen und wieder schließen — ohne einen Code zu erzeugen.
    await page.getByRole('button', { name: 'Gerät einrichten' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Gerät einrichten' })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Zurück' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`lädt, axe ohne Verstöße und kein Überlauf von 360 bis 1280 px (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      await setUpDevice(page, seed);
      await enterOwnerArea(page, seed);
      await openStaff(page);
      await expect(page.getByRole('button', { name: 'Person anlegen' })).toBeVisible();
      await expectNoAxeViolations(page);
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(() => noHScroll(page), { message: `Mitarbeiter ${width} px` }).toBe(true);
      }

      await page.setViewportSize({ width: 360, height: 740 });
      await page.getByRole('button', { name: 'Person anlegen' }).click();
      await expect(sheet(page).getByRole('heading', { name: 'Person anlegen' })).toBeVisible();
      await expectNoAxeViolations(page);
      await sheet(page).getByRole('button', { name: 'Zurück' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await page.getByRole('button', { name: 'Gerät einrichten' }).click();
      await expect(sheet(page).getByRole('heading', { name: 'Gerät einrichten' })).toBeVisible();
      await expectNoAxeViolations(page);
      const code = sheet(page).getByRole('button', { name: 'Code erzeugen' });
      const box = await code.boundingBox();
      expect(box?.height ?? 0, 'Höhe „Code erzeugen“').toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0, 'Breite „Code erzeugen“').toBeGreaterThanOrEqual(44);
      await sheet(page).getByRole('button', { name: 'Zurück' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }
});
