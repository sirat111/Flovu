import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Response } from '@playwright/test';

// Ende-zu-Ende außerhalb der Öffnungszeit, im echten Browser gegen den echten Server (ADR 0040, Nachtrag
// 2026-11-03). `pnpm seed:closed` legt die üblichen Testdaten an und schließt das Restaurant ab jetzt; der
// Server antwortet selbst, nichts ist nachgestellt. Es öffnet noch heute oder, spät am Abend, morgen. Danach
// setzt `pnpm seed` die Daten zurück, damit keine andere Spezifikation davon etwas merkt. Für alle drei
// Bestellarten: Hinweis oben, die Vorbestellung ist vorgewählt und geht in die Öffnungszeit, auf „Dauer“ ist
// „Bestellung anlegen“ gesperrt mit Grund, der Betrag des Servers steht da. Geräte-
// Code und PIN aus der Seed-Ausgabe. Keine festen Wartezeiten. Namen und Rufnummern erfunden.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedClosedAndRead(): SeedData {
  const out = execSync('pnpm seed:closed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());
  let person: { readonly displayName: string; readonly pin: string } | undefined;
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim());
    if (match?.[1] === undefined || match[2] === undefined) continue;
    person = { displayName: match[1], pin: match[2] };
    break;
  }
  const codeLine = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (codeLine === undefined) throw new Error('Geräte-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');
  return { deviceCode: codeLine.trim(), ...person };
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function signIn(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of data.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

type OrderTypeLabel = 'Lieferung' | 'Abholung' | 'Mitnehmen';

async function openNewOrder(page: Page, typeLabel: OrderTypeLabel): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: new RegExp(typeLabel) }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function funghiLarge(page: Page): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  return page.getByRole('tabpanel').getByRole('button', {
    name: /^23 Pizza Funghi \(erfunden\), groß /,
  });
}

function closedNote(page: Page): Locator {
  return page.getByRole('main').locator('.note--error', { hasText: 'Geschlossen' });
}

function createButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: 'Bestellung anlegen' });
}

function isPreview(res: Response): boolean {
  return res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST';
}

function isCreate(res: Response): boolean {
  return new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST';
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function amountPattern(cents: number): RegExp {
  return new RegExp(
    EURO.format(cents / 100)
      .replace(/\s/g, '\\s*')
      .replace(/[.]/g, '\\.'),
  );
}

function numberAt(body: unknown, path: readonly string[]): number {
  let node: unknown = body;
  for (const key of path) {
    if (typeof node !== 'object' || node === null || !(key in node)) {
      throw new Error(`Antwort ohne ${path.join('.')}`);
    }
    node = Reflect.get(node, key);
  }
  if (typeof node !== 'number') throw new Error(`${path.join('.')} ist keine Zahl`);
  return node;
}

function textAt(body: unknown, path: readonly string[]): string {
  let node: unknown = body;
  for (const key of path) {
    if (typeof node !== 'object' || node === null || !(key in node)) {
      throw new Error(`Antwort ohne ${path.join('.')}`);
    }
    node = Reflect.get(node, key);
  }
  if (typeof node !== 'string') throw new Error(`${path.join('.')} ist kein Text`);
  return node;
}

// Funghi aufnehmen; liefert die echte Antwort des Servers.
async function addFunghi(page: Page): Promise<unknown> {
  const answer = page.waitForResponse(isPreview);
  await funghiLarge(page).click();
  const body: unknown = await (await answer).json();
  expect(body).toMatchObject({
    quote: { open: false, reopens_at: expect.stringMatching(/Z$/) },
    verdict: { ok: false, error: 'closed' },
    manual_total: null,
  });
  return body;
}

const DETAIL =
  /Das Restaurant öffnet (heute|morgen) um \d{2}:\d{2}\. Bis dahin geht nur eine Vorbestellung\./;
const REASON = /^Geschlossen: das Restaurant öffnet (heute|morgen) um \d{2}:\d{2}\.$/;

// Geschlossen ist die Vorbestellung vorgewählt; eine sofortige Bestellung wählt die Annahme bewusst.
async function chooseDuration(page: Page): Promise<void> {
  const answer = page.waitForResponse(isPreview);
  await page.locator('.timebox').getByRole('button', { name: 'Dauer' }).click();
  await answer;
  await expect(page.locator('.timebox')).toContainText('Jetzt geschlossen');
}

async function expectClosedStep(page: Page): Promise<void> {
  const button = createButton(page);
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).not.toHaveAttribute('disabled');
  await expect(button).toHaveAccessibleDescription(REASON);
  await expect(ticket(page).locator('.ticket__foot > .blocked')).toHaveText(REASON);
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Neue Bestellung außerhalb der Öffnungszeit', () => {
  test.beforeAll(() => {
    seed = seedClosedAndRead();
  });

  test.afterAll(() => {
    execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  });

  for (const typeLabel of ['Abholung', 'Mitnehmen'] as const) {
    test(`${typeLabel}: Hinweis oben, die fette Summe des Servers, nicht antippbar, Anlegen gesperrt, nichts geht hinaus`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await openNewOrder(page, typeLabel);
      const body = await addFunghi(page);
      const total = numberAt(body, ['quote', 'charge', 'computed_total_cents']);

      await expect(closedNote(page)).toBeVisible();
      await expect(closedNote(page)).toContainText(DETAIL);
      await ticket(page)
        .getByRole('button', { name: /^Weiter/ })
        .click();
      await expect(closedNote(page)).toContainText(DETAIL);
      await chooseDuration(page);
      await expect(ticket(page).locator('.sum .total').last()).toHaveText(amountPattern(total));
      await expect(ticket(page).getByRole('button', { name: /Gesamtpreis ändern$/ })).toHaveCount(
        0,
      );
      await expectClosedStep(page);

      let created = false;
      page.on('response', (res) => {
        if (isCreate(res)) created = true;
      });
      // Gesperrt, aber bedienbar: Der Tipp nennt den Grund.
      await createButton(page).click({ force: true });
      await expect(page.getByRole('status').filter({ hasText: REASON })).toBeAttached();
      await expect(createButton(page)).toBeFocused();
      expect(created, 'kein Anlegen hinausgeschickt').toBe(false);
    });
  }

  test('Vorbestellung: vorgewählt und in die Öffnungszeit anlegbar, eine sofortige Bestellung nicht', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    const body = await addFunghi(page);
    const opens = new Date(textAt(body, ['time', 'now', 'reopens_at']));
    await ticket(page)
      .getByRole('button', { name: /^Weiter/ })
      .click();
    const section = page.locator('.timebox');
    await expect(
      section.getByRole('button', { name: 'Vorbestellung', pressed: true }),
    ).toBeVisible();
    const wall = (moment: Date) => ({
      date: new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Berlin',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(moment),
      clock: new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Berlin',
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
      }).format(moment),
    });
    // Am Tag der nächsten Öffnung, eine halbe Stunde davor: zur Wunschzeit geschlossen, der Grund steht am Feld
    // und am Knopf. Gemessen an der Öffnung des Servers, nicht an der Uhrzeit des Laufs: Spät am Abend ist heute
    // im Testaufbau ein Feiertag, und dann hieße die Antwort zu Recht „Feiertag“.
    const tooEarly = wall(new Date(opens.getTime() - 30 * 60_000));
    await section.getByLabel('Datum').fill(tooEarly.date);
    await section.getByLabel('Uhrzeit').fill(tooEarly.clock);
    await expect(section).toContainText(`Um ${tooEarly.clock} geschlossen`);
    await expect(createButton(page)).toHaveAttribute('aria-disabled', 'true');

    const at = new Date(opens.getTime() + 10 * 60_000);
    const { date, clock } = wall(at);
    await section.getByLabel('Datum').fill(date);
    await section.getByLabel('Uhrzeit').fill(clock);
    await expect(section).toContainText('Geöffnet von');
    await expect(createButton(page)).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('textbox', { name: /^Name/ }).fill('Testkundin Vor (erfunden)');
    await page.getByRole('textbox', { name: /Rufnummer/ }).fill('+49 30 23125 341');
    const created = page.waitForResponse(isCreate);
    await createButton(page).click();
    expect((await created).status()).toBe(201);
    await expect(page.locator('.done__when')).toContainText('Vorbestellung');
  });

  test('Lieferung: Hinweis oben, der fette Warenwert, keine Gebühr; der Ort bleibt wählbar und unmarkiert', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Lieferung');
    const body = await addFunghi(page);
    const goods = numberAt(body, ['quote', 'goods', 'subtotal_cents']);

    await expect(closedNote(page)).toContainText(DETAIL);
    await expect(ticket(page).locator('.sum .total')).toHaveText([
      'Warenwert',
      amountPattern(goods),
    ]);

    await ticket(page)
      .getByRole('button', { name: /^Weiter/ })
      .click();
    await chooseDuration(page);
    await expect(ticket(page).locator('.sum')).not.toContainText('Liefergebühr');
    const place = page.getByRole('combobox', { name: 'Zone' });
    await expect(place).toBeEnabled();
    const answer = page.waitForResponse(isPreview);
    await place.selectOption({ label: 'Altdorf (erfunden) · 99911' });
    const withPlace: unknown = await (await answer).json();
    expect(withPlace).toMatchObject({ quote: { open: false, charge: null } });
    expect(JSON.stringify(withPlace)).not.toContain('"delivery":');

    await expect(page.locator('.zone:not(.timebox *)')).toHaveText(
      'Geschlossen: Liefergebiet und Liefergebühr stehen fest, sobald geöffnet ist.',
    );
    await expect(page.locator('.zone--out:not(.timebox *)')).toHaveCount(0);
    await expect(place).not.toHaveAttribute('aria-invalid');
    await expect(place).toHaveValue(/.+/);
    await expect(closedNote(page)).toContainText(DETAIL);
    await expectClosedStep(page);
    await expect(ticket(page).locator('.sum .total')).toHaveText([
      'Warenwert',
      amountPattern(goods),
    ]);
  });

  test('der leere Zettel kennt die Öffnungszeit noch nicht: Es geht keine Vorschau hinaus', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await expect(closedNote(page)).toHaveCount(0);
    await addFunghi(page);
    await expect(closedNote(page)).toBeVisible();
  });

  test('offline: kein Hinweis zur Öffnungszeit und kein Betrag', async ({ page }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghi(page);
    await expect(closedNote(page)).toBeVisible();

    await page.context().setOffline(true);
    await expect(
      page.getByRole('main').locator('.note--error', { hasText: 'Keine Verbindung.' }),
    ).toBeVisible();
    await expect(closedNote(page)).toHaveCount(0);
    await expect(ticket(page)).not.toContainText(/\d,\d{2}\s*€/);
    await page.context().setOffline(false);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße, alle Bestellarten (${colorScheme})`, async ({ page }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await openNewOrder(page, 'Abholung');
      await addFunghi(page);
      await expect(closedNote(page)).toBeVisible();
      await expectNoAxeViolations(page);

      const orderType = page.getByRole('group', { name: 'Bestellart' });
      const takeaway = page.waitForResponse(isPreview);
      await orderType.getByRole('button', { name: 'Mitnehmen' }).click();
      await takeaway;
      await ticket(page)
        .getByRole('button', { name: /^Weiter/ })
        .click();
      await expectNoAxeViolations(page);
      await chooseDuration(page);
      await expectClosedStep(page);
      await expectNoAxeViolations(page);

      const delivery = page.waitForResponse(isPreview);
      await orderType.getByRole('button', { name: 'Lieferung' }).click();
      await delivery;
      await expect(page.locator('.zone:not(.timebox *)')).toBeVisible();
      await expectClosedStep(page);
      await expectNoAxeViolations(page);
    });
  }
});
