import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Einen aus Versehen abgeschlossenen Tag wieder öffnen (ADR 0082), im echten Browser gegen den echten Server: alle
// offenen Bestellungen beenden, abschließen, mit Grund wieder öffnen, noch einmal abschließen; im Protokoll stehen alle
// drei Schritte. Dazu Barrierefreiheit (axe, hell und dunkel) und kein waagerechter Überlauf ab 360 px. Testdaten aus
// `pnpm seed`. Keine festen Wartezeiten.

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

async function openClosingPage(page: Page): Promise<void> {
  await page
    .getByRole('link', { name: /Tagesabschluss/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: /^Tagesabschluss/ })).toBeVisible();
}

// Jede offene Bestellung über den üblichen Weg beenden, bis der Tag abgeschlossen werden kann.
async function endAllOrders(page: Page): Promise<void> {
  const ready = page.getByRole('heading', { level: 2, name: 'Alles beendet' });
  const next = page.locator('[data-end-order]').first();
  await expect(ready.or(next)).toBeVisible();
  while (await next.isVisible()) {
    const number = /Bestellung (\d+)/.exec((await next.textContent()) ?? '')?.[1];
    if (number === undefined) throw new Error('Bestellnummer nicht am Knopf „Beenden“');
    await next.click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^(Geliefert|Abgeholt|Übergeben)$/ })
      .click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^Ja/ }).click();
    // Erst weiter, wenn genau diese Zeile weg ist, sonst träfe der nächste Tipp dieselbe Bestellung noch einmal.
    await expect(
      page.getByRole('button', { name: new RegExp(`^Beenden\\s*: Bestellung ${number}$`) }),
    ).toHaveCount(0);
    await expect(ready.or(next)).toBeVisible();
  }
  await expect(ready).toBeVisible();
}

async function closeDay(page: Page): Promise<void> {
  await page.getByRole('button', { name: /abschließen$/ }).click();
  const sheet = page.getByRole('dialog', { name: /abschließen\?$/ });
  await expect(
    sheet.getByText(/^Laut Öffnungszeiten ist noch bis \d\d:\d\d geöffnet\.$/),
  ).toBeVisible();
  await sheet.getByRole('button', { name: 'Tag abschließen' }).click();
  await expect(page.getByRole('heading', { level: 2, name: /ist abgeschlossen$/ })).toBeVisible();
}

test.describe('Inhaberbereich: Tag wieder öffnen', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('abschließen, mit Grund wieder öffnen, noch einmal abschließen: alles steht im Protokoll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);
    await openClosingPage(page);
    await endAllOrders(page);
    await closeDay(page);

    await page.getByRole('button', { name: 'Tag wieder öffnen' }).click();
    const sheet = page.getByRole('dialog', { name: /wieder öffnen\?$/ });
    await sheet.getByRole('button', { name: 'Aus Versehen abgeschlossen' }).click();
    await sheet.getByRole('button', { name: 'Tag wieder öffnen' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Alles beendet' })).toBeFocused();
    await expect(page.getByText(/ist wieder geöffnet\.$/)).toBeVisible();

    await closeDay(page);

    await page.getByRole('link', { name: 'Übersicht' }).first().click();
    await page
      .getByRole('region', { name: 'Einstellen' })
      .getByRole('link', { name: /^Protokoll/ })
      .click();
    await page
      .getByRole('group', { name: 'Bereich wählen' })
      .getByRole('button', { name: 'Tagesabschluss' })
      .click();
    // Ohne Doppelpunkt: Auch der Grund „Aus Versehen abgeschlossen“ endet auf dieses Wort.
    await expect(page.getByText(/^Geschäftstag [^:]+ abgeschlossen$/)).toHaveCount(2);
    await expect(
      page.getByText(/^Geschäftstag .+ wieder geöffnet: Aus Versehen abgeschlossen$/),
    ).toHaveCount(1);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Stand und Rückfrage ohne Überlauf von 360 bis 1280 px, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 1280, height: 800 });
      await setUpDevice(page, seed);
      await enterOwnerArea(page, seed);
      await openClosingPage(page);
      await endAllOrders(page);

      await page.getByRole('button', { name: /abschließen$/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoAxeViolations(page);
      await page.getByRole('dialog').getByRole('button', { name: 'Zurück' }).click();
      await closeDay(page);

      for (const width of [1280, 768, 360]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(() => noHScroll(page), { message: `Stand ${width} px` }).toBe(true);
      }
      await expectNoAxeViolations(page);

      await page.getByRole('button', { name: 'Tag wieder öffnen' }).click();
      const sheet = page.getByRole('dialog', { name: /wieder öffnen\?$/ });
      await sheet.getByRole('button', { name: 'Eine Bestellung muss korrigiert werden' }).click();
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(() => noHScroll(page), { message: `Rückfrage ${width} px` }).toBe(true);
      }
      await expectNoAxeViolations(page);
    });
  }
});
