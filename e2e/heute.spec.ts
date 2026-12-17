import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { acknowledgeAll } from './live-aufbau.js';

// Ende-zu-Ende der Seite „Heute" (Prototyp annahme-heute) im echten Browser gegen den echten Server
// mit Seed-Daten (ADR 0035/0037): alle Bestellungen des Geschäftstags als Tabelle, Anzahlen als
// Filter, Art-Filter, keine Tagessumme (ADR 0033). Geräte-Code und PIN werden aus der Seed-Ausgabe
// gelesen, nie hart kodiert. Keine festen Wartezeiten — nur web-first-Assertions und expect-Polling.
// Diese Datei verändert keine Bestellung; der Seed wird einmal vorher frisch angelegt.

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
  if (codeLine === undefined) throw new Error('Geraete-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');

  return { deviceCode: codeLine.trim(), person };
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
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

function nav(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Ansichten' });
}

// Öffnet „Heute" über die Leiste und wartet auf die geladene Tabelle.
async function openToday(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: 'Heute' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
}

// Die eine Tabellenzeile, die den gegebenen Text trägt.
function rowWith(page: Page, text: string): Locator {
  return page.getByRole('table').getByRole('row').filter({ hasText: text });
}

function statusFilter(page: Page, label: string): Locator {
  return page
    .getByRole('group', { name: 'Nach Stand filtern' })
    .getByRole('button', { name: new RegExp(`^${label}, `) });
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

// --target-min aus tokens.css: Standardknopf außerhalb von Zeilen.
const TARGET_MIN = 52;

// Jedes Tippziel eines Locators ist mindestens `min` Pixel hoch und breit.
async function expectTallEnough(locator: Locator, label: string, min = TARGET_MIN): Promise<void> {
  const count = await locator.count();
  expect(count, `mindestens ein Tippziel „${label}"`).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const box = await locator.nth(index).boundingBox();
    expect(box?.height ?? 0, `Tippziel „${label}" hoch >= ${min} px`).toBeGreaterThanOrEqual(min);
    expect(box?.width ?? 0, `Tippziel „${label}" breit >= ${min} px`).toBeGreaterThanOrEqual(min);
  }
}

// Seed-Namen (alles erfunden), je Zustand.
const OPEN_VOICE_DELIVERY = 'Familie Muster (erfunden)';
const OPEN_VOICE_PICKUP = 'Telefon-Abholung (erfunden)';
const OPEN_PICKUP = 'Abholung Beispiel (erfunden)';
const OPEN_TAKEAWAY = 'Gast ohne Namen';
const DELIVERED = 'Büro Testfirma (erfunden)';
const HANDED_OVER = 'Abholung Probe (erfunden)';
const CANCELLED = 'Abholung Storno (erfunden)';
const UNPAID = 'Abholung Schwund (erfunden)';
const INCOMPLETE = 'Lieferung Unvollständig (erfunden)';

const ALL_ROWS = [
  OPEN_VOICE_DELIVERY,
  OPEN_VOICE_PICKUP,
  OPEN_PICKUP,
  OPEN_TAKEAWAY,
  DELIVERED,
  HANDED_OVER,
  CANCELLED,
  UNPAID,
];

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Heute', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Reiter „Heute" zeigt alle Bestellungen des Tages mit Stand als Wort', async ({ page }) => {
    await signIn(page, seed);
    await openToday(page);
    await expect(page).toHaveURL(/\/heute$/);
    await expect(nav(page).getByRole('link', { name: 'Heute' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    // Spalten wie im Prototyp.
    await expect(page.getByRole('columnheader')).toHaveText([
      'Nr.',
      'Eingang',
      'Art',
      'Kunde',
      'Stand',
      'Summe',
    ]);

    // Jede Seed-Bestellung des Tages steht in der Tabelle, offene wie beendete.
    for (const name of ALL_ROWS) {
      await expect(rowWith(page, name), name).toHaveCount(1);
    }
    await expect(rowWith(page, OPEN_VOICE_DELIVERY)).toContainText('KI');
    await expect(rowWith(page, OPEN_VOICE_DELIVERY)).toContainText('Lindenweg (erfunden) 7');
    await expect(rowWith(page, OPEN_VOICE_DELIVERY)).toContainText('Offen');
    await expect(rowWith(page, DELIVERED)).toContainText('Geliefert');
    await expect(rowWith(page, DELIVERED)).toContainText('Am Testpark (erfunden) 12a');
    await expect(rowWith(page, HANDED_OVER)).toContainText('Übergeben');
    await expect(rowWith(page, CANCELLED)).toContainText('Storniert');
    await expect(rowWith(page, CANCELLED)).toContainText('Kunde hat abgesagt');
    await expect(rowWith(page, UNPAID)).toContainText('Nicht abgeholt');

    // Die unvollständige Bestellung steht nicht in der Tabelle, sondern als Hinweis ohne Nummer oder Daten.
    await expect(
      page.getByText('Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'),
    ).toBeVisible();
    await expect(page.getByText(INCOMPLETE)).toHaveCount(0);

    // Keine Rufnummer und keine Tagessumme auf der Seite.
    await expect(page.getByRole('main')).not.toContainText('+49 30 23125');
    await expect(page.getByRole('main')).not.toContainText(/Gesamt|Umsatz|Tagessumme/i);
  });

  test('Filter „Storniert" zeigt nur die stornierte Bestellung mit Grund', async ({ page }) => {
    await signIn(page, seed);
    await openToday(page);

    await statusFilter(page, 'Storniert').click();

    await expect(statusFilter(page, 'Storniert')).toHaveAttribute('aria-pressed', 'true');
    await expect(statusFilter(page, 'Alle')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
    await expect(rowWith(page, CANCELLED)).toContainText('Kunde hat abgesagt');
    await expect(statusFilter(page, 'Storniert')).toHaveAccessibleName('Storniert, 1 Bestellung');
  });

  test('Filter „Nicht abgeholt oder zugestellt" und Art-Filter „Abholung" wirken zusammen', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);

    await statusFilter(page, 'Nicht abgeholt oder zugestellt').click();
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
    await expect(rowWith(page, UNPAID)).toHaveCount(1);

    await page
      .getByRole('group', { name: 'Bestellart' })
      .getByRole('button', { name: 'Lieferung' })
      .click();
    await expect(page.getByText('Keine Bestellung mit diesem Filter.')).toBeVisible();
  });

  test('Fuß der Übersicht führt zur Seite „Heute"', async ({ page }) => {
    await signIn(page, seed);

    const foot = page.getByRole('link', { name: /Erledigt heute: \d+ · alle von heute ansehen/ });
    await expect(foot).toBeVisible();
    await expect(foot).not.toContainText('Bald');
    await foot.click();

    await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeVisible();
    await expect(page).toHaveURL(/\/heute$/);
  });

  test('Neuladen auf /heute bleibt auf „Heute", die Zurück-Taste führt zur Übersicht', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test('eine am Vortag angenommene, heute beendete Bestellung steht mit „Vortag" in der Liste', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);

    await expect(
      page.getByRole('table').getByRole('row').filter({ hasText: 'Vortag' }),
    ).toHaveCount(1);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse auf „Heute", auch mit Filter und leerem Filter (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openToday(page);
      await expectNoAxeViolations(page); // alle

      await statusFilter(page, 'Storniert').click();
      await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
      await expectNoAxeViolations(page); // Filter aktiv

      await page
        .getByRole('group', { name: 'Bestellart' })
        .getByRole('button', { name: 'Lieferung' })
        .click();
      await expect(page.getByText('Keine Bestellung mit diesem Filter.')).toBeVisible();
      await expectNoAxeViolations(page); // leerer Filter
    });
  }

  test('schmal (360 px): kein waagerechtes Scrollen, Tippziele >= 52 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await openToday(page);

    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen auf „Heute"' })
      .toBe(true);
    await expectTallEnough(
      page.getByRole('group', { name: 'Nach Stand filtern' }).getByRole('button'),
      'Stand-Filter',
    );
    await expectTallEnough(
      page.getByRole('group', { name: 'Bestellart' }).getByRole('button'),
      'Art-Filter',
    );
    await expectTallEnough(page.getByRole('button', { name: /Neu laden/ }), 'Neu laden');
    await expectTallEnough(nav(page).getByRole('link'), 'Ansichten in der Leiste');
  });

  test('sehr schmal (320 px): kein waagerechtes Scrollen, auch mit Filter', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, seed);
    await openToday(page);

    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen bei 320 px' })
      .toBe(true);
    await statusFilter(page, 'Erledigt').click();
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit Filter' })
      .toBe(true);
  });

  test('Tastatur: Tab erreicht die Filter, Leertaste schaltet, Fokus bleibt, Statuszeile sagt an', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);

    // Von der Hauptüberschrift (Fokus nach dem Wechsel) per Tab bis in die Stand-Filter.
    await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeFocused();
    const filters = page.getByRole('group', { name: 'Nach Stand filtern' });
    for (let step = 0; step < 10; step += 1) {
      if (await filters.locator(':focus').count()) break;
      await page.keyboard.press('Tab');
    }
    await expect(statusFilter(page, 'Alle')).toBeFocused();

    // Weiter bis „Storniert" und mit der Leertaste wählen.
    for (const label of ['Offen', 'Erledigt', 'Storniert']) {
      await page.keyboard.press('Tab');
      await expect(statusFilter(page, label)).toBeFocused();
    }
    await page.keyboard.press('Space');

    await expect(statusFilter(page, 'Storniert')).toHaveAttribute('aria-pressed', 'true');
    await expect(statusFilter(page, 'Storniert')).toBeFocused();
    await expect(page.getByRole('table')).toHaveAccessibleName('1 Bestellung · Storniert');
    await expect(page.locator('[role="status"]', { hasText: /^1 Bestellung$/ })).toHaveCount(1);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse auf der Fehlerflaeche von „Heute" (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      // Die Tagesliste scheitert am Server; nur dieser Abruf, alles andere geht durch.
      await page.route('**/api/orders?view=day', (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
      );

      await nav(page).getByRole('link', { name: 'Heute' }).click();

      const errorHeading = page.getByRole('heading', { level: 2, name: /schiefgelaufen/ });
      await expect(errorHeading).toBeVisible();
      await expect(errorHeading).toBeFocused();
      await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  test('sehr schmal (320 px): auch ein vierstelliger Betrag steht vollständig in seiner Zelle', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, seed);
    // Die echte Tagesliste, nur der erste Betrag hochgesetzt: so breit wird keine Seed-Bestellung.
    await page.route('**/api/orders?view=day', async (route) => {
      const response = await route.fetch();
      const body: unknown = await response.json();
      if (
        typeof body === 'object' &&
        body !== null &&
        'orders' in body &&
        Array.isArray(body.orders)
      ) {
        const first: unknown = body.orders[0];
        if (typeof first === 'object' && first !== null)
          Object.assign(first, { total_cents: 123450 });
      }
      await route.fulfill({ response, json: body });
    });
    await openToday(page);

    await expect(page.getByRole('table')).toContainText('1.234,50');
    const cells = page.getByRole('table').locator('td.num');
    const count = await cells.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
      const fits = await cells
        .nth(index)
        .evaluate(
          (cell) =>
            cell.scrollWidth <= cell.clientWidth &&
            cell.getBoundingClientRect().right <= document.documentElement.clientWidth,
        );
      expect(fits, `Betrag in Zeile ${index + 1} vollständig sichtbar`).toBe(true);
    }
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit großem Betrag' })
      .toBe(true);
  });
});

// Suche auf „Heute": Nummer, Name und Straße sucht die App selbst; das Ende der Rufnummer (ab 3 Ziffern)
// fragt sie per POST am Server ab. Der Begriff ist Personendatum und darf in keiner Adresse stehen —
// weder in einer Anfrage noch in der Adresszeile der Seite (Regel 8). Die Rufnummern stammen aus dem
// Seed (`+49 30 23125 1xx`, erfunden).

const SEARCH_LABEL = 'Suchen';

function searchbox(page: Page): Locator {
  return page.getByRole('searchbox', { name: SEARCH_LABEL });
}

interface SeenRequest {
  readonly url: string;
  readonly method: string;
  readonly body: string | null;
}

// Zeichnet jede Anfrage der Seite auf (Adresse, Methode, Body).
function recordRequests(page: Page): SeenRequest[] {
  const seen: SeenRequest[] = [];
  page.on('request', (request) => {
    seen.push({ url: request.url(), method: request.method(), body: request.postData() });
  });
  return seen;
}

// Jede Schreibweise des Begriffs, wie er in einer Adresse auftauchen könnte.
function spellings(term: string): string[] {
  const digits = term.replace(/\D/g, '');
  return [term, encodeURIComponent(term), term.replace(/ /g, '+'), digits];
}

// Weder Web-Speicher noch der Eintrag im Verlauf tragen den Begriff.
async function expectTermNotStored(page: Page, spellingsOfTerm: readonly string[]): Promise<void> {
  const stored = await page.evaluate(() => {
    const dump = (storage: Storage) =>
      Array.from({ length: storage.length }, (_, index) => {
        const key = storage.key(index) ?? '';
        return `${key}=${storage.getItem(key) ?? ''}`;
      }).join('\n');
    return [dump(localStorage), dump(sessionStorage), JSON.stringify(history.state)].join('\n');
  });
  for (const spelling of spellingsOfTerm) {
    if (spelling === '') continue;
    expect(stored.toLowerCase(), 'Speicher ohne Suchbegriff').not.toContain(spelling.toLowerCase());
  }
}

test.describe('Annahme · Heute · Suche', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('das Ende einer Rufnummer findet genau die Bestellung, der Begriff steht nur im POST-Body', async ({
    page,
  }) => {
    const term = '23125 105';
    const seen = recordRequests(page);
    await signIn(page, seed);
    await openToday(page);
    const urlBefore = page.url();

    await searchbox(page).fill(term);

    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
    await expect(rowWith(page, CANCELLED)).toHaveCount(1);
    await expect(statusFilter(page, 'Alle')).toHaveAccessibleName('Alle, 1 Bestellung');

    const searches = seen.filter(
      (request) =>
        request.method === 'POST' && new URL(request.url).pathname === '/api/orders/search',
    );
    expect(searches).toHaveLength(1);
    expect(new URL(searches[0]?.url ?? 'http://x').search).toBe('');
    expect(JSON.parse(searches[0]?.body ?? '{}')).toEqual({ phone_suffix: '23125105' });

    for (const request of seen) {
      for (const spelling of spellings(term)) {
        expect(request.url, `Adresse ohne Suchbegriff (${request.method})`).not.toContain(spelling);
      }
    }
    expect(page.url()).toBe(urlBefore);
    await expect(page).toHaveURL(/\/heute$/);
    await expectTermNotStored(page, spellings(term));
  });

  test('ein Treffer auf die unvollständige Bestellung sagt, dass sie nicht angezeigt werden kann', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);

    await searchbox(page).fill('23125 107');

    await expect(
      page.getByText(
        'Zu „23125 107“ gibt es eine Bestellung, die nicht angezeigt werden kann – Inhaber verständigen.',
      ),
    ).toBeVisible();
    await expect(page.getByText(/neuer als die Liste/)).toHaveCount(0);
    await expect(page.getByText(INCOMPLETE)).toHaveCount(0);
  });

  test('Name und Straße findet die App ohne Anfrage an den Server', async ({ page }) => {
    const seen = recordRequests(page);
    await signIn(page, seed);
    await openToday(page);

    await searchbox(page).fill('Lindenweg');
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
    await expect(rowWith(page, OPEN_VOICE_DELIVERY)).toHaveCount(1);

    await searchbox(page).fill('probe');
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
    await expect(rowWith(page, HANDED_OVER)).toHaveCount(1);

    expect(seen.filter((request) => request.url.includes('/api/orders/search'))).toHaveLength(0);
    for (const term of ['Lindenweg', 'probe']) {
      // Ohne Ziffern ist die Ziffern-Schreibweise leer und sagt nichts.
      for (const spelling of spellings(term).filter((text) => text !== '')) {
        for (const request of seen) {
          expect(request.url, `Adresse ohne Suchbegriff (${request.method})`).not.toContain(
            spelling,
          );
        }
        expect(page.url()).not.toContain(spelling);
      }
    }
    await expectTermNotStored(page, ['Lindenweg', 'probe']);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse im Zustand „ohne Treffer" (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openToday(page);

      await searchbox(page).fill('Zzqx');

      // Die Testdaten enthalten eine nicht anzeigbare Bestellung: Der Satz behauptet deshalb nicht „Keine Bestellung“.
      await expect(
        page.getByText(
          /Keine angezeigte Bestellung zu „Zzqx“\. Eine Bestellung kann nicht angezeigt werden/,
        ),
      ).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
      await expectNoAxeViolations(page);
    });
  }

  test('Tastatur: Tab ins Suchfeld, tippen, Escape leert, „Suche leeren" führt zurück ins Feld', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);

    const total = await page.getByRole('table').getByRole('rowheader').count();
    expect(total).toBeGreaterThan(1);
    await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeFocused();
    for (let step = 0; step < 15; step += 1) {
      if (await searchbox(page).evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(searchbox(page)).toBeFocused();

    // Jede neue Ansage in einer Live-Region mitschreiben: Tippen darf höchstens eine auslösen.
    await page.evaluate(() => {
      const spoken: string[] = [];
      Object.assign(window, { spokenForTest: spoken });
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) spoken.push((node.textContent ?? '').trim());
        }
      });
      for (const region of document.querySelectorAll('[role="status"]')) {
        observer.observe(region, { childList: true, subtree: true });
      }
    });
    await page.keyboard.type('probe');
    await expect(searchbox(page)).toHaveValue('probe');
    await expect(searchbox(page)).toBeFocused();
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, 'spokenForTest')))
      .toEqual(['1 Bestellung']);

    await page.keyboard.press('Escape');
    await expect(searchbox(page)).toHaveValue('');
    await expect(searchbox(page)).toBeFocused();
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(total);

    await page.keyboard.type('storno');
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
    const clear = page.getByRole('button', { name: 'Suche leeren' });
    for (let step = 0; step < 5; step += 1) {
      if (await clear.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(clear).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(searchbox(page)).toHaveValue('');
    await expect(searchbox(page)).toBeFocused();
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(total);
    await expect(page.locator('[role="status"]', { hasText: 'Suche geleert' })).toHaveCount(1);
  });

  test('schmal (360 px): Suchfeld und „Suche leeren“ sind volle Tippziele', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await openToday(page);

    await searchbox(page).fill('probe');

    const field = await searchbox(page).boundingBox();
    expect(field?.height ?? 0).toBeGreaterThanOrEqual(52);
    await expectTallEnough(page.getByRole('button', { name: 'Suche leeren' }), 'Suche leeren');
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit Suche' })
      .toBe(true);
  });

  test('sehr schmal (320 px): ausgefülltes Suchfeld ohne seitliches Scrollen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, seed);
    await openToday(page);

    await searchbox(page).fill('Abholung Nachtschicht');

    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen bei 320 px mit Suche' })
      .toBe(true);

    // Ein langer Begriff ohne Leerzeichen steht im Satz „Keine angezeigte Bestellung zu „…““ und muss umbrechen.
    const longTerm = 'Zzqxyzzqxyzzqxyzzqxyzzqxyzzqxyzzqxyzzqx';
    await searchbox(page).fill(longTerm);
    await expect(
      page.getByText(`Keine angezeigte Bestellung zu „${longTerm}“`, { exact: false }),
    ).toBeVisible();
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit langem Begriff' })
      .toBe(true);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse mit Hinweisen der Suche (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openToday(page);

      // Treffer, der nicht angezeigt werden kann (Seed: Rufnummer …107 der unvollständigen Bestellung).
      await searchbox(page).fill('23125 107');
      await expect(
        page.getByText(
          'Zu „23125 107“ gibt es eine Bestellung, die nicht angezeigt werden kann – Inhaber verständigen.',
        ),
      ).toBeVisible();
      await expectNoAxeViolations(page);

      // Ohne Verbindung zur Suche: Hinweis „Rufnummer nicht durchsucht“.
      await page.route('**/api/orders/search', (route) => route.abort('internetdisconnected'));
      await searchbox(page).fill('23125 105');
      await expect(page.getByText(/Rufnummer nicht durchsucht/)).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  test('Kontrastdesign (forced-colors): Feld, Wahl der Bestellart und Leiste bleiben erkennbar', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await openToday(page);

    await searchbox(page).fill('probe');
    const pickup = page
      .getByRole('group', { name: 'Bestellart' })
      .getByRole('button', { name: 'Abholung' });
    await pickup.click();

    await expect(searchbox(page)).toBeVisible();
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(1);
    expect(await pickup.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
    const current = nav(page).getByRole('link', { name: 'Heute' });
    expect(await current.evaluate((el) => getComputedStyle(el).borderBottomStyle)).toBe('solid');
  });

  test('Kontrastdesign (forced-colors): der Fokus-Ring auf der gewählten Bestellart bleibt sichtbar', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await openToday(page);
    const chosen = page.getByRole('group', { name: 'Bestellart' }).locator('[aria-pressed="true"]');

    // Per Tastatur dorthin: der Fokus-Ring (3 px nach außen) darf nicht vom Umriss der Wahl ersetzt werden.
    for (let step = 0; step < 20; step += 1) {
      if (await chosen.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(chosen).toBeFocused();
    expect(await chosen.evaluate((el) => getComputedStyle(el).outlineOffset)).toBe('3px');
  });
});
// Detailblatt der Seite „Heute“: Zeile antippen öffnet ein Lese-Blatt mit Stand, Verlauf, Positionen und
// Kunde; offene Bestellungen werden in der Übersicht bearbeitet. Die Adresse trägt nur die Bestell-ID.

// Der Zeilenknopf mit der Nummer („Bestellung <Nr> öffnen“).
function rowButton(page: Page, name: string): Locator {
  return rowWith(page, name).getByRole('button', {
    name: /^Bestellung \S+ öffnen$/,
  });
}

// Nummer der Bestellung aus dem Namen ihres Zeilenknopfs.
async function orderNumberOf(page: Page, name: string): Promise<string> {
  const label = (await rowButton(page, name).getAttribute('aria-label')) ?? '';
  const match = /^Bestellung (\S+) öffnen$/.exec(label);
  const number = match?.[1];
  if (number === undefined) throw new Error(`keine Nummer für ${name}`);
  return number;
}

// Öffnet das Blatt der Zeile mit einem Tipp auf den Namen und wartet auf das geladene Detail und den geladenen
// Verlauf. Beide laden getrennt, der Verlauf kann vor dem Detail stehen; erst mit dem Detail stehen Knöpfe wie
// „Bon drucken“ im Blatt.
async function openSheetOf(page: Page, name: string): Promise<Locator> {
  const number = await orderNumberOf(page, name);
  await rowWith(page, name).getByText(name).click();
  const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
  await expect(
    dialog.getByRole('region', { name: 'Verlauf' }).getByRole('listitem').first(),
  ).toBeVisible();
  return dialog;
}

test.describe('Annahme · Heute · Detailblatt', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Zeile antippen zeigt die stornierte Bestellung mit Grund im Stand und im Verlauf', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);

    const dialog = await openSheetOf(page, CANCELLED);

    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.getByRole('heading', { level: 2 })).toBeFocused();
    await expect(dialog).toContainText('Storniert');
    await expect(dialog).toContainText('Kunde hat abgesagt');
    const history = dialog.getByRole('region', { name: 'Verlauf' });
    await expect(history.getByRole('listitem').first()).toContainText('Angelegt');
    await expect(history.getByRole('listitem').last()).toContainText(
      'Storniert · Kunde hat abgesagt',
    );
    await expect(history).toContainText('Mitarbeiter');
    await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
    await expect(dialog).toContainText(
      'Storniert. An dieser Bestellung ist nichts mehr zu ändern.',
    );
    await expect(dialog.getByRole('button', { name: 'In der Übersicht bearbeiten' })).toHaveCount(
      0,
    );

    // Die Adresse trägt nur die Bestell-ID.
    await expect(page).toHaveURL(/\/heute\?order=[0-9a-f-]{36}$/);
    expect(decodeURIComponent(page.url())).not.toContain('Storno');
    expect(decodeURIComponent(page.url())).not.toContain('23125');
  });

  test('offene Bestellung: „In der Übersicht bearbeiten“ öffnet dort das Blatt derselben Bestellung', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);
    const number = await orderNumberOf(page, OPEN_PICKUP);

    const dialog = await openSheetOf(page, OPEN_PICKUP);
    await dialog.getByRole('button', { name: 'In der Übersicht bearbeiten' }).click();

    await expect(page).toHaveURL(/\/\?order=[0-9a-f-]{36}$/);
    const overviewSheet = page.getByRole('dialog', {
      name: `Bestellung ${number}`,
    });
    await expect(overviewSheet).toBeVisible();
    await expect(
      overviewSheet.getByRole('heading', { name: `Bestellung ${number}` }),
    ).toBeFocused();
    await expect(overviewSheet.getByRole('region', { name: 'Verlauf' })).toHaveCount(0);
    await expect(nav(page).getByRole('link', { name: 'Bestellungen' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('Escape schließt das Blatt, der Fokus steht wieder auf der Zeile', async ({ page }) => {
    await signIn(page, seed);
    await openToday(page);

    await openSheetOf(page, DELIVERED);
    await page.keyboard.press('Escape');

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rowButton(page, DELIVERED)).toBeFocused();
    await expect(page).toHaveURL(/\/heute$/);
  });

  test('die Zurück-Taste schließt das Blatt und bleibt auf „Heute“', async ({ page }) => {
    await signIn(page, seed);
    await openToday(page);

    await openSheetOf(page, HANDED_OVER);
    await page.goBack();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/heute$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeVisible();
    await expect(rowButton(page, HANDED_OVER)).toBeFocused();
  });

  test('Neuladen mit /heute?order=<uuid> öffnet das Blatt wieder', async ({ page }) => {
    await signIn(page, seed);
    await openToday(page);
    const number = await orderNumberOf(page, CANCELLED);
    await openSheetOf(page, CANCELLED);

    await page.reload();

    const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('region', { name: 'Verlauf' })).toContainText('Storniert');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse mit offenem Blatt (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openToday(page);

      await openSheetOf(page, CANCELLED);
      await expectNoAxeViolations(page); // erledigt, mit Hinweis

      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await openSheetOf(page, OPEN_PICKUP);
      await expectNoAxeViolations(page); // offen, mit Knopf
    });
  }

  test('schmal (360 px): Blatt ohne waagerechtes Scrollen, Zeilenknöpfe und Knöpfe im Blatt >= 52 px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await openToday(page);

    await expectTallEnough(
      page.getByRole('table').getByRole('button', { name: /^Bestellung \S+ öffnen$/ }),
      'Zeilenknopf',
    );

    const dialog = await openSheetOf(page, OPEN_PICKUP);
    await expect
      .poll(() => noHScroll(page), {
        message: 'kein waagerechtes Scrollen mit offenem Blatt',
      })
      .toBe(true);
    await expectTallEnough(dialog.getByRole('button', { name: 'Schließen' }), 'Schließen');
    await expectTallEnough(
      dialog.getByRole('button', { name: 'In der Übersicht bearbeiten' }),
      'In der Übersicht bearbeiten',
    );
  });

  test('Tastatur: Tab erreicht die Zeile, Enter öffnet das Blatt, Tab bleibt im Blatt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);
    const number = await orderNumberOf(page, CANCELLED);
    const target = rowButton(page, CANCELLED);

    await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeFocused();
    for (let step = 0; step < 40; step += 1) {
      if (await target.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(target).toBeFocused();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: `Bestellung ${number}` })).toBeFocused();

    // Hinter dem Blatt erreicht Tab nichts: der Fokus bleibt im Blatt.
    for (let step = 0; step < 5; step += 1) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
  });
  test('Schließen per Knopf und per Schleier gibt den Fokus an die Zeile zurück', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);

    const dialog = await openSheetOf(page, DELIVERED);
    await dialog.getByRole('button', { name: 'Schließen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rowButton(page, DELIVERED)).toBeFocused();

    await openSheetOf(page, HANDED_OVER);
    // Ein Tipp links neben das Blatt trifft den Schleier.
    await page.mouse.click(10, 300);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rowButton(page, HANDED_OVER)).toBeFocused();
    await expect(page).toHaveURL(/\/heute$/);
  });

  test('Neuladen mit offenem Blatt: Fokus auf dessen Überschrift, Escape zurück auf die Zeile', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);
    const number = await orderNumberOf(page, CANCELLED);
    await openSheetOf(page, CANCELLED);

    // Nach dem Neuladen muss die Tagesliste geladen sein, bevor Escape schließt: Der Fokus geht nach dem
    // Schließen auf den Knopf der Zeile und nur auf die Überschrift, solange die Zeile noch fehlt
    // (`use-today-sheet`). Darum auf die Antwort der Tagesliste warten, nicht auf eine feste Zeit.
    const dayList = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith('/api/orders') &&
        new URL(res.url()).searchParams.get('view') === 'day' &&
        res.status() === 200,
    );
    await page.reload();
    await dayList;

    const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
    await expect(dialog.getByRole('heading', { name: `Bestellung ${number}` })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rowButton(page, CANCELLED)).toBeFocused();
    await expect(page).toHaveURL(/\/heute$/);
  });

  test('Neuladen mit offenem Blatt der Übersicht: Fokus auf dessen Überschrift', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openToday(page);
    const number = await orderNumberOf(page, OPEN_PICKUP);
    const dialog = await openSheetOf(page, OPEN_PICKUP);
    await dialog.getByRole('button', { name: 'In der Übersicht bearbeiten' }).click();
    await expect(page).toHaveURL(/\/\?order=[0-9a-f-]{36}$/);

    await page.reload();

    const overviewSheet = page.getByRole('dialog', {
      name: `Bestellung ${number}`,
    });
    await expect(
      overviewSheet.getByRole('heading', { name: `Bestellung ${number}` }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Doppeltipp auf die Zeile öffnet das Blatt genau einmal', async ({ page }) => {
    await signIn(page, seed);
    await openToday(page);
    const number = await orderNumberOf(page, CANCELLED);
    const before = await page.evaluate(() => history.length);

    await rowWith(page, CANCELLED).getByText(CANCELLED).dblclick();

    const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('region', { name: 'Verlauf' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
  });

  test('Tastatur: Tab und Umschalt+Tab kreisen im Blatt über Schließen, Bon drucken und Bearbeiten', async ({
    page,
  }) => {
    await signIn(page, seed);
    // Klingelt es, steht im Blatt zuerst „1 Minute stumm“; geprüft wird hier der Weg durch das Blatt.
    await acknowledgeAll(page);
    await openToday(page);
    const dialog = await openSheetOf(page, OPEN_PICKUP);
    const close = dialog.getByRole('button', { name: 'Schließen' });
    const print = dialog.getByRole('button', { name: 'Bon drucken' });
    const edit = dialog.getByRole('button', {
      name: 'In der Übersicht bearbeiten',
    });

    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(print).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(edit).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(edit).toBeFocused();
  });

  test('Tastatur: kommt das Detail nach dem Verlauf, bleibt Tab bis dahin auf „Schließen“ und führt danach weiter', async ({
    page,
  }) => {
    // Das Detail wartet, bis der Test es freigibt; der Verlauf lädt ungehindert.
    let releaseDetail: () => void = () => undefined;
    const detailReleased = new Promise<void>((resolve) => {
      releaseDetail = resolve;
    });
    await page.route(
      (url) => /\/api\/orders\/[0-9a-f-]{36}$/.test(url.pathname),
      async (route) => {
        await detailReleased;
        await route.continue();
      },
    );
    await signIn(page, seed);
    await openToday(page);
    const number = await orderNumberOf(page, OPEN_PICKUP);
    await rowWith(page, OPEN_PICKUP).getByText(OPEN_PICKUP).click();
    const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
    await expect(
      dialog.getByRole('region', { name: 'Verlauf' }).getByRole('listitem').first(),
    ).toBeVisible();
    const close = dialog.getByRole('button', { name: 'Schließen' });
    try {
      await expect(dialog).toContainText('Bestellung wird geladen…');
      await expect(dialog.getByRole('heading', { name: `Bestellung ${number}` })).toBeFocused();

      // Solange das Detail lädt, ist „Schließen“ der einzige Knopf: Tab und Umschalt+Tab kreisen dort und verlassen
      // das Blatt nicht.
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(close).toBeFocused();
    } finally {
      // Auch wenn eine Zusicherung davor scheitert, hängt keine Anfrage bis zum Abbau der Seite.
      releaseDetail();
    }

    await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
    // Das eintreffende Detail nimmt „Schließen“ den Fokus nicht; Tab erreicht jetzt die neuen Knöpfe.
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Bon drucken' })).toBeFocused();
  });

  test('Tastatur: nach „Erneut versuchen“ im Verlauf führt Tab weiter im Blatt', async ({
    page,
  }) => {
    let failHistory = true;
    await page.route(
      (url) => /\/api\/orders\/[0-9a-f-]{36}\/history$/.test(url.pathname),
      async (route) => {
        if (failHistory) {
          failHistory = false;
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{}',
          });
        } else {
          await route.continue();
        }
      },
    );
    await signIn(page, seed);
    await openToday(page);
    const number = await orderNumberOf(page, OPEN_PICKUP);
    await rowWith(page, OPEN_PICKUP).getByText(OPEN_PICKUP).click();
    const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
    const retry = dialog.getByRole('button', { name: 'Erneut versuchen' });
    await expect(retry).toBeVisible();

    await retry.focus();
    await page.keyboard.press('Enter');

    await expect(dialog.getByRole('heading', { name: 'Verlauf' })).toBeFocused();
    await expect(
      dialog.getByRole('region', { name: 'Verlauf' }).getByRole('listitem').first(),
    ).toBeVisible();
    // Das Detail lädt getrennt vom Verlauf; erst mit ihm steht der Knopf hinter dem Verlauf im Blatt.
    await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'In der Übersicht bearbeiten' })).toBeFocused();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse in den Fehlerzuständen des Blatts (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.route(
        (url) => /\/api\/orders\/[0-9a-f-]{36}\/history$/.test(url.pathname),
        (route) =>
          route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{}',
          }),
      );
      await signIn(page, seed);
      await openToday(page);

      const number = await orderNumberOf(page, CANCELLED);
      await rowWith(page, CANCELLED).getByText(CANCELLED).click();
      const dialog = page.getByRole('dialog', { name: `Bestellung ${number}` });
      await expect(dialog.getByText(/Verlauf ließ sich nicht laden/)).toBeVisible();
      await expectNoAxeViolations(page); // Verlauf gescheitert

      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.route(
        (url) => /\/api\/orders\/[0-9a-f-]{36}$/.test(url.pathname),
        (route) =>
          route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{}',
          }),
      );
      const other = await orderNumberOf(page, DELIVERED);
      await rowWith(page, DELIVERED).getByText(DELIVERED).click();
      const failed = page.getByRole('dialog', { name: `Bestellung ${other}` });
      await expect(failed.getByRole('heading', { level: 3, name: /schiefgelaufen/ })).toBeVisible();
      await expectNoAxeViolations(page); // Detail gescheitert
    });
  }

  test('sehr schmal (320 px): offenes Blatt ohne seitliches Scrollen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, seed);
    await openToday(page);

    await openSheetOf(page, DELIVERED);

    await expect
      .poll(() => noHScroll(page), {
        message: 'kein waagerechtes Scrollen mit Blatt bei 320 px',
      })
      .toBe(true);
  });

  test('Kontrastdesign (forced-colors): das Blatt hat einen Rand und bleibt bedienbar', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await openToday(page);

    const dialog = await openSheetOf(page, DELIVERED);

    expect(await dialog.evaluate((el) => getComputedStyle(el).borderLeftStyle)).toBe('solid');
    await dialog.getByRole('button', { name: 'Schließen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
