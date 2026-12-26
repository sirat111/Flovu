import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { devices, expect, test, type Locator, type Page } from '@playwright/test';

// Zurück-Taste auf dem Tablet (Galaxy Tab S4, Chromium) auf „Neue Bestellung“: Jedes offene Blatt hat
// einen eigenen Eintrag im Verlauf ohne neue Adresse. Das erste Zurück schließt das Blatt ohne Wirkung,
// die Adresse bleibt `/neu`; das nächste Zurück führt ohne Rückfrage in die Übersicht, die Eingabe steht
// dort als „Offene Eingabe“ (ADR 0042) und lässt sich unverändert wieder aufnehmen. Der Fokus geht nach
// dem Zurück wie bei Escape: auf die Position, ins erste fehlende Feld bzw. auf „Eingabe verwerfen“.
// Schließt ein Blatt per Knopf, braucht es danach kein zusätzliches Zurück. Geräte-Code und PIN kommen aus der
// Seed-Ausgabe. Keine festen Wartezeiten. Namen und Rufnummern erfunden.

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

  await expectOverview(page);
}

async function expectOverview(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

const FUNGHI = 'Pizza Funghi (erfunden)';

function funghiLarge(page: Page): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  return page.getByRole('region', { name: 'Karte' }).getByRole('button', {
    name: new RegExp(`^23 ${FUNGHI.replace(/[()]/g, '\\$&')}, groß `),
  });
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function positions(page: Page): Locator {
  return ticket(page).getByRole('list', { name: 'Positionen' });
}

function phoneBox(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Rufnummer/ });
}

function resumeButton(page: Page): Locator {
  return page.getByRole('banner').getByRole('button', { name: 'Offene Eingabe' });
}

// Abholung über den Kopfknopf beginnen: Artikel 23 groß und eine Rufnummer, die Summe vom Server steht.
async function startPickup(page: Page, phone: string): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Abholung/ }).tap();
  await expect(page).toHaveURL(/\/neu$/);
  await funghiLarge(page).tap();
  await expect(positions(page)).toContainText(`23 ${FUNGHI}, groß`);
  await phoneBox(page).fill(phone);
  await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);
}

async function openPositionSheet(page: Page): Promise<Locator> {
  await ticket(page)
    .getByRole('button', { name: /: Extras und Notiz$/ })
    .first()
    .tap();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: 'Fertig' })).toBeVisible();
  return sheet;
}

// Rückfrage „Trotzdem anlegen“: Schritt „Kunde“, Name leer gelassen.
async function openCreateSheet(page: Page): Promise<Locator> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde$/ });
  // Taste statt Tipp: „Bestellung anlegen“ folgt sofort (Tipp-Schutz).
  if ((await next.count()) > 0) await next.press('Enter');
  await expect(page.getByRole('textbox', { name: /^Name/ })).toHaveValue('');
  await page.getByRole('button', { name: 'Bestellung anlegen' }).tap();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: 'Trotzdem anlegen' })).toBeVisible();
  return sheet;
}

function isCreateRequest(url: string, method: string): boolean {
  return new URL(url).pathname === '/api/orders' && method === 'POST';
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Zurück-Taste schließt zuerst das Blatt', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Positionsblatt offen: erstes Zurück schließt es auf /neu, zweites führt zur Übersicht mit „Offene Eingabe“', async ({
    page,
  }) => {
    const phone = '+49 30 23125 861';
    await signIn(page, seed);
    await startPickup(page, phone);
    await openPositionSheet(page);
    await expect(page).toHaveURL(/\/neu$/);

    await page.goBack();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/neu$/);
    await expect(positions(page)).toContainText(`23 ${FUNGHI}, groß`);
    await expect(
      ticket(page)
        .getByRole('button', { name: /: Extras und Notiz$/ })
        .first(),
    ).toBeFocused();

    await page.goBack();

    await expectOverview(page);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(resumeButton(page)).toBeVisible();

    await resumeButton(page).tap();
    await expect(page).toHaveURL(/\/neu$/);
    await expect(positions(page)).toContainText(`23 ${FUNGHI}, groß`);
    await expect(phoneBox(page)).toHaveValue(phone);
  });

  test('Positionsblatt per „Fertig“ geschlossen: ein einziges Zurück führt zur Übersicht', async ({
    page,
  }) => {
    await signIn(page, seed);
    await startPickup(page, '+49 30 23125 862');
    const sheet = await openPositionSheet(page);
    await sheet.getByRole('button', { name: 'Fertig' }).tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/neu$/);

    await page.goBack();

    await expectOverview(page);
    await expect(resumeButton(page)).toBeVisible();
  });

  test('Rückfrage „Trotzdem anlegen“ offen: Zurück schließt sie auf /neu und legt nichts an', async ({
    page,
  }) => {
    const created: string[] = [];
    page.on('request', (request) => {
      if (isCreateRequest(request.url(), request.method())) created.push(request.url());
    });
    await signIn(page, seed);
    await startPickup(page, '+49 30 23125 863');
    await openCreateSheet(page);

    await page.goBack();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/neu$/);
    await expect(positions(page)).toContainText(`23 ${FUNGHI}, groß`);
    // Wie Escape: der Name fehlt, der Fokus steht in seinem Feld.
    await expect(page.getByRole('textbox', { name: /^Name/ })).toBeFocused();

    await page.goBack();

    await expectOverview(page);
    await expect(resumeButton(page)).toBeVisible();
    expect(created).toEqual([]);
  });

  test('Rückfrage vor dem Verwerfen offen: Zurück schließt sie auf /neu, die Eingabe bleibt', async ({
    page,
  }) => {
    const phone = '+49 30 23125 864';
    await signIn(page, seed);
    await startPickup(page, phone);
    await page.getByRole('button', { name: 'Eingabe verwerfen' }).tap();
    await expect(page.getByRole('dialog', { name: /verwerfen\?$/ })).toBeVisible();

    await page.goBack();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/neu$/);
    await expect(positions(page)).toContainText(`23 ${FUNGHI}, groß`);
    await expect(phoneBox(page)).toHaveValue(phone);
    await expect(page.getByRole('button', { name: 'Eingabe verwerfen' })).toBeFocused();
  });
});
