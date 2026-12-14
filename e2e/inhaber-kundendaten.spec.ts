import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Seite „Kundendaten“ im echten Browser gegen den echten Server (Prototyp inhaber-kundendaten, ADR 0066): Der Inhaber
// sucht zu einer Rufnummer alles Gespeicherte, speichert die Auskunft als Datei und löscht nach dem Bestätigungsschritt;
// danach ist nichts mehr gespeichert. Eine offene Bestellung wird nicht gelöscht. Per Bestellnummer wird genau eine
// Bestellung gelöscht. Eine Löschfrist wird erst nach einer Rückfrage kürzer. Der Suchbegriff steht nie in einer
// Adresse und nicht im Browser-Speicher. Auf dem Pilot-Tablet (1138 × 712), dazu axe hell und dunkel und kein
// waagerechter Überlauf. Testdaten aus `pnpm seed`. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const PILOT_TABLET = { width: 1138, height: 712 };
// Aus `pnpm seed`: eine gelieferte Lieferung, eine übergebene Abholung, eine offene KI-Lieferung.
const DELIVERED_PHONE = '+49 30 23125 103';
const HANDED_OVER_PHONE = '+49 30 23125 104';
const OPEN_PHONE = '+49 30 23125 101';
// Aus `pnpm seed:callbacks`: ein offener Rückruf ohne Bestellung.
const CALLBACK_PHONE = '+49 30 23125 121';

interface Seed {
  readonly link: string;
  readonly owner: { readonly name: string };
}

function seedAndRead(script: 'seed' | 'seed:callbacks' = 'seed'): Seed {
  const out = execSync(`pnpm ${script}`, { cwd: repoRoot, encoding: 'utf8' });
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
  return text.replace(/[()+]/g, '\\$&');
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const transitions = document.getAnimations().filter((item) => item instanceof CSSTransition);
    await Promise.allSettled(transitions.map((item) => item.finished));
  });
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

async function openCustomerData(page: Page, seed: Seed): Promise<void> {
  await setUpDevice(page, seed);
  await page.getByRole('button', { name: /^Inhaber/ }).click();
  await expect(page.getByRole('heading', { name: 'Inhaber anmelden' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(escapeForRegExp(seed.owner.name)) }).click();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Kundendaten/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Kundendaten', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/inhaber\/kundendaten$/);
}

function main(page: Page): Locator {
  return page.getByRole('main');
}

async function searchPhone(page: Page, phone: string): Promise<void> {
  await main(page)
    .getByRole('group', { name: 'Suchen nach' })
    .getByRole('button', { name: 'Rufnummer' })
    .click();
  await main(page).getByLabel('Rufnummer', { exact: true }).fill(phone);
  await main(page).getByRole('button', { name: 'Suchen', exact: true }).click();
}

function resultHeading(page: Page, text: string): Locator {
  return main(page).getByRole('heading', { level: 2, name: text, exact: true });
}

// Was die Seite außerhalb des Servers festhalten könnte: Adresse und Speicher des Browsers.
async function browserTraces(page: Page): Promise<string> {
  return page.evaluate(() =>
    JSON.stringify({
      href: window.location.href,
      state: JSON.stringify(window.history.state),
      local: { ...window.localStorage },
      session: { ...window.sessionStorage },
    }),
  );
}

test.describe('Inhaberbereich: Kundendaten', () => {
  let seed: Seed;

  test.beforeEach(async ({ page }) => {
    seed = seedAndRead();
    await page.setViewportSize(PILOT_TABLET);
  });

  test('zeigt alles zu einer Rufnummer, speichert die Auskunft als Datei und löscht nach Bestätigung', async ({
    page,
  }) => {
    const urls: string[] = [];
    page.on('request', (request) => urls.push(request.url()));
    await openCustomerData(page, seed);

    const lookup = page.waitForResponse((response) =>
      response.url().endsWith('/api/privacy/search'),
    );
    await searchPhone(page, '030 23125 103');
    await expect(resultHeading(page, `Gespeichert zu ${DELIVERED_PHONE}`)).toBeVisible();
    const number = /"order_number":"(\d+)"/.exec(await (await lookup).text())?.[1];
    if (number === undefined) throw new Error('keine Bestellung in der Auskunft');
    await expect(
      main(page).getByText('Kein Kundeneintrag · 1 Bestellung mit Kundendaten'),
    ).toBeVisible();
    await expect(main(page).getByText('Büro Testfirma (erfunden)')).toBeVisible();
    // Nur Kundendaten: kein Betrag auf der Seite.
    await expect(main(page)).not.toContainText('€');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      main(page)
        .getByRole('button', { name: /Als Datei herunterladen/ })
        .click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^auskunft-kundendaten-\d{4}-\d{2}-\d{2}\.json$/);
    const text = await readFile(await download.path(), 'utf8');
    const data: unknown = JSON.parse(text);
    expect(data).toMatchObject({
      bestellungen: [{ rufnummer: DELIVERED_PHONE, name: 'Büro Testfirma (erfunden)' }],
    });
    expect(text).not.toContain('€');
    expect(text).not.toMatch(/cents/i);

    await main(page).getByRole('button', { name: 'Alles löschen', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Alles zu dieser Rufnummer löschen?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(DELIVERED_PHONE)).toBeVisible();
    await expect(dialog.getByText('Kein Kundeneintrag · 1 Bestellung')).toBeVisible();
    await expect(dialog.getByText('Lässt sich nicht rückgängig machen.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(resultHeading(page, 'Kundendaten gelöscht')).toBeVisible();
    await expect(resultHeading(page, 'Kundendaten gelöscht')).toBeFocused();

    await main(page).getByRole('button', { name: 'Neue Suche' }).click();
    await searchPhone(page, DELIVERED_PHONE);
    await expect(resultHeading(page, 'Nichts gespeichert')).toBeVisible();

    for (const url of urls) expect(url).not.toContain('23125');
    expect(await browserTraces(page)).not.toContain('23125');
    expect(await noHScroll(page)).toBe(true);

    // Der Beleg bleibt und sagt, dass die Kundendaten gelöscht sind (ADR 0066 Abschnitt 4).
    await page.goto('/');
    await page.getByRole('link', { name: 'Heute', exact: true }).click();
    await page.getByRole('button', { name: `Bestellung ${number} öffnen` }).click();
    const receipt = page.getByRole('dialog');
    await expect(receipt.getByText('Kundendaten gelöscht', { exact: true })).toBeVisible();
    await expect(receipt.getByText('Summe', { exact: true })).toBeVisible();
    await expect(receipt).not.toContainText('Büro Testfirma');
  });

  test('löscht nichts, solange eine Bestellung offen ist, und per Bestellnummer genau eine Bestellung', async ({
    page,
  }) => {
    await openCustomerData(page, seed);

    await searchPhone(page, OPEN_PHONE);
    await expect(resultHeading(page, `Gespeichert zu ${OPEN_PHONE}`)).toBeVisible();
    await main(page).getByRole('button', { name: 'Alles löschen', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
    await expect(dialog.getByRole('alert')).toContainText('noch offen');
    await expect(dialog.getByRole('alert')).toContainText('Es wurde nichts gelöscht.');
    await dialog.getByRole('button', { name: 'Zurück' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      main(page).getByRole('button', { name: 'Alles löschen', exact: true }),
    ).toBeFocused();
    await expect(resultHeading(page, `Gespeichert zu ${OPEN_PHONE}`)).toBeVisible();

    await searchPhone(page, HANDED_OVER_PHONE);
    const order = main(page).getByRole('heading', { level: 4, name: /^Bestellung \d+/ });
    await expect(order).toHaveCount(1);
    const number = /^Bestellung (\d+)/.exec((await order.textContent()) ?? '')?.[1];
    if (number === undefined) throw new Error('Bestellnummer nicht gefunden');

    await main(page)
      .getByRole('group', { name: 'Suchen nach' })
      .getByRole('button', { name: 'Bestellnummer' })
      .click();
    await main(page).getByLabel('Bestellnummer', { exact: true }).fill(`0${number}`);
    await main(page).getByRole('button', { name: 'Suchen', exact: true }).click();
    await expect(resultHeading(page, `Gespeichert zu Bestellung ${number}`)).toBeVisible();
    await main(page)
      .getByRole('button', { name: new RegExp(`^Löschen.*Kundendaten der Bestellung ${number}$`) })
      .click();
    await page
      .getByRole('dialog', { name: 'Kundendaten dieser Bestellung löschen?' })
      .getByRole('button', { name: 'Endgültig löschen' })
      .click();
    await expect(resultHeading(page, 'Kundendaten der Bestellung gelöscht')).toBeVisible();

    await searchPhone(page, HANDED_OVER_PHONE);
    await expect(resultHeading(page, 'Nichts gespeichert')).toBeVisible();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`findet eine Rufnummer, die nur auf einem Rückruf steht, und löscht ihn (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      seed = seedAndRead('seed:callbacks');
      await openCustomerData(page, seed);
      await searchPhone(page, CALLBACK_PHONE);
      await expect(resultHeading(page, `Gespeichert zu ${CALLBACK_PHONE}`)).toBeVisible();
      await expect(
        main(page).getByText('Kein Kundeneintrag · 0 Bestellungen · 1 Rückruf mit Kundendaten'),
      ).toBeVisible();
      await expect(
        main(page).getByRole('heading', { level: 4, name: /^Rückruf vom/ }),
      ).toContainText('noch offen');
      await expectNoAxeViolations(page);
      for (const width of [320, 360, 1138]) {
        await page.setViewportSize({ width, height: 712 });
        expect(await noHScroll(page), `${width} px`).toBe(true);
      }

      await main(page).getByRole('button', { name: 'Alles löschen', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Alles zu dieser Rufnummer löschen?' });
      await expect(dialog).toContainText('nicht mehr unter „Zurückrufen“');
      await expectNoAxeViolations(page);
      await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
      await expect(main(page).getByText('1 Rückruf ist gelöscht.')).toBeVisible();

      await searchPhone(page, CALLBACK_PHONE);
      await expect(resultHeading(page, 'Nichts gespeichert')).toBeVisible();
    });
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`ist barrierefrei mit Ergebnis und offenem Blatt (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await openCustomerData(page, seed);
      await expectNoAxeViolations(page);

      await searchPhone(page, DELIVERED_PHONE);
      await expect(resultHeading(page, `Gespeichert zu ${DELIVERED_PHONE}`)).toBeVisible();
      await expectNoAxeViolations(page);

      await main(page).getByRole('button', { name: 'Alles löschen', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  test('verkürzt eine Löschfrist erst nach der Rückfrage; der Wert gilt auch nach dem Neuladen', async ({
    page,
  }) => {
    await openCustomerData(page, seed);
    const periods = page.getByRole('region', { name: 'Löschfristen' });
    await expect(periods.getByText('24 Monate nach der letzten Bestellung')).toBeVisible();
    await periods.getByRole('button', { name: /Frist Kundeneintrag/ }).click();
    const edit = page.getByRole('dialog', { name: 'Frist für den Kundeneintrag' });
    await expect(edit.getByLabel('Monate')).toHaveValue('24');
    await edit.getByLabel('Monate').fill('12');
    await edit.getByRole('button', { name: 'Speichern' }).click();

    const confirm = page.getByRole('dialog', { name: 'Frist verkürzen?' });
    await expect(confirm).toContainText('von 24 auf 12 Monate');
    await expect(confirm).toContainText('nächste tägliche Lauf');
    await expect(confirm.getByText('Lässt sich nicht rückgängig machen.')).toBeVisible();
    await expectNoAxeViolations(page);
    await confirm.getByRole('button', { name: 'Frist verkürzen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(periods.getByText('12 Monate nach der letzten Bestellung')).toBeVisible();
    await expect(periods.getByRole('button', { name: /Frist Kundeneintrag/ })).toBeFocused();

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Kundendaten', level: 1 })).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Löschfristen' })
        .getByText('12 Monate nach der letzten Bestellung'),
    ).toBeVisible();
  });

  test('läuft ohne waagerechten Überlauf von 360 bis 1280 px', async ({ page }) => {
    await openCustomerData(page, seed);
    await searchPhone(page, DELIVERED_PHONE);
    await expect(resultHeading(page, `Gespeichert zu ${DELIVERED_PHONE}`)).toBeVisible();
    for (const width of [360, 768, 1138, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await noHScroll(page), `${width} px`).toBe(true);
    }
  });
});
