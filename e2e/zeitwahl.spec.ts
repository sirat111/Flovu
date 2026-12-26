import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Response } from '@playwright/test';

// Ende-zu-Ende Zeitwahl (FA-05 Schritt 5 und 1c) im echten Browser gegen den echten Server mit Seed-Daten: Lieferung
// aufnehmen, der Wert der Zone ist vorausgewählt, auf 45 Min umstellen, in der Übersicht steht „bis HH:MM“ vom Server.
// Eine Vorbestellung für morgen steht unter „Später“, eine in 25 Minuten fällige ist hervorgehoben. Die Zeit einer
// offenen Bestellung lässt sich umstellen. Das Seed-Restaurant hat rund um die Uhr offen. Keine festen Wartezeiten.
// Namen und Rufnummern erfunden.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const TZ = 'Europe/Berlin';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const MS_PER_MINUTE = 60_000;

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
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
    name: /23\s+Pizza Funghi.*groß/,
  });
}

function isPreview(res: Response): boolean {
  return res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST';
}

function isCreate(res: Response): boolean {
  return new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST';
}

async function addFunghi(page: Page): Promise<void> {
  const answer = page.waitForResponse(isPreview);
  await funghiLarge(page).click();
  await answer;
}

async function toCustomerStep(page: Page): Promise<void> {
  await ticket(page)
    .getByRole('button', { name: /^Weiter/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Kunde' })).toBeVisible();
}

function timeSection(page: Page): Locator {
  return page.locator('section.form__group', { has: page.locator('.timebox') });
}

async function fillName(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: /^Name/ }).fill('Testkundin Zeit (erfunden)');
}

async function fillPhone(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: /Rufnummer/ }).fill('+49 30 23125 340');
}

// Legt an; alle weichen Felder sind ausgefüllt, es gibt also keine Rückfrage.
async function create(page: Page): Promise<void> {
  const answer = page.waitForResponse(isCreate);
  await ticket(page).getByRole('button', { name: 'Bestellung anlegen' }).click();
  expect((await answer).status()).toBe(201);
  await expect(page.getByRole('heading', { name: /Bestellung \S+ angelegt/ })).toBeVisible();
}

// Eine feste Bezugszeit statt der Wanduhr: Der Browser bekommt sie über die Uhr von Playwright
// (`setFixedTime` lässt die Timer weiterlaufen, nur `Date` steht), die Feldwerte leiten sich aus
// derselben Zeit ab. Der Server teilt sich den Rechner, seine Uhr stimmt beim Start damit überein, läuft aber
// weiter: Wer in den letzten zwei Minuten vor der Tagesgrenze (04:00) startet, kann darüber hinweg laufen.
async function pinClock(page: Page): Promise<Date> {
  const now = new Date();
  await page.clock.setFixedTime(now);
  return now;
}

// Datum und Uhrzeit in Berlin zu einem Zeitpunkt, so wie die nativen Felder sie nehmen.
function wallClock(at: Date): { readonly date: string; readonly time: string } {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
  return { date, time };
}

// Tagesgrenze des Seed-Restaurants (`tenants.business_day_cutoff`): alles davor zählt noch zum Vortag.
const DAY_CUTOFF = '04:00';
const LAST_MINUTE_OF_DAY = '03:59';

// Wunschzeit am laufenden Geschäftstag: in `minutes` Minuten, kurz vor der Tagesgrenze die letzte Minute davor.
// Dahinter gehörte die Vorbestellung zum nächsten Tag und stünde unter „Später“.
function dueToday(now: Date, minutes: number): ReturnType<typeof wallClock> {
  const wish = wallClock(new Date(now.getTime() + minutes * MS_PER_MINUTE));
  const crossesCutoff = wallClock(now).time < DAY_CUTOFF && wish.time >= DAY_CUTOFF;
  return crossesCutoff ? { ...wish, time: LAST_MINUTE_OF_DAY } : wish;
}

async function toOverview(page: Page): Promise<void> {
  // Klingelt es, trägt auch der Hinweis der Hülle einen solchen Knopf.
  await page.getByRole('main').getByRole('button', { name: 'Zur Übersicht' }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

function rowWith(page: Page, number: string): Locator {
  return page.locator('li.row', {
    has: page.locator('.row__no', { hasText: new RegExp(`^${number}$`) }),
  });
}

function dayRowWith(page: Page, number: string): Locator {
  return page.locator('tr[data-order-id]', {
    has: page.getByRole('button', { name: `Bestellung ${number} öffnen`, exact: true }),
  });
}

async function orderNumberOnPage(page: Page): Promise<string> {
  const heading = await page.getByRole('heading', { name: /Bestellung \S+ angelegt/ }).innerText();
  const match = /Bestellung (\S+) angelegt/.exec(heading);
  if (match?.[1] === undefined) throw new Error('keine Bestellnummer in der Bestätigung');
  return match[1];
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Zeitwahl in der Bestellung von Hand', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Lieferung: Zonenwert vorausgewählt, auf 45 Min umgestellt, die Übersicht zeigt „bis“ vom Server', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Lieferung');
    // Zwei Stück: über dem Mindestbestellwert der Zone, ohne Rückfrage.
    await addFunghi(page);
    await addFunghi(page);
    await toCustomerStep(page);
    await expect(timeSection(page)).toContainText('Der Wert kommt mit der Zone.');

    const answer = page.waitForResponse(isPreview);
    await page
      .getByRole('combobox', { name: 'Zone' })
      .selectOption({ label: 'Altdorf (erfunden) · 99911' });
    await answer;
    const section = timeSection(page);
    await expect(section.getByRole('button', { name: '30 Min', pressed: true })).toBeVisible();
    await expect(section).toContainText(/Vorausgewählt: 30 Min aus /);
    // Kein Freitext (FA-05-T11).
    await expect(section.getByRole('textbox')).toHaveCount(0);

    await section.getByRole('button', { name: '45 Min' }).click();
    await expect(section.getByRole('button', { name: '45 Min', pressed: true })).toBeVisible();
    await expect(ticket(page)).toContainText('Lieferzeit 45 Min');

    await page.getByRole('combobox', { name: 'Straße' }).fill('Teststraße');
    await page.getByRole('textbox', { name: 'Hausnummer' }).fill('7');
    await fillName(page);
    await fillPhone(page);
    // Lieferung mit Straße: „Adresse merken?“ mit Nein beantworten, sonst fragt das Blatt vor dem Anlegen (ADR 0066, FA-05 T3).
    await page
      .getByRole('group', { name: 'Adresse merken?' })
      .getByRole('button', { name: 'Nein' })
      .click();
    await create(page);
    const number = await orderNumberOnPage(page);
    await expect(page.locator('.done')).toContainText('45 Min');

    await toOverview(page);
    const row = rowWith(page, number);
    await expect(row).toContainText(/bis \d{2}:\d{2}/);
    await expect(row).not.toContainText('Eingang');
  });

  test('die nächste Bestellung wählt wieder den Zonenwert vor: Die Umstellung bleibt nicht hängen', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Lieferung');
    await addFunghi(page);
    await toCustomerStep(page);
    const answer = page.waitForResponse(isPreview);
    await page
      .getByRole('combobox', { name: 'Zone' })
      .selectOption({ label: 'Altdorf (erfunden) · 99911' });
    await answer;
    await expect(
      timeSection(page).getByRole('button', { name: '30 Min', pressed: true }),
    ).toBeVisible();
  });

  test('Abholung und Mitnehmen nutzen das Abhol-Raster, Mitnehmen heißt „Fertig in“', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghi(page);
    await toCustomerStep(page);
    await expect(page.getByRole('heading', { name: 'Abholzeit' })).toBeVisible();
    await expect(
      timeSection(page).getByRole('button', { name: '20 Min', pressed: true }),
    ).toBeVisible();
    await expect(timeSection(page)).toContainText('Vorausgewählt: 20 Min.');
    await expect(timeSection(page).getByRole('button', { name: '10 Min' })).toBeVisible();
    await expect(timeSection(page).getByRole('button', { name: '15 Min' })).toHaveCount(0);

    await page
      .getByRole('group', { name: 'Bestellart' })
      .getByRole('button', { name: 'Mitnehmen' })
      .click();
    await expect(page.getByRole('heading', { name: 'Fertig in' })).toBeVisible();
    await timeSection(page).getByRole('button', { name: '20 Min' }).click();
    await expect(ticket(page)).toContainText('Fertig in 20 Min');
  });

  test('Vorbestellung für morgen 19:00: trägt die Marke, steht unter „Später“, nicht auf „Heute“', async ({
    page,
  }) => {
    const now = await pinClock(page);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghi(page);
    await toCustomerStep(page);
    const section = timeSection(page);
    await section.getByRole('button', { name: 'Vorbestellung' }).click();
    const date = section.getByLabel('Datum');
    const time = section.getByLabel('Uhrzeit');
    const today = wallClock(now);
    await expect(date).toHaveValue(today.date);
    await expect(time).toHaveValue('');
    await expect(section).toContainText('Uhrzeit wählen.');
    await expect(ticket(page).getByRole('button', { name: 'Bestellung anlegen' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );

    const tomorrow = wallClock(new Date(now.getTime() + 24 * 60 * MS_PER_MINUTE));
    await date.fill(tomorrow.date);
    await time.fill('19:00');
    await expect(section).toContainText(/Morgen, .* · 19:00/);
    await expect(section).toContainText('Geöffnet von');
    await expect(
      ticket(page).getByRole('button', { name: 'Bestellung anlegen' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
    await fillName(page);
    await fillPhone(page);
    await create(page);
    const number = await orderNumberOnPage(page);
    await expect(page.locator('.done__when')).toContainText(/Morgen, .* · 19:00/);
    await expect(page.locator('.done__when')).toContainText('Vorbestellung');

    await toOverview(page);
    const lane = page.getByRole('region', { name: 'Vorbestellungen' });
    await expect(lane.getByRole('heading', { name: /Später/ })).toBeVisible();
    const later = lane.getByRole('list', { name: /Später/ });
    const row = later.locator('li.row', {
      has: page.locator('.row__no', { hasText: new RegExp(`^${number}$`) }),
    });
    await expect(row).toContainText('Vorbestellung');
    await expect(row).toContainText(/bis 19:00/);
    await expect(row).not.toHaveClass(/row--soon/);

    await page.getByRole('link', { name: 'Heute', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(dayRowWith(page, number)).toHaveCount(0);
  });

  test('eine vergangene Wunschzeit nennt der Server am Feld und sperrt das Anlegen', async ({
    page,
  }) => {
    const now = await pinClock(page);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghi(page);
    await toCustomerStep(page);
    const section = timeSection(page);
    await section.getByRole('button', { name: 'Vorbestellung' }).click();
    const earlier = wallClock(new Date(now.getTime() - 24 * 60 * MS_PER_MINUTE));
    await section.getByLabel('Datum').fill(earlier.date);
    await expect(section).toContainText('ist schon vorbei');
    await expect(section.getByLabel('Datum')).toHaveAttribute('aria-invalid', 'true');
    await expect(ticket(page).getByRole('button', { name: 'Bestellung anlegen' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('Vorbestellung in höchstens 25 Minuten: unter „Heute fällig“ hervorgehoben, mit Wort und Symbol', async ({
    page,
  }) => {
    const now = await pinClock(page);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghi(page);
    await toCustomerStep(page);
    const section = timeSection(page);
    await section.getByRole('button', { name: 'Vorbestellung' }).click();
    const soon = dueToday(now, 25);
    await section.getByLabel('Datum').fill(soon.date);
    await section.getByLabel('Uhrzeit').fill(soon.time);
    await expect(section).toContainText('Geöffnet von');
    await fillName(page);
    await fillPhone(page);
    await create(page);
    const number = await orderNumberOnPage(page);

    await toOverview(page);
    const lane = page.getByRole('region', { name: 'Vorbestellungen' });
    const row = lane.getByRole('list', { name: /Heute fällig/ }).locator('li.row', {
      has: page.locator('.row__no', { hasText: new RegExp(`^${number}$`) }),
    });
    await expect(row).toHaveClass(/row--soon/);
    await expect(row.locator('.is-soon')).toContainText(/in \d+ Min fällig/);
    await expect(row.locator('.is-soon svg')).toBeAttached();
  });

  test('Zeit umstellen: aus dem Detailblatt, die Übersicht folgt, der Verlauf nennt keinen Wert', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addFunghi(page);
    await toCustomerStep(page);
    await timeSection(page).getByRole('button', { name: '20 Min' }).click();
    await fillName(page);
    await fillPhone(page);
    await create(page);
    const number = await orderNumberOnPage(page);
    await toOverview(page);

    const row = rowWith(page, number);
    const before = await row.locator('.row__sub').innerText();
    await row.getByRole('button', { name: `Bestellung ${number} öffnen` }).click();
    const detail = page.getByRole('dialog', { name: `Bestellung ${number}` });
    await detail.getByRole('button', { name: 'Abholzeit ändern' }).click();
    const sheet = page.getByRole('dialog', { name: 'Abholzeit ändern' });
    await expect(sheet.getByRole('button', { pressed: true })).toContainText('jetzt');
    await sheet.getByRole('button', { name: /1 Std/ }).click();
    await expect(page.getByText(`Zeit von Bestellung ${number} geändert.`)).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await detail.getByRole('button', { name: 'Schließen' }).click();
    await expect(rowWith(page, number).locator('.row__sub')).not.toHaveText(before);

    await page.getByRole('link', { name: 'Heute', exact: true }).click();
    const line = dayRowWith(page, number);
    await expect(line).toContainText(/bis \d{2}:\d{2}/);
    await line.getByRole('button', { name: `Bestellung ${number} öffnen` }).click();
    const today = page.getByRole('dialog', { name: `Bestellung ${number}` });
    await expect(today).toContainText('Zeit geändert');
  });

  test('Jetzt-Leiste: der Pfeil sitzt im Uhrzeit-Knopf unmittelbar neben der Uhrzeit', async ({
    page,
  }) => {
    // Die Uhr des Browsers läuft vorgespult: Die Leiste misst an der Uhr des Servers plus der vergangenen Zeit.
    await page.clock.install();
    await signIn(page, seed);
    const bar = page.getByRole('region', { name: 'Jetzt' });
    // Was aufs Quittieren wartet, steht zuerst; erst danach kommt eine Bestellung über der Zeit.
    const ackLane = page.getByRole('region', { name: 'Quittieren' });
    await expect(ackLane).toBeVisible();
    for (;;) {
      const rows = ackLane.locator('li.row');
      if ((await rows.count()) === 0) break;
      const number = await rows.first().locator('.row__no').innerText();
      await rows
        .first()
        .getByRole('button', { name: /^Quittieren/ })
        .press('Enter');
      const exact = new RegExp(`^${number}$`);
      await expect(
        ackLane.locator('li.row', { has: page.locator('.row__no', { hasText: exact }) }),
      ).toHaveCount(0);
    }

    await openNewOrder(page, 'Abholung');
    await addFunghi(page);
    await toCustomerStep(page);
    await timeSection(page).getByRole('button', { name: '10 Min' }).click();
    await fillName(page);
    await fillPhone(page);
    await create(page);
    await toOverview(page);
    await page.clock.fastForward(11 * MS_PER_MINUTE);

    const clock = bar.getByRole('button', { name: /Abholzeit ändern|Lieferzeit ändern/ });
    await expect(clock).toBeVisible();
    const time = await clock.locator('span').first().boundingBox();
    const arrow = await clock.locator('svg').boundingBox();
    const button = await clock.boundingBox();
    if (time === null || arrow === null || button === null) throw new Error('keine Lage messbar');
    // Rechts neben der Uhrzeit, ohne sie zu überdecken, und innerhalb des Knopfs.
    expect(arrow.x).toBeGreaterThanOrEqual(time.x + time.width - 1);
    expect(arrow.x - (time.x + time.width)).toBeLessThanOrEqual(16);
    expect(arrow.x + arrow.width).toBeLessThanOrEqual(button.x + button.width + 1);
    expect(Math.abs(arrow.y + arrow.height / 2 - (time.y + time.height / 2))).toBeLessThanOrEqual(
      8,
    );
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße: Zeit-Abschnitt und Vorbestellungen (${colorScheme})`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await expect(page.getByRole('region', { name: 'Vorbestellungen' })).toBeVisible();
      await expectNoAxeViolations(page);

      await openNewOrder(page, 'Lieferung');
      await addFunghi(page);
      await toCustomerStep(page);
      const answer = page.waitForResponse(isPreview);
      await page
        .getByRole('combobox', { name: 'Zone' })
        .selectOption({ label: 'Altdorf (erfunden) · 99911' });
      await answer;
      await expect(timeSection(page).getByRole('button', { pressed: true }).nth(1)).toBeVisible();
      await expectNoAxeViolations(page);

      await timeSection(page).getByRole('button', { name: 'Vorbestellung' }).click();
      await expect(timeSection(page)).toContainText('Uhrzeit wählen.');
      await expectNoAxeViolations(page);
    });

    test(`axe ohne Verstöße: Blatt „Abholzeit ändern“ mit Dauer und mit Vorbestellung (${colorScheme})`, async ({
      page,
    }) => {
      const now = await pinClock(page);
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });

      // Dauer: das Raster mit den Uhrzeiten des Servers.
      await openNewOrder(page, 'Abholung');
      await addFunghi(page);
      await toCustomerStep(page);
      await timeSection(page).getByRole('button', { name: '20 Min' }).click();
      await fillName(page);
      await fillPhone(page);
      await create(page);
      const duration = await orderNumberOnPage(page);
      await toOverview(page);
      await openTimeSheet(page, duration);
      const sheet = page.getByRole('dialog', { name: 'Abholzeit ändern' });
      await expect(sheet.getByRole('button', { pressed: true })).toBeVisible();
      await expectNoAxeViolations(page);
      // Taste statt Tipp: „Schließen“ folgt sofort (Tipp-Schutz).
      await sheet.getByRole('button', { name: 'Zurück' }).press('Enter');
      await page
        .getByRole('dialog', { name: `Bestellung ${duration}` })
        .getByRole('button', { name: 'Schließen' })
        .click();

      // Vorbestellung heute: nur die Uhrzeit, mit Hinweis am Feld.
      await openNewOrder(page, 'Abholung');
      await addFunghi(page);
      await toCustomerStep(page);
      const section = timeSection(page);
      await section.getByRole('button', { name: 'Vorbestellung' }).click();
      const soon = dueToday(now, 40);
      await section.getByLabel('Datum').fill(soon.date);
      await section.getByLabel('Uhrzeit').fill(soon.time);
      await expect(section).toContainText('Geöffnet von');
      await fillName(page);
      await fillPhone(page);
      await create(page);
      const preorder = await orderNumberOnPage(page);
      await toOverview(page);
      await openTimeSheet(page, preorder);
      await expect(
        page.getByRole('dialog', { name: 'Abholzeit ändern' }).getByLabel('Uhrzeit'),
      ).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }
});

async function openTimeSheet(page: Page, number: string): Promise<void> {
  await rowWith(page, number)
    .getByRole('button', { name: `Bestellung ${number} öffnen` })
    .click();
  await page
    .getByRole('dialog', { name: `Bestellung ${number}` })
    .getByRole('button', { name: 'Abholzeit ändern' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Abholzeit ändern' })).toBeVisible();
}
