import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import {
  enterOwner,
  expectNoAxeViolations,
  noHScroll,
  seedAndRead,
  setUpDevice,
  type Seed,
} from './kombi-testaufbau.js';

// Getipptes im Inhaber-Bereich geht nicht verloren (Android, Chromium): Ist im Blatt etwas geändert, fragen
// Zurück-Taste, Escape, Tipp daneben und „Zurück“ erst nach. Ohne Änderung schließt jeder Weg das Blatt sofort. Die
// Zurück-Taste schließt zuerst das Blatt und verlässt nie dabei die Seite. Welche Blätter das alles tun, prüfen die
// Tests in `apps/web-staff`; hier zählen Verlauf, Fokus und Aussehen im echten Browser. Namen erfunden.

// Auf Dateiebene: Das Gerät bringt `defaultBrowserType` mit.
test.use({ ...devices['Galaxy Tab S4'], serviceWorkers: 'block' });

const ZONE = 'Nordstadt (erfunden)';

function zoneSheet(page: Page): Locator {
  // Unter der Rückfrage ist das Blatt gesperrt und für Vorleser weg; hier zählt, dass es noch dasteht.
  return page.locator('.sheet').filter({ hasText: 'Neue Zone' });
}

function question(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Eingabe verwerfen?' });
}

async function expectZonesPage(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Lieferzonen', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/inhaber\/lieferzonen$/);
}

async function openZones(page: Page, seed: Seed): Promise<void> {
  await setUpDevice(page, seed);
  await enterOwner(page, seed);
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Lieferzonen/ })
    .click();
  await expectZonesPage(page);
}

async function openNewZone(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Neue Zone' }).click();
  await expect(zoneSheet(page)).toBeVisible();
  return page.getByRole('dialog').getByLabel('Name', { exact: true });
}

test.describe('Inhaber-Bereich: Eingabe behalten', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('Zurück-Taste: schließt das unveränderte Blatt, fragt beim geänderten, verlässt nie die Seite', async ({
    page,
  }) => {
    await openZones(page, seed);

    await openNewZone(page);
    await page.goBack();
    await expect(zoneSheet(page)).toHaveCount(0);
    await expectZonesPage(page);

    const name = await openNewZone(page);
    await name.fill(ZONE);
    await page.goBack();
    await expect(question(page)).toBeVisible();
    await expect(zoneSheet(page)).toBeVisible();
    await expectZonesPage(page);

    // Ein zweites Zurück beantwortet die Frage mit „Weiter bearbeiten“.
    await page.goBack();
    await expect(question(page)).toHaveCount(0);
    await expect(name).toHaveValue(ZONE);
    await expect(name).toBeFocused();

    await page.goBack();
    await question(page).getByRole('button', { name: 'Verwerfen' }).click();
    await expect(zoneSheet(page)).toHaveCount(0);
    await expectZonesPage(page);

    // Danach liegt kein Eintrag zu viel im Verlauf: Das nächste Zurück führt zur Übersicht des Bereichs.
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
  });

  test('zwei schnelle Zurück verlassen die Seite nicht und verlieren nichts', async ({ page }) => {
    await openZones(page, seed);
    const name = await openNewZone(page);
    await name.fill(ZONE);
    await page.evaluate(() => {
      window.history.back();
      window.history.back();
    });
    await expect(zoneSheet(page)).toBeVisible();
    await expectZonesPage(page);
    // Je nachdem, ob der Browser die Schritte zusammenlegt, steht die Frage noch da.
    const keep = question(page).getByRole('button', { name: 'Weiter bearbeiten' });
    if (await keep.isVisible()) await keep.click();
    await expect(name).toHaveValue(ZONE);
  });

  test('Neuladen mit offenem Blatt: Das nächste Zurück braucht keinen Tipp ins Leere', async ({
    page,
  }) => {
    await openZones(page, seed);
    await openNewZone(page);
    await page.reload();
    await expectZonesPage(page);
    await expect(zoneSheet(page)).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    for (const [device, width, height] of [
      ['handy', 375, 812],
      ['tablet', 800, 1280],
    ] as const) {
      test(`Escape, Tipp daneben und „Zurück“ fragen; Rückfrage lesbar (${device}, ${colorScheme})`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width, height });
        await openZones(page, seed);
        const name = await openNewZone(page);
        await name.fill(ZONE);

        // Das Blatt liegt am rechten Rand; auf dem Handy füllt es den Bildschirm, dort gibt es kein Daneben.
        const sheetBox = await zoneSheet(page).boundingBox();
        expect(sheetBox).toMatchObject({ y: 0, height });
        const left = sheetBox?.x ?? 0;
        expect(left > 0, 'Platz neben dem Blatt').toBe(device === 'tablet');
        const ways: readonly (() => Promise<void>)[] = [
          () => page.keyboard.press('Escape'),
          () => page.getByRole('dialog').getByRole('button', { name: 'Zurück' }).click(),
          ...(left > 0 ? [() => page.touchscreen.tap(left / 2, height / 2)] : []),
        ];
        for (const leave of ways) {
          await leave();
          await expect(question(page)).toBeVisible();
          await expect(question(page).getByRole('heading')).toBeFocused();
          await question(page).getByRole('button', { name: 'Weiter bearbeiten' }).click();
          await expect(question(page)).toHaveCount(0);
          await expect(name).toHaveValue(ZONE);
        }

        await page.keyboard.press('Escape');
        await expect(question(page)).toBeVisible();
        await expectNoAxeViolations(page);
        expect(await noHScroll(page)).toBe(true);
        for (const label of ['Weiter bearbeiten', 'Verwerfen']) {
          const button = question(page).getByRole('button', { name: label });
          await expect(button).toBeInViewport({ ratio: 1 });
          expect((await button.boundingBox())?.height ?? 0, label).toBeGreaterThanOrEqual(52);
        }
        // Die Rückfrage deckt das Blatt darunter ganz ab, auch wenn die Seite gescrollt ist.
        expect(await question(page).boundingBox()).toEqual(sheetBox);
        await page.screenshot({
          path: test.info().outputPath(`eingabe-verwerfen-${device}-${colorScheme}.png`),
        });
        await question(page).getByRole('button', { name: 'Verwerfen' }).click();
        await expect(zoneSheet(page)).toHaveCount(0);
        await expectZonesPage(page);
      });
    }
  }
});
