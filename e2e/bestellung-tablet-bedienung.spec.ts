import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import {
  devices,
  expect,
  test,
  type Cookie,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';

// „Neue Bestellung“ flüssig bedienen, am Pilotgerät (Galaxy Tab S4 quer, installierte App 1280 × 755),
// im echten Browser gegen den echten Server, mit Maus und mit dem Finger:
//
// - Ein Vorschlag der Straße, angetippt: Fokus auf der Hausnummer, Liste zu.
// - Steht der Fokus in einem Eingabefeld, nehmen ihm die Knöpfe „Eins mehr“ und „Eins weniger“ am Zettel
//   den Fokus nicht, und die Menge ändert sich trotzdem. Das Feld verliert den Fokus auch nicht kurz: am
//   Gerät klappte die Tastatur sonst zu und wieder auf. Mit Tastatur bekommt der Knopf den Fokus wie
//   gewohnt, ebenso ohne Fokus in einem Feld. Knöpfe, die ein Blatt öffnen, „Weiter“ und „Bestellung
//   anlegen“ nehmen ihn weiter.
// - Die Bestätigung bei Mitnehmen nennt den Aufruf über die Nummer, bei Abholung ohne Name „ohne Name“.
// - Ein Artikel „momentan aus“ sperrt „Bestellung anlegen“ vorab. Die Karte der Testdaten hat keinen
//   solchen Artikel auf dem Zettel, deshalb antwortet die Vorschau hier abgefangen; die Regel selbst
//   gehört dem Server.
// - Nach „Zurück zum Ausfüllen“ steht der Hinweis am ersten leeren Feld, auch mit offener Tastatur.
//
// Grenze dieser Tests: Playwright hat keine Bildschirmtastatur. Ob sie am Gerät wirklich offen bleibt,
// zeigt nur das Gerät; hier zählt, dass das Feld den Fokus nie abgibt. Geräte-Code und PIN kommen aus der
// Seed-Ausgabe. Keine festen Wartezeiten. Namen und Rufnummern erfunden.

// Auf Dateiebene: das Gerät bringt `defaultBrowserType` mit, das nur hier oder in der Konfiguration
// gesetzt werden darf.
test.use({
  ...devices['Galaxy Tab S4'],
  viewport: { width: 1280, height: 755 },
  deviceScaleFactor: 1.5,
});

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Mit offener Tastatur am Pilotgerät gemessen (Q79).
const KEYBOARD = { width: 1280, height: 400 };

const FUNGHI = 'Pizza Funghi (erfunden)';
const REASON_END = 'ist inzwischen aus. Entfernen oder ersetzen.';

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geräte-Code und eine Annahme-Person aus der Ausgabe.
function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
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

// Sitzung des ersten Anmeldens dieser Datei. Jedes neue Anmelden liefe in die Anmelde-Drossel des Servers
// (ADR 0036), um die es hier nicht geht.
let sessionCookies: Cookie[] | undefined;

async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    return;
  }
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
  sessionCookies = await page.context().cookies();
}

type OrderTypeLabel = 'Lieferung' | 'Abholung' | 'Mitnehmen';

// Öffnet „Neue Bestellung“ über den Kopfknopf der Bestellart. Danach steht der Fokus im Suchfeld.
async function openNewOrder(page: Page, typeLabel: OrderTypeLabel): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: new RegExp(typeLabel) }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
  await expect(searchBox(page)).toBeFocused();
}

function searchBox(page: Page): Locator {
  return page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function funghiLarge(page: Page): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  return page.getByRole('region', { name: 'Karte' }).getByRole('button', {
    name: new RegExp(`^23 ${FUNGHI.replace(/[()]/g, '\\$&')}, groß `),
  });
}

function quantityGroup(page: Page): Locator {
  return ticket(page).getByRole('group', { name: /^Menge 23 / });
}

function plusButton(page: Page): Locator {
  return quantityGroup(page).getByRole('button', { name: 'Eins mehr' });
}

function minusButton(page: Page): Locator {
  return quantityGroup(page).getByRole('button', { name: 'Eins weniger' });
}

function removeButton(page: Page): Locator {
  return quantityGroup(page).getByRole('button', { name: 'Entfernen' });
}

async function expectQuantity(page: Page, quantity: number): Promise<void> {
  await expect(quantityGroup(page).getByText(/^\d+$/)).toHaveText(String(quantity));
}

function phoneField(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Rufnummer/ });
}

function nameField(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Name/ });
}

function nextButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: /^Weiter/ });
}

function createButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Bestellung anlegen' });
}

function confirmationHeading(page: Page): Locator {
  return page.getByRole('heading', { name: /^Bestellung .+ angelegt$/ });
}

function confirmation(page: Page): Locator {
  return page.getByRole('region', { name: /^Bestellung .+ angelegt$/ });
}

async function orderNumberOnConfirmation(page: Page): Promise<string> {
  const heading = confirmationHeading(page);
  await expect(heading).toBeVisible();
  const match = /^Bestellung (.+) angelegt$/.exec(((await heading.textContent()) ?? '').trim());
  if (match?.[1] === undefined) throw new Error('Bestellnummer nicht lesbar');
  return match[1];
}

function isPreview(res: Response): boolean {
  return res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST';
}

function isDetail(res: Response): boolean {
  return (
    /\/api\/orders\/[0-9a-f-]{36}$/.test(new URL(res.url()).pathname) &&
    res.request().method() === 'GET'
  );
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function euroPattern(cents: number): string {
  return EURO.format(cents / 100)
    .replace(/\s/g, ' ')
    .replace(/[.]/g, '\\.')
    .replace(' ', '\\s*');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Betrag aus der Antwort des Servers, ohne ein eigenes Schema nachzubauen.
function totalCentsOf(body: unknown): number {
  const value: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'total_cents') : undefined;
  if (typeof value !== 'number') throw new Error('Antwort ohne total_cents');
  return value;
}

async function centerOf(target: Locator): Promise<{ readonly x: number; readonly y: number }> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (box === null) throw new Error('Ziel nicht sichtbar');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

interface PointerKind {
  readonly label: string;
  tap(page: Page, target: Locator): Promise<void>;
}

const POINTERS: readonly PointerKind[] = [
  {
    label: 'Maus',
    async tap(page, target) {
      const { x, y } = await centerOf(target);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.up();
    },
  },
  {
    label: 'Finger',
    async tap(page, target) {
      const { x, y } = await centerOf(target);
      await page.touchscreen.tap(x, y);
    },
  },
];

// Merkt am Feld, ob es den Fokus auch nur kurz abgibt.
async function watchBlur(field: Locator): Promise<void> {
  await field.evaluate((el) => {
    el.addEventListener('blur', () => el.setAttribute('data-test-blurred', 'true'));
  });
}

async function expectKeptFocus(field: Locator): Promise<void> {
  await expect(field).toBeFocused();
  await expect(field).not.toHaveAttribute('data-test-blurred', 'true');
}

// Maustaste unten: der Fokus wechselt beim Drücken, die Wirkung kommt erst beim Loslassen.
async function pressDown(page: Page, target: Locator): Promise<void> {
  const { x, y } = await centerOf(target);
  await page.mouse.move(x, y);
  await page.mouse.down();
}

async function onePizzaOnTicket(page: Page, typeLabel: OrderTypeLabel = 'Abholung'): Promise<void> {
  await openNewOrder(page, typeLabel);
  await funghiLarge(page).click();
  await expectQuantity(page, 1);
}

async function twoPizzasOnTicket(page: Page): Promise<void> {
  await onePizzaOnTicket(page);
  await plusButton(page).click();
  await expectQuantity(page, 2);
}

// Die Vorschau meldet die erste Position als „aus“, wie der Server es täte.
async function previewSaysItemOff(page: Page): Promise<void> {
  await page.route('**/api/orders/preview', async (route) => {
    await route.fulfill({
      json: {
        quote: {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error: 'item_unavailable', item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error: 'item_unavailable' },
        contact_name_expected: true,
        combo_suggestions: [],
        chosen_combos: { ok: true, groups: [] },
        manual_total: null,
        time: {
          now: { open: true },
          raster_minutes: [],
          preselected_minutes: null,
          requested: null,
        },
      },
    });
  });
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

let seed: SeedData;

test.beforeAll(() => {
  seed = seedAndRead();
});

test.describe('Annahme · Neue Bestellung · Straße weiter zur Hausnummer', () => {
  for (const pointer of POINTERS) {
    test(`${pointer.label}: Vorschlag antippen übernimmt ihn, Fokus auf der Hausnummer, Liste zu`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await onePizzaOnTicket(page, 'Lieferung');
      await nextButton(page).click();
      const street = page.getByRole('combobox', { name: 'Straße', exact: true });
      await street.fill('Lin');
      const list = page.getByRole('listbox', { name: 'Straßenvorschläge' });
      const first = list.getByRole('option').first();
      await expect(first).toBeVisible();
      const chosen = ((await first.textContent()) ?? '').split(',')[0]?.trim() ?? '';
      expect(chosen).not.toBe('');

      await pointer.tap(page, first);

      await expect(street).toHaveValue(chosen);
      await expect(page.getByRole('textbox', { name: /^Hausnummer/ })).toBeFocused();
      await expect(list).toHaveCount(0);
      await expect(street).toHaveAttribute('aria-expanded', 'false');
    });
  }
});

test.describe('Annahme · Neue Bestellung · Mengen-Knöpfe lassen die Tastatur offen', () => {
  for (const pointer of POINTERS) {
    test(`${pointer.label}: „Eins mehr“ und „Eins weniger“ lassen den Fokus im Suchfeld, die Menge ändert sich`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await twoPizzasOnTicket(page);
      await searchBox(page).focus();
      await watchBlur(searchBox(page));

      await pointer.tap(page, plusButton(page));
      await expectQuantity(page, 3);
      await expectKeptFocus(searchBox(page));

      await pointer.tap(page, minusButton(page));
      await expectQuantity(page, 2);
      await expectKeptFocus(searchBox(page));

      // Weitertippen landet im Suchfeld.
      await page.keyboard.type('2');
      await expect(searchBox(page)).toHaveValue('2');
    });

    test(`${pointer.label}: „Entfernen“ bei Menge 1 lässt den Fokus im Suchfeld`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await onePizzaOnTicket(page);
      await searchBox(page).focus();
      await watchBlur(searchBox(page));

      await pointer.tap(page, removeButton(page));

      await expect(quantityGroup(page)).toHaveCount(0);
      await expectKeptFocus(searchBox(page));
    });

    test(`${pointer.label}: „Eins mehr“ lässt den Fokus auch in der Rufnummer und im Namen`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await onePizzaOnTicket(page);

      await phoneField(page).focus();
      await watchBlur(phoneField(page));
      await pointer.tap(page, plusButton(page));
      await expectQuantity(page, 2);
      await expectKeptFocus(phoneField(page));

      // Taste statt Tipp: „Eins mehr“ liegt danach an derselben Stelle (Tipp-Schutz).
      await nextButton(page).press('Enter');
      await nameField(page).focus();
      await watchBlur(nameField(page));
      await pointer.tap(page, plusButton(page));
      await expectQuantity(page, 3);
      await expectKeptFocus(nameField(page));
    });

    test(`${pointer.label}, 1280 × 400: der Modus „Tastatur offen“ bleibt beim Tipp auf „Eins mehr“ stehen`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await onePizzaOnTicket(page);
      await searchBox(page).focus();
      await page.setViewportSize(KEYBOARD);
      await expect(page.getByRole('banner')).toBeHidden();
      await watchBlur(searchBox(page));

      await pointer.tap(page, plusButton(page));

      await expectQuantity(page, 2);
      await expectKeptFocus(searchBox(page));
      await expect(page.getByRole('banner')).toBeHidden();
    });

    test(`${pointer.label}: ohne Fokus in einem Feld bekommt „Eins mehr“ den Fokus wie gewohnt`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await onePizzaOnTicket(page);
      await searchBox(page).blur();
      await expect(searchBox(page)).not.toBeFocused();

      await pointer.tap(page, plusButton(page));

      await expectQuantity(page, 2);
      await expect(plusButton(page)).toBeFocused();
    });

    test(`${pointer.label}: die Position antippen öffnet ihr Blatt, der Fokus wandert hinein`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await onePizzaOnTicket(page);
      await searchBox(page).focus();

      await pointer.tap(page, ticket(page).getByRole('button', { name: /: Extras und Notiz$/ }));

      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(searchBox(page)).not.toBeFocused();
      await expect
        .poll(() =>
          page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null),
        )
        .toBe(true);
    });

    test(`${pointer.label}: die Summe antippen öffnet das Blatt, der Fokus wandert hinein`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      const preview = page.waitForResponse(isPreview);
      await funghiLarge(page).click();
      await preview;
      const sum = ticket(page).getByRole('button', { name: /Gesamtpreis ändern$/ });
      await expect(sum).toBeVisible();
      await searchBox(page).focus();

      await pointer.tap(page, sum);

      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(searchBox(page)).not.toBeFocused();
    });

    test(`${pointer.label}: „Weiter“ nimmt dem Suchfeld den Fokus, er geht auf den nächsten Schritt`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await onePizzaOnTicket(page);
      await searchBox(page).focus();

      await pointer.tap(page, nextButton(page));

      await expect(page.getByRole('heading', { name: 'Kunde' })).toBeFocused();
    });
  }

  test('Tastatur: von der Rufnummer per Tab auf „Eins mehr“, Enter und Leertaste ändern die Menge, der Knopf behält den Fokus', async ({
    page,
  }) => {
    await signIn(page, seed);
    await onePizzaOnTicket(page);
    await phoneField(page).focus();

    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Tab');
      const reached = await plusButton(page).evaluate((el) => el === document.activeElement);
      if (reached) break;
    }
    await expect(plusButton(page)).toBeFocused();

    await page.keyboard.press('Enter');
    await expectQuantity(page, 2);
    await expect(plusButton(page)).toBeFocused();

    await page.keyboard.press('Space');
    await expectQuantity(page, 3);
    await expect(plusButton(page)).toBeFocused();
  });

  test('Klick ohne Antippen (Vorleser): die Menge ändert sich, das Feld behält den Fokus', async ({
    page,
  }) => {
    await signIn(page, seed);
    await onePizzaOnTicket(page);
    await searchBox(page).focus();

    await plusButton(page).dispatchEvent('click');

    await expectQuantity(page, 2);
    await expect(searchBox(page)).toBeFocused();
  });

  test('Maus: beim Drücken auf „Weiter“ wechselt der Fokus auf den Knopf', async ({ page }) => {
    await signIn(page, seed);
    await onePizzaOnTicket(page);
    await searchBox(page).focus();

    await pressDown(page, nextButton(page));
    await expect(nextButton(page)).toBeFocused();
    await page.mouse.up();
  });

  test('Maus: beim Drücken auf „Bestellung anlegen“ wechselt der Fokus vom Namen auf den Knopf; danach die Überschrift der Bestätigung', async ({
    page,
  }) => {
    await signIn(page, seed);
    await onePizzaOnTicket(page);
    await phoneField(page).fill('+49 30 23125 961');
    await nextButton(page).click();
    await nameField(page).fill('Tastaturprobe Anlegen (erfunden)');
    await expect(nameField(page)).toBeFocused();

    await pressDown(page, createButton(page));
    await expect(createButton(page)).toBeFocused();
    await page.mouse.up();

    await expect(confirmationHeading(page)).toBeFocused();
  });
});

test.describe('Annahme · Neue Bestellung · Bestätigung je Bestellart', () => {
  async function createdDirectly(page: Page): Promise<number> {
    const read = page.waitForResponse(isDetail);
    await createButton(page).click();
    return totalCentsOf(await (await read).json());
  }

  // „Weiter“ davor mit der Taste, sonst gälte „Bestellung anlegen“ als Doppeltipp (Tipp-Schutz).
  async function createdThroughSheet(page: Page): Promise<number> {
    const read = page.waitForResponse(isDetail);
    await createButton(page).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Trotzdem anlegen/ })
      .click();
    return totalCentsOf(await (await read).json());
  }

  test('Mitnehmen mit Name: „Aufruf über Nummer N (Name)“, dann die Summe', async ({ page }) => {
    const name = 'Probe Aufruf (erfunden)';
    await signIn(page, seed);
    await onePizzaOnTicket(page, 'Mitnehmen');
    await nextButton(page).click();
    await nameField(page).fill(name);

    const total = await createdDirectly(page);

    const orderNumber = await orderNumberOnConfirmation(page);
    await expect(confirmation(page)).toContainText(
      new RegExp(
        `Aufruf über Nummer ${escapeRegExp(orderNumber)} \\(${escapeRegExp(name)}\\) · Summe\\s*${euroPattern(total)}`,
      ),
    );
    await expect(confirmationHeading(page)).toBeFocused();
    await expect(page.getByRole('button', { name: /Nächste Bestellung/ })).toBeVisible();
    await expect(confirmation(page).getByRole('button', { name: 'Zur Übersicht' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fertig' })).toHaveCount(0);
  });

  test('Mitnehmen ohne Name: „Aufruf über Nummer N“ ohne Klammern, dann die Summe', async ({
    page,
  }) => {
    await signIn(page, seed);
    await onePizzaOnTicket(page, 'Mitnehmen');
    await nextButton(page).press('Enter');

    const total = await createdThroughSheet(page);

    const orderNumber = await orderNumberOnConfirmation(page);
    await expect(confirmation(page)).toContainText(
      new RegExp(
        `Aufruf über Nummer ${escapeRegExp(orderNumber)} · Summe\\s*${euroPattern(total)}`,
      ),
    );
  });

  test('Abholung ohne Name: „ohne Name“, dann die Summe', async ({ page }) => {
    await signIn(page, seed);
    await onePizzaOnTicket(page);
    await nextButton(page).press('Enter');

    const total = await createdThroughSheet(page);

    await orderNumberOnConfirmation(page);
    await expect(confirmation(page)).toContainText(
      new RegExp(`ohne Name · Summe\\s*${euroPattern(total)}`),
    );
  });
});

test.describe('Annahme · Neue Bestellung · Artikel „momentan aus“ sperrt vorab', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`${colorScheme}: Knopf gesperrt, Grund sichtbar; axe ohne Verstöße`, async ({ page }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await previewSaysItemOff(page);
      await onePizzaOnTicket(page);
      await nextButton(page).click();

      await expect(createButton(page)).toHaveAttribute('aria-disabled', 'true');
      await expect(createButton(page)).not.toHaveAttribute('disabled');
      await expect(createButton(page)).toHaveAccessibleDescription(new RegExp(REASON_END));
      await expect(ticket(page).getByText(new RegExp(REASON_END))).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  for (const pointer of POINTERS) {
    test(`${pointer.label}: ein Tipp legt nichts an und führt zur Position`, async ({ page }) => {
      const creates: string[] = [];
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/orders' && request.method() === 'POST') {
          creates.push(request.url());
        }
      });
      await signIn(page, seed);
      await previewSaysItemOff(page);
      await onePizzaOnTicket(page);
      await nextButton(page).click();
      await expect(createButton(page)).toHaveAttribute('aria-disabled', 'true');

      await pointer.tap(page, createButton(page));

      await expect(quantityGroup(page)).toBeFocused();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(creates).toEqual([]);
    });
  }

  test('1280 × 400: Grund ganz im Bild, auch mit offener Tastatur', async ({ page }) => {
    await signIn(page, seed);
    await previewSaysItemOff(page);
    await onePizzaOnTicket(page);
    await nextButton(page).click();
    await nameField(page).focus();
    await page.setViewportSize(KEYBOARD);

    await expect(ticket(page).getByText(new RegExp(REASON_END))).toBeInViewport({ ratio: 1 });
  });
});

test.describe('Annahme · Neue Bestellung · Hinweis am Feld nach „Zurück zum Ausfüllen“', () => {
  async function backToFilling(page: Page, phone: string | null): Promise<void> {
    await onePizzaOnTicket(page);
    if (phone !== null) await phoneField(page).fill(phone);
    // Taste statt Tipp: „Bestellung anlegen“ folgt sofort (Tipp-Schutz).
    await nextButton(page).press('Enter');
    await createButton(page).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Zurück zum Ausfüllen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`${colorScheme}: „Name leer.“ steht am Feld und beschreibt es, der Fokus steht dort; ausgefüllt ist der Hinweis weg; axe ohne Verstöße`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await backToFilling(page, '+49 30 23125 962');

      await expect(nameField(page)).toBeFocused();
      await expect(page.getByText('Name leer.', { exact: true })).toBeVisible();
      await expect(nameField(page)).toHaveAccessibleDescription(/Name leer\./);
      await expectNoAxeViolations(page);

      await nameField(page).fill('Probe Hinweis (erfunden)');

      await expect(page.getByText('Name leer.', { exact: true })).toHaveCount(0);
    });
  }

  test('„Rufnummer leer.“ steht an der Rufnummer, wenn der Name ausgefüllt ist', async ({
    page,
  }) => {
    await signIn(page, seed);
    await onePizzaOnTicket(page);
    await nextButton(page).click();
    await nameField(page).fill('Probe Rufnummer (erfunden)');
    await createButton(page).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Zurück zum Ausfüllen' }).click();

    await expect(phoneField(page)).toBeFocused();
    await expect(page.getByText('Rufnummer leer.', { exact: true })).toBeVisible();
    await expect(phoneField(page)).toHaveAccessibleDescription(/Rufnummer leer\./);

    await phoneField(page).fill('+49 30 23125 963');

    await expect(page.getByText('Rufnummer leer.', { exact: true })).toHaveCount(0);
  });

  test('1280 × 400: der Hinweis am fokussierten Feld ist auch mit offener Tastatur ganz im Bild', async ({
    page,
  }) => {
    await signIn(page, seed);
    await backToFilling(page, '+49 30 23125 964');
    await expect(nameField(page)).toBeFocused();

    await page.setViewportSize(KEYBOARD);

    await expect(page.getByText('Name leer.', { exact: true })).toBeInViewport({ ratio: 1 });
  });
});

test.describe('Annahme · Neue Bestellung · abgelehnter Ort nennt den Weg zur Abholung', () => {
  const WAY = 'Oben auf Abholung umstellen.';

  function placeField(page: Page): Locator {
    return page.getByRole('combobox', { name: 'Zone' });
  }

  // Die Vorschau lehnt den Ort ab, wie der Server es täte: die Testdaten bieten nur belieferbare Orte an.
  async function placeRefused(page: Page): Promise<void> {
    await page.route('**/api/orders/preview', async (route) => {
      await route.fulfill({
        json: {
          quote: {
            open: true,
            order_type: 'delivery',
            delivery: { ok: false, error: 'outside_delivery_area' },
            goods: { ok: true, lines: [], item_totals: [], subtotal_cents: 0, tax_cents: 0 },
            charge: null,
          },
          verdict: { ok: false, error: 'outside_delivery_area' },
          contact_name_expected: true,
          combo_suggestions: [],
          chosen_combos: { ok: true, groups: [] },
          manual_total: null,
          time: {
            now: { open: true },
            raster_minutes: [],
            preselected_minutes: null,
            requested: null,
          },
        },
      });
    });
    await onePizzaOnTicket(page, 'Lieferung');
    await nextButton(page).click();
    await placeField(page).selectOption({ label: 'Altdorf (erfunden) · 99911' });
    await expect(page.getByText('Außerhalb des Liefergebiets', { exact: true })).toBeVisible();
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`${colorScheme}: der Ort nennt Grund und Hinweis, die Ansage nennt den Weg; axe ohne Verstöße`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await placeRefused(page);

      await expect(placeField(page)).toHaveAccessibleDescription(/Außerhalb des Liefergebiets/);
      await expect(placeField(page)).toHaveAccessibleDescription(new RegExp(WAY));
      await expect(page.getByText(WAY)).toHaveCount(1);
      await expect(
        page.getByRole('status').filter({
          hasText: 'Außerhalb des Liefergebiets. Bestellart oben umstellbar',
        }),
      ).toHaveCount(1);
      await expectNoAxeViolations(page);
    });
  }

  test('1280 × 400: die Bestellart ist ausgeblendet, der Hinweis bleibt erreichbar und ganz im Bild', async ({
    page,
  }) => {
    await signIn(page, seed);
    await placeRefused(page);
    await placeField(page).focus();
    await page.setViewportSize(KEYBOARD);
    await expect(page.getByRole('main').getByRole('group', { name: 'Bestellart' })).toBeHidden();

    const hint = page.getByText(WAY);
    await hint.scrollIntoViewIfNeeded();

    await expect(hint).toBeInViewport({ ratio: 1 });
  });
});
