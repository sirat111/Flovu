import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { devices, expect, test, type Locator, type Page } from '@playwright/test';

// Fokus ins Suchfeld auf einem Tablet mit Touchscreen (Galaxy Tab S4, Chromium): Ein Tipp auf den
// Kopfknopf „Lieferung“ der Übersicht öffnet „Neue Bestellung“ mit dem Fokus im Feld „Artikel · Nummer
// oder Name“, damit die Bildschirmtastatur aufgeht; die erste getippte Ziffer landet im Feld und bringt
// Treffer; die Status-Region der Hülle nennt die Bestellart. Mit externer Tastatur (Enter auf dem
// Kopfknopf) ebenso. Geräte-Code und PIN kommen aus der Seed-Ausgabe. Keine festen Wartezeiten. Daten
// erfunden.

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

  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

function searchBox(page: Page): Locator {
  return page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
}

function headButton(page: Page, label: string): Locator {
  return page
    .getByRole('banner')
    .getByRole('group', { name: 'Neue Bestellung' })
    .getByRole('button', { name: new RegExp(label) });
}

// Ansagen der Hülle nur für Vorleser.
function shellSaid(page: Page): Locator {
  return page.locator('.shell__sr');
}

function hits(page: Page): Locator {
  return page.getByRole('list', { name: 'Treffer' });
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Fokus ins Suchfeld auf dem Tablet', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Tipp auf „Lieferung“ in der Übersicht: Fokus im Suchfeld, die erste Ziffer landet dort', async ({
    page,
  }) => {
    await signIn(page, seed);

    await headButton(page, 'Lieferung').tap();

    await expect(page).toHaveURL(/\/neu$/);
    await expect(searchBox(page)).toBeFocused();
    await expect(shellSaid(page)).toHaveText(/Neue Bestellung, Lieferung\./);

    // Ohne erneuten Tipp ins Feld: die Tastatureingabe geht an das fokussierte Element.
    await page.keyboard.type('1');

    await expect(searchBox(page)).toHaveValue('1');
    await expect(
      hits(page)
        .getByRole('button', { name: /^1 Pizza Margherita \(erfunden\)/ })
        .first(),
    ).toBeVisible();
  });

  test('Enter auf „Abholung“ (externe Tastatur): Fokus im Suchfeld', async ({ page }) => {
    await signIn(page, seed);

    await headButton(page, 'Abholung').focus();
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/neu$/);
    await expect(searchBox(page)).toBeFocused();
    await expect(shellSaid(page)).toHaveText(/Neue Bestellung, Abholung\./);
  });
});
