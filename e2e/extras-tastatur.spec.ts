import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { collapseExtras, extrasCollapse, extrasSearch, extrasToggle } from './extras-liste.js';

// Extras im Positionsblatt per Tastatur und Zeiger im echten Desktop-Chrome: Enter auf dem Knopf „Extras“
// klappt die Liste auf, jedes Extra ist ein Kästchen. Tab erreicht es, die Leertaste hakt an und wieder ab; der Fokus bleibt auf dem Kästchen,
// die Liste bleibt offen. Erst das Anhaken schickt eine Vorschau mit Extra, die Summe kommt aus deren
// Antwort. Ein Klick hakt sofort an, ein zweites Extra geht ohne erneutes Öffnen. Geräte-Code und PIN
// kommen aus der Seed-Ausgabe (Extras von Artikel 23: „extra Käse“, „Zwiebeln“). Keine festen
// Wartezeiten. Rufnummern erfunden.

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

  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

const FUNGHI = 'Pizza Funghi (erfunden)';
const CHEESE = 'extra Käse';
const ONION = 'Zwiebeln';

function funghiLarge(page: Page): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  return page.getByRole('region', { name: 'Karte' }).getByRole('button', {
    name: new RegExp(`^23 ${FUNGHI.replace(/[()]/g, '\\$&')}, groß `),
  });
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function extrasGroup(page: Page): Locator {
  return page.getByRole('dialog').getByRole('group', { name: 'Extras' });
}

function extraBox(page: Page, name: string): Locator {
  return extrasGroup(page).getByRole('checkbox', {
    name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`),
  });
}

function isPreview(request: Request): boolean {
  return new URL(request.url()).pathname === '/api/orders/preview' && request.method() === 'POST';
}

// Gewählte Extras einer Vorschau-Anfrage (alle Positionen zusammen).
function optionIdsOf(request: Request): string[] {
  const body: unknown = request.postDataJSON();
  if (typeof body !== 'object' || body === null || !('items' in body)) return [];
  const items: unknown = body.items;
  if (!Array.isArray(items)) return [];
  const ids: string[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null || !('option_ids' in item)) continue;
    const optionIds: unknown = item.option_ids;
    if (!Array.isArray(optionIds)) continue;
    for (const id of optionIds) if (typeof id === 'string') ids.push(id);
  }
  return ids;
}

// Liest die Summe aus der Antwort der Vorschau (nur `quote.charge.computed_total_cents`).
function totalCentsOf(body: unknown): number {
  if (typeof body !== 'object' || body === null || !('quote' in body)) {
    throw new Error('Vorschau-Antwort ohne quote');
  }
  const quote: unknown = body.quote;
  if (typeof quote !== 'object' || quote === null || !('charge' in quote)) {
    throw new Error('Vorschau-Antwort ohne charge');
  }
  const charge: unknown = quote.charge;
  if (typeof charge !== 'object' || charge === null || !('computed_total_cents' in charge)) {
    throw new Error('Vorschau-Antwort ohne Summe');
  }
  const total: unknown = charge.computed_total_cents;
  if (typeof total !== 'number') throw new Error('Summe ist keine Zahl');
  return total;
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function amountPattern(cents: number): RegExp {
  const text = EURO.format(cents / 100).replace(/\s/g, ' ');
  return new RegExp(text.replace(/[.]/g, '\\.').replace(' ', '\\s*'));
}

// Abholung mit Artikel 23 groß beginnen, das Positionsblatt öffnen; gibt die Summe ohne Extra zurück.
async function openSheetForLargeFunghi(page: Page, phone: string): Promise<number> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Abholung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  const preview = page.waitForResponse((res) => isPreview(res.request()));
  await funghiLarge(page).click();
  const plain = totalCentsOf(await (await preview).json());
  await expect(ticket(page)).toContainText(amountPattern(plain));
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(phone);

  await ticket(page)
    .getByRole('button', { name: /: Extras und Notiz$/ })
    .first()
    .click();
  // Die Liste ist zu; Enter auf dem Knopf klappt sie auf, an seiner Stelle steht das Suchfeld mit dem Fokus.
  const dialog = page.getByRole('dialog');
  const toggle = extrasToggle(dialog);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(extrasCollapse(dialog)).toHaveAttribute('aria-expanded', 'true');
  await expect(extrasSearch(dialog)).toBeFocused();
  await expect(extrasGroup(page)).toBeVisible();
  return plain;
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Extras per Tastatur und Zeiger im Positionsblatt', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Tab erreicht das Kästchen, ohne etwas aufzunehmen; die Leertaste hakt an und ab, die Summe kommt vom Server', async ({
    page,
  }) => {
    const withExtras: Request[] = [];
    page.on('request', (request) => {
      if (isPreview(request) && optionIdsOf(request).length > 0) withExtras.push(request);
    });
    await signIn(page, seed);
    const plain = await openSheetForLargeFunghi(page, '+49 30 23125 871');
    const onion = extraBox(page, ONION);

    await extraBox(page, CHEESE).focus();
    await page.keyboard.press('Tab');

    // Angesteuert ist das zweite Extra, aufgenommen ist nichts.
    await expect(onion).toBeFocused();
    await expect(onion).toHaveAttribute('aria-checked', 'false');
    await expect(ticket(page)).not.toContainText(`+ ${ONION}`);
    await expect(ticket(page)).toContainText(amountPattern(plain));

    const answered = page.waitForResponse(
      (res) => isPreview(res.request()) && optionIdsOf(res.request()).length > 0,
    );
    await page.keyboard.press('Space');
    const response = await answered;
    expect(response.status()).toBe(200);
    const withOnion = totalCentsOf(await response.json());

    await expect(onion).toHaveAttribute('aria-checked', 'true');
    await expect(onion).toBeFocused();
    await expect(ticket(page)).toContainText(`+ ${ONION}`);
    await expect(ticket(page)).toContainText(amountPattern(withOnion));
    expect(withOnion).toBeGreaterThan(plain);
    // Das Ansteuern davor hat keine Vorschau mit Extra ausgelöst: genau eine Anfrage, genau ein Extra.
    expect(withExtras).toHaveLength(1);
    expect(optionIdsOf(withExtras[0] ?? response.request())).toHaveLength(1);

    await page.keyboard.press('Space');
    await expect(onion).toHaveAttribute('aria-checked', 'false');
    await expect(ticket(page)).not.toContainText(`+ ${ONION}`);
  });

  test('ein Klick hakt sofort an; ein zweites Extra geht, ohne die Liste neu zu öffnen', async ({
    page,
  }) => {
    await signIn(page, seed);
    const plain = await openSheetForLargeFunghi(page, '+49 30 23125 872');

    const answered = page.waitForResponse(
      (res) => isPreview(res.request()) && optionIdsOf(res.request()).length > 0,
    );
    await extraBox(page, CHEESE).click();
    const response = await answered;
    expect(response.status()).toBe(200);
    const withCheese = totalCentsOf(await response.json());

    await expect(extraBox(page, CHEESE)).toHaveAttribute('aria-checked', 'true');
    await expect(ticket(page)).toContainText(`+ ${CHEESE}`);
    await expect(ticket(page)).toContainText(amountPattern(withCheese));
    expect(withCheese).toBeGreaterThan(plain);

    const both = page.waitForResponse(
      (res) => isPreview(res.request()) && optionIdsOf(res.request()).length === 2,
    );
    await extraBox(page, ONION).click();
    expect((await both).status()).toBe(200);
    await expect(extraBox(page, ONION)).toHaveAttribute('aria-checked', 'true');
    await expect(extraBox(page, CHEESE)).toHaveAttribute('aria-checked', 'true');
    // Die Liste blieb offen; zugeklappt nennt der Knopf beide, der Fokus steht auf ihm.
    const dialog = page.getByRole('dialog');
    await expect(extrasCollapse(dialog)).toHaveAttribute('aria-expanded', 'true');
    await collapseExtras(dialog);
    await expect(extrasToggle(dialog)).toHaveText(`2 gewählt: ${CHEESE}, ${ONION}`);
  });

  test('das Suchfeld filtert; Tab führt vom Pfeil-Knopf zu den Treffern, Enter auf dem Pfeil klappt zu', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openSheetForLargeFunghi(page, '+49 30 23125 873');
    const dialog = page.getByRole('dialog');

    await page.keyboard.type('zw');
    await expect(extrasGroup(page).getByRole('checkbox')).toHaveCount(1);
    await expect(extraBox(page, ONION)).toBeVisible();

    // Nach dem Suchfeld: „Suche leeren“, der Pfeil-Knopf, dann der Treffer.
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Suche leeren' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(extrasCollapse(dialog)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(extraBox(page, ONION)).toBeFocused();

    await extrasCollapse(dialog).focus();
    await page.keyboard.press('Enter');
    await expect(extrasToggle(dialog)).toBeFocused();
    await expect(extrasToggle(dialog)).toHaveAttribute('aria-expanded', 'false');
    await expect(extrasSearch(dialog)).toHaveCount(0);
  });
});
