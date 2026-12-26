import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { devices, expect, test, type Locator, type Page, type Response } from '@playwright/test';
import { acknowledgeAll } from './live-aufbau.js';
import { extrasCollapse, extrasToggle } from './extras-liste.js';

// Tipp-Schutz auf einem Tablet mit Touchscreen (Galaxy Tab S4, Chromium): Vorschlagskasten, Schleier
// und Blatt tragen `touch-action: manipulation` (keine Doppeltipp-Lupe, keine Klickverzögerung). Ein
// echter Touch-Einzeltipp im Blatt wirkt; ein Doppeltipp auf „Trotzdem anlegen“ ergibt höchstens eine
// Bestellung in der Übersicht. Ein Doppeltipp auf eine Position öffnet ihr Blatt und löst darin nichts
// aus; über die Tastatur legt Enter auf „Trotzdem anlegen“ an. Ein Doppeltipp auf „Erledigt“ im Blatt
// eines Rückrufs öffnet nicht den nächsten und nimmt nichts zurück; einer auf „Ansehen“ oder „Übergeben“
// löst in dem, was aufgeht, nichts aus. Geräte-Code und PIN kommen aus der Seed-Ausgabe. Keine festen
// Wartezeiten. Namen, Rufnummern und Adressen erfunden.

// Auf Dateiebene: das Gerät bringt `defaultBrowserType` mit, das nur hier oder in der Konfiguration
// gesetzt werden darf.
test.use({ ...devices['Galaxy Tab S4'] });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geräte-Code und eine Annahme-Person aus der Ausgabe.
function seedAndRead(script: 'seed' | 'seed:callbacks' = 'seed'): SeedData {
  const out = execSync(`pnpm ${script}`, { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());

  let person: SeedPerson | undefined;
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim());
    const displayName = match?.[1];
    const pin = match?.[2];
    if (displayName === undefined || pin === undefined) continue;
    person = { displayName, pin };
    break;
  }
  const codeLine = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (codeLine === undefined) throw new Error('Geräte-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');

  return { deviceCode: codeLine.trim(), person };
}

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Richtet das Gerät ein, meldet die Annahme-Person an und wartet auf die geladene Übersicht.
async function signIn(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();

  await page
    .getByRole('button', {
      name: new RegExp(data.person.displayName.replace(/[()]/g, '\\$&'), 'i'),
    })
    .click();
  await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
  await enterPin(page, data.person.pin);

  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

// Öffnet „Neue Bestellung“ als Lieferung über den Kopfknopf und wartet auf die geladene Karte.
async function openDelivery(page: Page): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Lieferung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

const FUNGHI = 'Pizza Funghi (erfunden)';
const ALTDORF = 'Altdorf (erfunden)';
// Der Eintrag der Zonenauswahl: Name, PLZ dahinter (ADR 0053).
const ALTDORF_OPTION = `${ALTDORF} · 99911`;
const MINIMUM_SHEET_TITLE = 'Unter dem Mindestbestellwert — trotzdem anlegen?';

function funghiLarge(page: Page): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  return page.getByRole('region', { name: 'Karte' }).getByRole('button', {
    name: new RegExp(`^23 ${FUNGHI.replace(/[()]/g, '\\$&')}, groß `),
  });
}

function placeField(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Zone' });
}

function streetBox(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Straße', exact: true });
}

function streetSuggestions(page: Page): Locator {
  return page.getByRole('listbox', { name: 'Straßenvorschläge' });
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

// Doppeltipp mit dem Finger auf die Mitte eines Elements.
async function doubleTap(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  if (box === null) throw new Error('Ziel des Doppeltipps nicht sichtbar');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
}

function createButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Bestellung anlegen' });
}

function isPreviewUrl(url: string, method: string): boolean {
  return url.endsWith('/api/orders/preview') && method === 'POST';
}

// Vorschau mit gewähltem Ort: Eine Lieferung fragt schon ohne Ort, diese Antwort kann noch unterwegs sein.
function isPreviewWithPlace(res: Response): boolean {
  return (
    isPreviewUrl(res.url(), res.request().method()) &&
    (res.request().postData() ?? '').includes('"delivery_address"')
  );
}

// Schritt „Kunde und Adresse“ über „Weiter“ im Zettel, falls er noch nicht offen ist.
async function toAddressStep(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde und Adresse$/ });
  if ((await next.count()) > 0) await next.tap();
  await expect(placeField(page)).toBeVisible();
}

// Berechneter Wert von `touch-action` aller Elemente zu einem Selektor; leer, wenn es keins gibt.
async function touchActions(page: Page, selector: string): Promise<string[]> {
  return page.evaluate(
    (sel) =>
      Array.from(document.querySelectorAll(sel)).map((el) => getComputedStyle(el).touchAction),
    selector,
  );
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Tipp-Schutz auf dem Tablet', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Vorschlagskasten, Schleier und Blatt tragen touch-action: manipulation', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openDelivery(page);
    await funghiLarge(page).tap();
    await toAddressStep(page);

    await streetBox(page).fill('Lin');
    await expect(streetSuggestions(page).getByRole('option').first()).toBeVisible();
    // `touch-action` erbt nicht: Kasten und Zeilen tragen es je selbst.
    for (const selector of ['.sug', '.sug__opt']) {
      const values = await touchActions(page, selector);
      expect(values.length, selector).toBeGreaterThan(0);
      expect(new Set(values), selector).toEqual(new Set(['manipulation']));
    }

    // Blatt öffnen: Mindestwert unterschritten, „Bestellung anlegen“ fragt nach.
    await streetBox(page).press('Escape');
    await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
    const preview = page.waitForResponse(isPreviewWithPlace);
    await placeField(page).selectOption({ label: ALTDORF_OPTION });
    await preview;
    await createButton(page).tap();
    // Ohne Name und Rufnummer nennt die Überschrift auch die fehlenden Angaben.
    await expect(page.getByRole('dialog', { name: /trotzdem anlegen\?$/ })).toBeVisible();

    const scrims = await touchActions(page, '.scrim');
    expect(scrims.length).toBeGreaterThan(0);
    expect(new Set(scrims)).toEqual(new Set(['manipulation']));
    const sheets = await touchActions(page, '.sheet');
    expect(sheets.length).toBeGreaterThan(0);
    expect(new Set(sheets)).toEqual(new Set(['manipulation']));
  });

  test('ein echter Touch-Einzeltipp im Blatt wirkt; ein Doppeltipp auf „Trotzdem anlegen“ erzeugt höchstens eine Bestellung', async ({
    page,
  }) => {
    const name = 'Doppeltipp Probe (erfunden)';
    await signIn(page, seed);
    await openDelivery(page);
    await funghiLarge(page).tap();
    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 811');
    await toAddressStep(page);
    await page.getByRole('textbox', { name: /^Name/ }).fill(name);
    await streetBox(page).fill('Linienweg (erfunden)');
    await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
    // Lieferung mit Straße: „Adresse merken?“ mit Nein beantworten, sonst nennt das Blatt auch die offene Frage (ADR 0066, FA-05 T3).
    await page
      .getByRole('group', { name: 'Adresse merken?' })
      .getByRole('button', { name: 'Nein' })
      .click();
    const preview = page.waitForResponse(isPreviewWithPlace);
    await placeField(page).selectOption({ label: ALTDORF_OPTION });
    await preview;

    await createButton(page).tap();
    const sheet = page.getByRole('dialog', { name: MINIMUM_SHEET_TITLE });
    await expect(sheet).toBeVisible();

    // Der erste Tipp des Doppeltipps ist ein echter Einzeltipp im Blatt und legt an.
    const created = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST',
    );
    await doubleTap(page, sheet.getByRole('button', { name: 'Trotzdem anlegen' }));
    expect((await created).status()).toBe(201);

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    const lane = page.getByRole('region', { name: /^Lieferungen\b/ });
    await expect(lane.getByRole('listitem').filter({ hasText: name })).toHaveCount(1);
  });

  test('Doppeltipp auf eine Position öffnet ihr Blatt und löst darin nichts aus', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openDelivery(page);
    await funghiLarge(page).tap();
    const positions = ticket(page).getByRole('list', { name: 'Positionen' });
    await expect(positions).toContainText(`23 ${FUNGHI}, groß`);

    // Nahe am linken Rand der Position: dort liegt nach dem Öffnen eher der Schleier als das Blatt.
    const line = ticket(page)
      .getByRole('button', { name: /: Extras und Notiz$/ })
      .first();
    // Hochkant steht der Zettel unter der Karte, mit dem Hinweis über klingelnde Bestellungen unterhalb des Bilds.
    await line.scrollIntoViewIfNeeded();
    const box = await line.boundingBox();
    if (box === null) throw new Error('Position nicht sichtbar');
    const x = box.x + 8;
    const y = box.y + box.height / 2;
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);

    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('heading', { name: `23 ${FUNGHI}` })).toBeVisible();
    // Der zweite Tipp hatte ein wirksames Ziel: Schleier, „Fertig“ oder „Position entfernen“.
    const hit = await page.evaluate(
      ([px, py]) => {
        const el = document.elementFromPoint(px ?? 0, py ?? 0);
        if (el === null) return 'nichts';
        if (el.closest('.scrim') !== null) return 'scrim';
        const button = el.closest('button');
        return button?.textContent?.trim() ?? el.tagName;
      },
      [x, y],
    );
    expect(['scrim', 'Fertig', 'Position entfernen']).toContain(hit);
    // Kein Extra gewählt: Der zugeklappte Knopf nennt jede Wahl; aufgeklappt ist kein Kästchen angehakt.
    const toggle = extrasToggle(sheet);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveText('+ Extra hinzufügen');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(extrasCollapse(sheet)).toHaveAttribute('aria-expanded', 'true');
    await expect(sheet.getByRole('checkbox').first()).toBeVisible();
    await expect(sheet.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await expect(positions).toContainText(`23 ${FUNGHI}, groß`);
  });

  test('Tastatur im Blatt: Tab zu „Trotzdem anlegen“, Enter legt an', async ({ page }) => {
    await signIn(page, seed);
    // Klingelt es, steht im Blatt zuerst „1 Minute stumm“; geprüft wird hier die Rückfrage selbst.
    await acknowledgeAll(page);
    await openDelivery(page);
    await funghiLarge(page).tap();
    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 812');
    await toAddressStep(page);
    await page.getByRole('textbox', { name: /^Name/ }).fill('Tastaturprobe Blatt (erfunden)');
    await streetBox(page).fill('Linienweg (erfunden)');
    await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
    // Lieferung mit Straße: „Adresse merken?“ mit Nein beantworten, sonst nennt das Blatt auch die offene Frage (ADR 0066, FA-05 T3).
    await page
      .getByRole('group', { name: 'Adresse merken?' })
      .getByRole('button', { name: 'Nein' })
      .click();
    const preview = page.waitForResponse(isPreviewWithPlace);
    await placeField(page).selectOption({ label: ALTDORF_OPTION });
    await preview;

    await createButton(page).focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: MINIMUM_SHEET_TITLE });
    await expect(sheet.getByRole('heading', { name: MINIMUM_SHEET_TITLE })).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(sheet.getByRole('button', { name: 'Trotzdem anlegen' })).toBeFocused();
    const created = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST',
    );
    await page.keyboard.press('Enter');
    expect((await created).status()).toBe(201);
  });
});

// Der Text des Knopfs, der an dieser Stelle oben liegt; `null`, wenn dort keiner ist.
function buttonAt(page: Page, x: number, y: number): Promise<string | null> {
  return page.evaluate(
    ([px, py]) =>
      document
        .elementFromPoint(px ?? 0, py ?? 0)
        ?.closest('button')
        ?.textContent?.trim() ?? null,
    [x, y],
  );
}

// Doppeltipp mit dem Finger auf einen Knopf, der etwas öffnet. Meldet, was der Browser danach an den Server schickt
// (außer Abfragen), und welcher Knopf jetzt an derselben Stelle liegt.
async function doubleTapOpens(page: Page, opener: Locator) {
  await opener.scrollIntoViewIfNeeded();
  const box = await opener.boundingBox();
  if (box === null) throw new Error('nichts zum Antippen');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') sent.push(new URL(request.url()).pathname);
  });
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  return { sent, under: () => buttonAt(page, x, y) };
}

test.describe('Annahme · Tipp-Schutz beim Rückruf', () => {
  test.beforeAll(() => {
    seed = seedAndRead('seed:callbacks');
  });

  // Quer liegt unter „Erledigt“ eine Zeile der Liste.
  for (const size of [
    { width: 1280, height: 800 },
    { width: 1138, height: 712 },
  ]) {
    test(`Doppeltipp auf „Erledigt“ trifft nichts darunter (${size.width} × ${size.height})`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const resolves: string[] = [];
      page.on('request', (request) => {
        if (request.url().endsWith('/resolve')) resolves.push(request.url());
      });
      await signIn(page, seed);
      const calls = page.getByRole('region', { name: 'Zurückrufen' });
      const rows = calls.getByRole('listitem');
      await expect(rows).toHaveCount(3);
      await rows
        .first()
        .getByRole('button', { name: /^Ansehen/ })
        .tap();
      const done = page
        .getByRole('dialog', { name: /^Rückruf von/ })
        .getByRole('button', { name: 'Erledigt' });
      const box = await done.boundingBox();
      if (box === null) throw new Error('„Erledigt“ nicht sichtbar');
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);

      const undo = page.getByRole('button', { name: /^Rückgängig/ });
      await expect(undo).toBeFocused();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(rows).toHaveCount(2);
      expect(resolves).toEqual([]);
      expect(await buttonAt(page, x, y), 'unter dem zweiten Tipp liegt kein Knopf').not.toBeNull();

      // Kurz danach wirkt ein Tipp wieder: „Rückgängig“ holt den Rückruf zurück.
      await expect(async () => {
        if ((await rows.count()) < 3) await undo.tap({ timeout: 500 });
        await expect(rows).toHaveCount(3, { timeout: 500 });
      }).toPass();
      expect(resolves).toEqual([]);
    });
  }

  // Je Größe liegt der Knopf, der sofort wirkt, genau unter dem Finger.
  for (const size of [
    { width: 1280, height: 800 },
    { width: 1138, height: 712 },
  ]) {
    test(`Doppeltipp auf „Ansehen“ erledigt den Rückruf nicht (${size.width} × ${size.height})`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await signIn(page, seed);
      const calls = page.getByRole('region', { name: 'Zurückrufen' });
      const { sent, under } = await doubleTapOpens(
        page,
        calls.getByRole('button', { name: /^Ansehen.*030 23125 101/ }),
      );

      const sheet = page.getByRole('dialog', { name: /^Rückruf von/ });
      await expect(sheet.getByRole('heading', { level: 2 })).toBeFocused();
      expect(await under()).toBe('Erledigt');
      await expect(page.getByRole('button', { name: /^Rückgängig/ })).toHaveCount(0);

      // Danach wirkt ein Tipp wieder.
      await sheet.getByRole('button', { name: 'Schließen' }).tap();
      await expect(sheet).toHaveCount(0);
      await expect(calls.getByRole('listitem')).toHaveCount(3);
      expect(sent).toEqual([]);
    });
  }

  for (const { width, height, step } of [
    { width: 1280, height: 800, step: 'übergeben' },
    { width: 1138, height: 712, step: 'abgeholt' },
  ]) {
    test(`Doppeltipp bestätigt die Rückfrage „Ja, ${step}“ nicht (${width} × ${height})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await signIn(page, seed);
      const lane = page.getByRole('region', { name: 'Abholung und Mitnehmen' });
      const opener = lane.getByRole('button', { name: new RegExp(`^${step} ,`, 'i') }).first();
      const { sent, under } = await doubleTapOpens(page, opener);

      const question = page.getByRole('alertdialog');
      const cancel = question.getByRole('button', { name: 'Abbrechen' });
      await expect(cancel).toBeFocused();
      expect(await under()).toBe(`Ja, ${step}`);

      await cancel.tap();
      await expect(question).toHaveCount(0);
      await expect(opener).toBeVisible();
      expect(sent).toEqual([]);
    });
  }

  test('Doppeltipp auf „Lieferung“ im Kopf: Der Fokus bleibt im Suchfeld', async ({ page }) => {
    await signIn(page, seed);
    const head = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
    await doubleTap(page, head.getByRole('button', { name: /Lieferung/ }));

    await expect(page).toHaveURL(/\/neu$/);
    await expect(page.getByRole('searchbox')).toBeFocused();
  });
});
