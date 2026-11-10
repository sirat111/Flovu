import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Unvollständig gespeicherte Bestellung im echten Browser gegen den echten Server (ADR 0041, Ergänzung 2026-11-10):
// Die Annahme nennt sie nicht; der Inhaber sieht sie in der Übersicht nur mit Nummer, folgt dem Weg zum
// Tagesabschluss, findet sie dort gekennzeichnet und storniert sie über den üblichen Weg. Testdaten aus `pnpm seed`
// (eine Lieferung ohne PLZ, „Lieferung Unvollständig (erfunden)“). Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const BROKEN_NAME = 'Lieferung Unvollständig (erfunden)';
const BROKEN_STREET = 'Musterweg (erfunden)';
const TITLE = /^Bestellung (\d+) ist unvollständig gespeichert$/;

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
  await page
    .getByRole('button', { name: new RegExp(seed.owner.name.replace(/[()]/g, '\\$&')) })
    .click();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
}

test.describe('Inhaberbereich: unvollständig gespeicherte Bestellung', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('der Inhaber sieht sie nur mit Nummer, findet sie im Tagesabschluss und storniert sie', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);

    // Übersicht: Hinweis nur mit Nummer, ohne Personendaten.
    const title = page.getByText(TITLE);
    await expect(title).toBeVisible();
    const number = TITLE.exec((await title.textContent()) ?? '')?.[1];
    if (number === undefined) throw new Error('Bestellnummer nicht im Hinweis');
    const main = page.getByRole('main');
    await expect(main).not.toContainText(BROKEN_NAME);
    await expect(main).not.toContainText(BROKEN_STREET);
    await expectNoAxeViolations(page);

    // Weg zum Tagesabschluss: dort gekennzeichnet in „Noch offen“.
    await page.getByRole('link', { name: 'Tagesabschluss ansehen' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Tagesabschluss/ })).toBeVisible();
    const open = page.getByRole('region', { name: 'Noch offen' });
    // Genau die Zeile mit dieser Nummer; eine kurze Nummer stünde sonst auch in Uhrzeiten anderer Zeilen.
    const row = open
      .getByRole('listitem')
      .filter({ has: page.locator('.open__no', { hasText: new RegExp(`^${number}$`) }) });
    await expect(row).toContainText('unvollständig gespeichert');
    await expectNoAxeViolations(page);

    // Beenden über den üblichen Weg (Storno mit Grund); der Server entscheidet.
    await row
      .getByRole('button', { name: new RegExp(`^Beenden\\s*: Bestellung ${number}$`) })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Storniert' }).click();
    const cancel = page.getByRole('dialog', { name: `Bestellung ${number} stornieren` });
    await cancel.getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }).click();
    await cancel.getByRole('button', { name: 'Stornieren' }).click();

    await expect(
      page.getByRole('button', { name: new RegExp(`^Beenden\\s*: Bestellung ${number}$`) }),
    ).toHaveCount(0);
    const ended = page
      .locator('.note')
      .filter({ hasText: `Bestellung ${number} ist unvollständig gespeichert` });
    await expect(ended).toContainText('Sie ist schon beendet');

    // Zurück in der Übersicht: nichts mehr zu tun, also kein Hinweis.
    await page.getByRole('link', { name: 'Übersicht' }).first().click();
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: /^Heute, / })).toBeVisible();
    await expect(page.getByText(TITLE)).toHaveCount(0);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Hinweis und Kennzeichen ohne Überlauf von 360 bis 1280 px, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      await setUpDevice(page, seed);
      await enterOwnerArea(page, seed);
      await expect(page.getByText(TITLE)).toBeVisible();
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(() => noHScroll(page), { message: `Übersicht ${width} px` }).toBe(true);
      }
      await expectNoAxeViolations(page);

      await page.getByRole('link', { name: 'Tagesabschluss ansehen' }).click();
      await expect(
        page.getByRole('region', { name: 'Noch offen' }).getByText('unvollständig gespeichert'),
      ).toBeVisible();
      for (const width of [1280, 768, 360]) {
        await page.setViewportSize({ width, height: 800 });
        await expect
          .poll(() => noHScroll(page), { message: `Tagesabschluss ${width} px` })
          .toBe(true);
      }
      await expectNoAxeViolations(page);
    });
  }
});
