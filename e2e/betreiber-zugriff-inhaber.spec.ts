import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  axeBothSchemes,
  enterRestaurant,
  expectNoOverflow,
  LOCK_REASON,
  SEED_RESTAURANT,
  shot,
} from './betreiber-im-betrieb.js';
import { enrolSeedRestaurant, ensureDemoCustomers } from './betreiber-konto.js';

// Die Pflege-Seiten des Inhaber-Bereichs im Betreiber-Zugriff (ADR 0075), im echten Browser gegen den echten Server: Der
// Betreiber trägt einen Schließtag ein, ändert die Abholzeit und legt ein Angebot an; das Protokoll nennt ihn als
// „Betreiber“. Feiertage für Angebote bleiben daneben gesperrt, ebenso ganze Seiten, die im Zugriff nie aufgehen; sie sagen
// in einem zweiten Satz, was dort geht. Dazu axe hell und dunkel und kein waagerechter Überlauf. Testdaten aus
// `pnpm seed`, keine festen Wartezeiten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WIDTHS = [1280, 800, 390, 360] as const;
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Weit in der Zukunft: Der Server lehnt vergangene Tage ab, und in keiner Vorbestellung liegt dieser Tag.
const CLOSED_DAY = `${new Date().getFullYear() + 3}-03-10`;

// Seiten, auf denen im Zugriff nie etwas offen ist, mit ihrem zweiten Satz.
const LOCKED_PAGES = [
  ['mitarbeiter', 'Personen und Geräte kannst du ansehen, aber nicht ändern.'],
  ['tagesabschluss', 'Den Tagesabschluss kannst du ansehen, aber nicht ändern.'],
  [
    'kundendaten',
    'Die Löschfristen kannst du ansehen, aber nicht ändern. Die Suche nach Kundendaten ist gesperrt.',
  ],
  ['ki', 'KI und Annahmestopp kannst du ansehen, aber nicht ändern.'],
] as const;

test.beforeAll(() => {
  execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  ensureDemoCustomers();
  enrolSeedRestaurant();
});

// Jede ändernde Anfrage an die Restaurant-App nach dem Hineingehen.
function watchWrites(page: Page, origin: string): readonly string[] {
  const writes: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin || READS.has(request.method())) return;
    writes.push(`${request.method()} ${url.pathname}`);
  });
  return writes;
}

const pageReason = (page: Page) => page.locator('.page__access');

async function openPage(page: Page, origin: string, path: string, heading: RegExp): Promise<void> {
  await page.goto(`${origin}/inhaber/${path}`);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}

async function expectLockedButton(page: Page, button: Locator, writes: readonly string[]) {
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveAccessibleDescription(new RegExp(LOCK_REASON.replace('.', '\\.')));
  const before = writes.length;
  await button.focus();
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await button.click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes.slice(before)).toEqual([]);
}

async function inAllWidths(page: Page, name: string): Promise<void> {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoOverflow(page, `${name} ${width} px`);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await shot(page, `${name}-${width}-${colorScheme}`);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1280, height: 900 });
}

test.describe('Pflege-Seiten des Inhaber-Bereichs im Betreiber-Zugriff', () => {
  test('Schließtag, Abholzeit und Angebot pflegen, Feiertage gesperrt, das Protokoll nennt den Betreiber', async ({
    page,
  }) => {
    test.slow();
    const origin = await enterRestaurant(page, SEED_RESTAURANT);
    const writes = watchWrites(page, origin);

    // Öffnungszeiten: offen, ohne Sperrgrund; ein Schließtag steht danach in der Liste.
    await openPage(page, origin, 'oeffnungszeiten', /^Öffnungszeiten/);
    const closures = page.getByRole('region', { name: 'Urlaub und einzelne Tage' });
    await expect(closures).toBeVisible();
    await expect(page.locator('main')).not.toContainText(LOCK_REASON);
    await closures.getByRole('button', { name: 'Eintragen' }).click();
    const closure = page.getByRole('dialog', { name: 'Urlaub oder einzelner Tag' });
    await expect(closure).not.toContainText(LOCK_REASON);
    await closure.getByRole('button', { name: 'Feiertag' }).click();
    await closure.getByLabel('Von', { exact: true }).fill(CLOSED_DAY);
    await closure.getByLabel('Bis', { exact: true }).fill(CLOSED_DAY);
    await axeBothSchemes(page, 'schliesstag-blatt');
    await closure.getByRole('button', { name: 'Eintragen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(closures.getByRole('listitem').filter({ hasText: '10.03.' })).toBeVisible();
    expect(writes).toHaveLength(1);
    await axeBothSchemes(page, 'oeffnungszeiten');
    await inAllWidths(page, 'oeffnungszeiten');

    // Lieferzonen: die Abholzeit wirkt mit einem Tipp.
    await openPage(page, origin, 'lieferzonen', /^Lieferzonen/);
    const pickup = page.getByRole('group', { name: 'Abhol-Zeit' });
    const other = pickup.getByRole('button', { pressed: false }).first();
    const label = (await other.textContent()) ?? '';
    await other.click();
    await expect(pickup.getByRole('button', { name: label, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(writes).toHaveLength(2);
    await expect(page.locator('main')).not.toContainText(LOCK_REASON);
    await axeBothSchemes(page, 'lieferzonen');
    await inAllWidths(page, 'lieferzonen');

    // Angebote: anlegen geht; die Feiertage daneben sind gesperrt, der Grund steht einmal in ihrem Abschnitt.
    await openPage(page, origin, 'angebote', /^Angebote/);
    await expect(pageReason(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Neues Angebot' }).click();
    const offer = page.getByRole('dialog', { name: 'Neues Angebot' });
    await expect(offer).not.toContainText(LOCK_REASON);
    await offer.getByLabel('Name', { exact: true }).fill('Pizzatag (erfunden)');
    await offer.getByLabel('Preis je Gericht in €').fill('6,00');
    await offer.getByRole('button', { name: 'Montag' }).click();
    await offer.getByRole('radio', { name: /Ganze Kategorie/ }).check();
    await offer.getByRole('radio', { name: 'Pizza', exact: true }).check();
    await offer.getByRole('radio', { name: 'klein', exact: true }).check();
    await offer.getByRole('button', { name: 'Anlegen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByRole('heading', { level: 3, name: 'Pizzatag (erfunden)' }),
    ).toBeVisible();
    expect(writes).toHaveLength(3);

    const holidays = page.getByRole('region', { name: /^Feiertage/ });
    await expect(page.locator('main').getByText(LOCK_REASON)).toHaveCount(1);
    await expect(holidays.getByText(LOCK_REASON)).toBeVisible();
    await expect(holidays.getByLabel('Datum')).toHaveJSProperty('readOnly', true);
    await expectLockedButton(
      page,
      holidays.getByRole('button', { name: /^Feiertag eintragen/ }),
      writes,
    );
    await axeBothSchemes(page, 'angebote');
    await inAllWidths(page, 'angebote');

    // Protokoll: alle drei Handlungen stehen beim Betreiber, keine bei einer Person des Restaurants.
    await openPage(page, origin, 'protokoll', /Protokoll/);
    const today = page.locator('main').getByRole('listitem').filter({ hasText: 'Betreiber' });
    for (const what of [/ 10\.3\. /, /Abhol/, 'Pizzatag (erfunden)']) {
      await expect(today.filter({ hasText: what }).first()).toBeVisible();
    }
    await shot(page, 'protokoll');
    expect(writes).toHaveLength(3);
    expect(
      await page.evaluate(() => window.localStorage.length + window.sessionStorage.length),
    ).toBe(0);
  });

  test('ganz gesperrte Seiten sagen in einem zweiten Satz, was dort geht', async ({ page }) => {
    test.slow();
    const origin = await enterRestaurant(page, SEED_RESTAURANT);
    const writes = watchWrites(page, origin);
    for (const [path, detail] of LOCKED_PAGES) {
      await openPage(page, origin, path, /./);
      await expect(pageReason(page).locator('b')).toHaveText(LOCK_REASON);
      await expect(pageReason(page).locator('span')).toHaveText(detail);
      await axeBothSchemes(page, path);
      await inAllWidths(page, path);
    }

    await openPage(page, origin, 'mitarbeiter', /^Mitarbeiter/);
    await expectLockedButton(page, page.getByRole('button', { name: 'Person anlegen' }), writes);
    expect(writes).toEqual([]);
  });
});
