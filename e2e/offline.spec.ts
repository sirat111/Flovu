import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Ende-zu-Ende „Kein Netz“ auf „Neue Bestellung“ im echten Browser gegen den echten Server (ADR 0013:
// im Piloten bei Ausfall auf Papier, keine Warteschlange; ADR 0043: genau einmal anlegen). Netz weg per
// `context.setOffline(true)` oder per abgebrochener Anfrage (`page.route` … `abort`). Geprüft wird:
// Hinweis „Keine Verbindung“, Status „Offline“ im Kopf, kein Betrag, keine Anlage-Anfrage; zurück online
// erst nach erfolgreicher Prüfung von `GET /api/health`; nach der Rückkehr kein automatisches Senden und
// am Ende genau eine Bestellung. Der Service Worker ist gesperrt: er soll weder `page.route` umgehen noch
// die Seite mit einer neuen Fassung neu laden. axe läuft im Offline-Zustand auf „Neue Bestellung“ und in
// der Übersicht, bei gestörtem Server („Störung“) und nach der Rückkehr („Verbindung wieder da.“). Keine
// festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geraete-Code und eine Annahme-Person aus der Ausgabe.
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

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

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

async function openPickup(page: Page): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Abholung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

const EURO_AMOUNT = /\d+,\d{2}\s*€/;
const OFFLINE_DETAIL =
  /Diese Bestellung auf Papier aufnehmen; die Eingabe bleibt zum Abschreiben stehen\./;
const OFFLINE_REASON = 'Offline: diese Bestellung auf Papier aufnehmen.';
const BACK_ONLINE_LOCKED =
  /Verbindung wieder da — erst in der Übersicht prüfen, dann erneut versuchen oder verwerfen\./;
const OPEN_DURING_OUTAGE =
  /Während der Störung offen — schon auf Papier aufgenommen\? Dann verwerfen, nicht zusätzlich anlegen\./;

// Der Knopf der Karte, nicht die Zeile auf dem Zettel (deren Name beginnt genauso): ganzer Name.
function funghiOnMenu(page: Page): Locator {
  return page.getByRole('button', {
    name: /^23 Pizza Funghi \(erfunden\), groß \d+,\d{2}\s€ aufnehmen$/,
  });
}

async function addFunghiAndWaitForSum(page: Page): Promise<void> {
  await funghiOnMenu(page).click();
  await expect(ticket(page)).toContainText(EURO_AMOUNT);
}

async function toCustomerStep(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde$/ });
  if ((await next.count()) > 0) await next.click();
  await expect(page.getByRole('heading', { name: 'Kunde' })).toBeVisible();
}

async function fillCustomer(page: Page, name: string, phone: string): Promise<void> {
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(phone);
  await toCustomerStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill(name);
}

function createButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Bestellung anlegen' });
}

function offlineStatus(page: Page): Locator {
  return page.getByRole('banner').getByText(/^Offline$/);
}

// Zählt jede Anlage-Anfrage, die die Seite hinausschickt (auch abgebrochene).
function countCreateRequests(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/orders' && request.method() === 'POST') {
      count += 1;
    }
  });
  return () => count;
}

async function lostConnection(page: Page): Promise<void> {
  await page.context().setOffline(true);
}

// Netz wieder da; die App prüft beim `online`-Ereignis über /api/health.
async function connectionBack(page: Page): Promise<void> {
  await page.context().setOffline(false);
}

async function ordersNamed(page: Page, name: string): Promise<Locator> {
  await page
    .getByRole('banner')
    .getByRole('button', { name: /Übersicht/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  return page
    .getByRole('region', { name: /^Abholung und Mitnehmen\b/ })
    .getByRole('listitem')
    .filter({ hasText: name });
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Neue Bestellung ohne Netz', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Netz weg: Hinweis „auf Papier“, Status „Offline“, kein Betrag, Anlegen gesperrt und ohne Anfrage', async ({
    page,
  }) => {
    const name = 'Papierzettel Probe (erfunden)';
    const creates = countCreateRequests(page);
    await signIn(page, seed);
    await openPickup(page);
    await addFunghiAndWaitForSum(page);
    await fillCustomer(page, name, '+49 30 23125 801');

    await lostConnection(page);

    // „Keine Verbindung.“ allein steht auch in anderen Fehlermeldungen; der Papier-Satz ist eindeutig.
    const note = page.getByText(OFFLINE_DETAIL);
    await expect(note).toBeVisible();
    await expect(page.locator('.note--error').filter({ hasText: OFFLINE_DETAIL })).toContainText(
      'Keine Verbindung',
    );
    await expect(offlineStatus(page)).toBeVisible();
    await expect(ticket(page)).not.toContainText(EURO_AMOUNT);

    const create = createButton(page);
    await expect(create).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText(OFFLINE_REASON)).toBeVisible();
    await create.click({ force: true });
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0);
    expect(creates()).toBe(0);

    // Der Entwurf bleibt zum Abschreiben änderbar.
    await expect(page.getByRole('textbox', { name: /^Name/ })).toBeEditable();

    await connectionBack(page);
    await expect(note).toHaveCount(0);
    await expect(offlineStatus(page)).toHaveCount(0);
    await expect(ticket(page)).toContainText(EURO_AMOUNT);
    await expect(page.getByText(OPEN_DURING_OUTAGE)).toBeVisible();
    await expect(createButton(page)).not.toHaveAttribute('aria-disabled', 'true');
    expect(creates()).toBe(0);

    await createButton(page).click();
    await expect(page.getByRole('heading', { name: /^Bestellung .+ angelegt$/ })).toBeVisible();
    expect(creates()).toBe(1);
    await expect(await ordersNamed(page, name)).toHaveCount(1);
  });

  test('Vorschau scheitert am Netz und /api/health ist nicht erreichbar: offline ohne Browser-Meldung', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openPickup(page);
    await addFunghiAndWaitForSum(page);

    const healthChecks: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/health') healthChecks.push(request.method());
    });
    await page.route('**/api/orders/preview', (route) => route.abort('internetdisconnected'));
    await page.route('**/api/health', (route) => route.abort('internetdisconnected'));

    await funghiOnMenu(page).click();

    await expect(page.getByText(OFFLINE_DETAIL)).toBeVisible();
    await expect(offlineStatus(page)).toBeVisible();
    expect(healthChecks).toEqual(['GET']);

    // Prüfung gelingt wieder: zurück online, genau eine neue Vorschau mit Summe.
    await page.unroute('**/api/orders/preview');
    await page.unroute('**/api/health');
    const preview = page.waitForResponse(
      (res) => res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST',
    );
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect(page.getByText(OFFLINE_DETAIL)).toHaveCount(0);
    expect((await preview).status()).toBe(200);
    await expect(ticket(page)).toContainText(EURO_AMOUNT);
  });

  test('Netz bricht beim Anlegen ab: gesperrt, offline „Erneut versuchen“ ohne Wirkung, danach genau eine Bestellung', async ({
    page,
  }) => {
    const name = 'Funkloch beim Anlegen (erfunden)';
    const creates = countCreateRequests(page);
    await signIn(page, seed);
    await openPickup(page);
    await addFunghiAndWaitForSum(page);
    await fillCustomer(page, name, '+49 30 23125 802');

    // Die erste Anlage erreicht den Server nicht; die Prüfung danach auch nicht.
    let firstCreate = true;
    await page.route(
      (url) => url.pathname === '/api/orders',
      async (route) => {
        if (route.request().method() === 'POST' && firstCreate) {
          firstCreate = false;
          await route.abort('internetdisconnected');
          return;
        }
        await route.continue();
      },
    );
    await page.route('**/api/health', (route) => route.abort('internetdisconnected'));

    await createButton(page).click();

    const retry = page.getByRole('button', { name: 'Erneut versuchen' });
    await expect(retry).toBeVisible();
    await expect(page.getByText(OFFLINE_DETAIL)).toBeVisible();
    await expect(retry).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByRole('textbox', { name: /^Name/ })).not.toBeEditable();
    await retry.click({ force: true });
    expect(creates()).toBe(1);

    // Netz zurück: nichts wird von selbst gesendet, der Hinweis rät zur Übersicht.
    await page.unroute('**/api/health');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByText(BACK_ONLINE_LOCKED)).toBeVisible();
    await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
    expect(creates()).toBe(1);

    await retry.click();
    await expect(page.getByRole('heading', { name: /^Bestellung .+ angelegt$/ })).toBeVisible();
    expect(creates()).toBe(2);
    await expect(await ordersNamed(page, name)).toHaveCount(1);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße offline auf „Neue Bestellung“ und in der Übersicht (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openPickup(page);
      await addFunghiAndWaitForSum(page);

      await lostConnection(page);
      await expect(page.getByText(OFFLINE_DETAIL)).toBeVisible();
      await expect(offlineStatus(page)).toBeVisible();
      await expectNoAxeViolations(page);

      await page
        .getByRole('banner')
        .getByRole('button', { name: /Übersicht/ })
        .click();
      await expect(page.getByText('Jetzt auf Papier weiterarbeiten:')).toBeVisible();
      await expectNoAxeViolations(page);

      await connectionBack(page);
      await expect(page.getByText('Verbindung wieder da.')).toBeVisible();
      await expectNoAxeViolations(page);
    });

    test(`axe ohne Verstöße bei gestörtem Server auf „Neue Bestellung“ und in der Übersicht (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openPickup(page);

      // Der Server antwortet, ist aber gestört: Vorschau und Prüfung bekommen 503.
      const unavailable = { status: 503, contentType: 'application/json', body: '{"ok":false}' };
      await page.route('**/api/orders/preview', (route) => route.fulfill(unavailable));
      await page.route('**/api/health', (route) => route.fulfill(unavailable));
      await funghiOnMenu(page).click();

      await expect(page.getByRole('banner').getByText(/^Störung$/)).toBeVisible();
      await expect(page.getByText('Server gestört.')).toBeVisible();
      await expectNoAxeViolations(page);

      await page
        .getByRole('banner')
        .getByRole('button', { name: /Übersicht/ })
        .click();
      await expect(page.getByText('Jetzt auf Papier weiterarbeiten:')).toBeVisible();
      await expectNoAxeViolations(page);

      await page.unroute('**/api/orders/preview');
      await page.unroute('**/api/health');
    });

    test(`Anmeldeseite bei gestörtem Server: Hinweis auf Papier, axe ohne Verstöße, Personen nach der Rückkehr ohne Tipp (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      const unavailable = { status: 503, contentType: 'application/json', body: '{"ok":false}' };

      await page.goto('/');
      await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
      await page.getByRole('textbox').fill(seed.deviceCode);
      await page.getByRole('button', { name: /einrichten/i }).click();
      await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();

      // Schon das Einrichten fragt den Server: Die Störung beginnt erst danach, sonst sperrt sie die Bereichswahl.
      await page.route('**/api/auth/people', (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }),
      );
      await page.route('**/api/health', (route) => route.fulfill(unavailable));
      await page.getByRole('button', { name: /^Annahme/ }).click();

      await expect(page.getByRole('group', { name: 'Server gestört.' })).toBeVisible();
      await expect(
        page.getByText(/Neue Bestellungen solange auf Papier aufnehmen\./),
      ).toBeVisible();
      await expect(page.getByText(/Etwas ist schiefgelaufen/)).toHaveCount(0);
      await expectNoAxeViolations(page);

      await page.unroute('**/api/auth/people');
      await page.unroute('**/api/health');
      // Die App prüft beim `online`-Ereignis (sonst im Takt) — kein Tipp auf der Seite.
      await page.evaluate(() => window.dispatchEvent(new Event('online')));

      await expect(
        page.getByRole('button', {
          name: new RegExp(seed.person.displayName.replace(/[()]/g, '\\$&'), 'i'),
        }),
      ).toBeVisible();
      await expect(page.getByRole('group', { name: 'Server gestört.' })).toHaveCount(0);
    });

    test(`Ziffernfeld ohne Verbindung: „Anmelden“ gesperrt mit Grund, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await openPinPad(page, seed);

      await lostConnection(page);

      const button = page.getByRole('button', { name: 'Anmelden', exact: true });
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await expect(
        page.getByText('Keine Verbindung. Anmelden geht erst wieder mit Internet.'),
      ).toBeVisible();
      await expectNoAxeViolations(page);
      await connectionBack(page);
    });

    test(`Start bei gestörtem Server: Hinweis statt „Etwas ist schiefgelaufen“, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      const unavailable = { status: 503, contentType: 'application/json', body: '{"ok":false}' };
      await page.route('**/api/session', (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }),
      );
      await page.route('**/api/health', (route) => route.fulfill(unavailable));

      await page.goto('/');

      await expect(page.getByRole('heading', { name: 'Server gestört.' })).toBeVisible();
      await expect(page.getByText(/Etwas ist schiefgelaufen/)).toHaveCount(0);
      await expectNoAxeViolations(page);
      await page.unroute('**/api/session');
      await page.unroute('**/api/health');
    });
  }

  test('Kontrastdesign: ein gesperrtes „Anmelden“ erscheint in der Systemfarbe für Gesperrtes', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await openPinPad(page, seed, '');
    // Ohne PIN ist „Anmelden“ nicht verfügbar.
    const button = page.getByRole('button', { name: 'Anmelden', exact: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');

    const [color, grayText] = await button.evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.color = 'GrayText';
      document.body.append(probe);
      const gray = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).color, gray];
    });
    expect(color).toBe(grayText);
  });
});

// Einrichten, Person wählen und Ziffern eingeben, ohne „Anmelden“ zu tippen.
async function openPinPad(
  page: Page,
  data: SeedData,
  pin: string = data.person.pin,
): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', {
      name: new RegExp(data.person.displayName.replace(/[()]/g, '\\$&'), 'i'),
    })
    .click();
  await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
}

// --- Übersicht und „Heute“ bei Ausfall ------------------------------------------------------------
// Scheitert das Neuladen, bleibt die geladene Liste stehen (die Papier-Meldung sagt „Angezeigt ist der
// letzte geladene Stand.“). Antwortet der Server, lehnt aber ab, steht über den Spalten der ruhige
// Hinweis „Liste nicht aktuell.“. „Heute“ zeigt offline und bei gestörtem Server denselben Weg auf
// Papier als benannten Bereich. axe hell und dunkel in jedem dieser Zustände.

// Offene Seed-Bestellung zum Abholen (erfunden).
const SEED_PICKUP = 'Abholung Beispiel (erfunden)';
const STALE_TITLE = 'Liste nicht aktuell.';
const PAPER_WAY = /Neue Bestellungen (solange )?auf Papier aufnehmen\./;

function isOpenList(url: URL): boolean {
  return url.pathname === '/api/orders' && url.searchParams.get('view') === 'open';
}

function isDayList(url: URL): boolean {
  return url.pathname === '/api/orders' && url.searchParams.get('view') === 'day';
}

function overviewMain(page: Page): Locator {
  return page.locator('main.overview');
}

function seedPickupRow(page: Page): Locator {
  return overviewMain(page)
    .getByRole('region', { name: /^Abholung und Mitnehmen\b/ })
    .getByRole('listitem')
    .filter({ hasText: SEED_PICKUP });
}

function headPickupButton(page: Page): Locator {
  return page
    .getByRole('banner')
    .getByRole('group', { name: 'Neue Bestellung' })
    .getByRole('button', { name: /Abholung/ });
}

function dayMain(page: Page): Locator {
  return page.locator('main.day');
}

async function openTodayView(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Ansichten' })
    .getByRole('link', { name: 'Heute' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeVisible();
  await expect(dayMain(page).getByRole('table')).toBeVisible();
}

function seedPickupDayRow(page: Page): Locator {
  return dayMain(page).getByRole('table').getByRole('row').filter({ hasText: SEED_PICKUP });
}

const SERVICE_UNAVAILABLE = {
  status: 503,
  contentType: 'application/json',
  body: '{"ok":false}',
};

test.describe('Annahme · Übersicht und „Heute“ bei Ausfall', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Übersicht ohne Netz: Neuladen scheitert, die Liste bleibt unter der Papier-Meldung, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await expect(seedPickupRow(page)).toBeVisible();

      await lostConnection(page);
      await expect(offlineStatus(page)).toBeVisible();
      const reload = overviewMain(page).getByRole('button', { name: 'Neu laden' });
      await reload.click();

      await expect(page.getByText('Jetzt auf Papier weiterarbeiten:')).toBeVisible();
      // Die Papier-Meldung ist ein benannter Bereich, der Weg auf Papier ihre Beschreibung.
      await expect(
        overviewMain(page).getByRole('group', { name: 'Keine Verbindung.' }),
      ).toHaveAccessibleDescription(/Jetzt auf Papier weiterarbeiten:/);
      await expect(seedPickupRow(page)).toBeVisible();
      await expect(
        overviewMain(page).getByRole('button', { name: 'Erneut versuchen' }),
      ).toHaveCount(0);
      await expect(reload).toBeFocused();
      // Solange die Papier-Meldung steht, entfällt „Liste nicht aktuell.“.
      await expect(page.getByRole('group', { name: STALE_TITLE })).toHaveCount(0);
      await expect(headPickupButton(page)).not.toHaveAttribute('aria-disabled', 'true');
      await expectNoAxeViolations(page);

      await connectionBack(page);
      await expect(page.getByText('Jetzt auf Papier weiterarbeiten:')).toHaveCount(0);
      await overviewMain(page).getByRole('button', { name: 'Neu laden' }).click();
      await expect(seedPickupRow(page)).toBeVisible();
      await expect(page.getByRole('group', { name: STALE_TITLE })).toHaveCount(0);
    });

    test(`Übersicht bei gestörtem Server: Neuladen scheitert, die Liste bleibt unter „Server gestört.“, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await expect(seedPickupRow(page)).toBeVisible();

      await page.route(isOpenList, (route) => route.fulfill(SERVICE_UNAVAILABLE));
      await page.route('**/api/health', (route) => route.fulfill(SERVICE_UNAVAILABLE));
      await overviewMain(page).getByRole('button', { name: 'Neu laden' }).click();

      await expect(page.getByRole('banner').getByText(/^Störung$/)).toBeVisible();
      await expect(
        overviewMain(page).getByRole('group', { name: 'Server gestört.' }),
      ).toBeVisible();
      await expect(seedPickupRow(page)).toBeVisible();
      await expect(page.getByRole('group', { name: STALE_TITLE })).toHaveCount(0);
      await expect(
        overviewMain(page).getByRole('button', { name: 'Erneut versuchen' }),
      ).toHaveCount(0);
      await expect(headPickupButton(page)).not.toHaveAttribute('aria-disabled', 'true');
      await expectNoAxeViolations(page);

      await page.unroute(isOpenList);
      await page.unroute('**/api/health');
    });

    test(`Übersicht: Server lehnt das Neuladen ab, Hinweis „Liste nicht aktuell.“ über der stehenden Liste, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await expect(seedPickupRow(page)).toBeVisible();

      // Eine Antwort unter 500: die Verbindung gilt als da, nur diese Liste kam nicht.
      await page.route(isOpenList, (route) =>
        route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"x"}' }),
      );
      await overviewMain(page).getByRole('button', { name: 'Neu laden' }).click();

      const stale = page.getByRole('group', { name: STALE_TITLE });
      await expect(stale).toBeVisible();
      await expect(stale).toHaveAccessibleDescription(/Angezeigt ist der letzte geladene Stand\./);
      await expect(seedPickupRow(page)).toBeVisible();
      await expect(offlineStatus(page)).toHaveCount(0);
      await expectNoAxeViolations(page);

      // Geht dann das Netz weg, steht nur noch die Papier-Meldung über der Liste.
      await lostConnection(page);
      await expect(page.getByText('Jetzt auf Papier weiterarbeiten:')).toBeVisible();
      await expect(stale).toHaveCount(0);
      await expect(seedPickupRow(page)).toBeVisible();
      await connectionBack(page);
      await expect(page.getByText('Jetzt auf Papier weiterarbeiten:')).toHaveCount(0);

      await page.unroute(isOpenList);
      await overviewMain(page).getByRole('button', { name: 'Neu laden' }).click();
      await expect(stale).toHaveCount(0);
      await expect(seedPickupRow(page)).toBeVisible();
    });

    test(`„Heute“ ohne Netz: Hinweis „auf Papier“, Tagesliste bleibt beim Neuladen, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openTodayView(page);
      await expect(seedPickupDayRow(page)).toBeVisible();
      const note = dayMain(page).getByRole('group', { name: 'Keine Verbindung.' });
      await expect(note).toHaveCount(0);

      await lostConnection(page);

      await expect(note).toBeVisible();
      await expect(note).toContainText(PAPER_WAY);
      await expect(offlineStatus(page)).toBeVisible();
      await expect(headPickupButton(page)).not.toHaveAttribute('aria-disabled', 'true');
      await expectNoAxeViolations(page);

      await dayMain(page).getByRole('button', { name: 'Neu laden' }).click();
      // Offline ein Kasten: der Papier-Hinweis nennt den Stand, kein zweiter Kasten „Stand von“.
      await expect(note).toHaveAccessibleDescription(/Angezeigt ist der Stand von \d{2}:\d{2}\./);
      await expect(
        dayMain(page)
          .locator('.note')
          .filter({ hasText: /Keine Verbindung — Stand von/ }),
      ).toHaveCount(0);
      await expect(
        dayMain(page)
          .locator('.note')
          .filter({ hasText: /Keine Verbindung/ }),
      ).toHaveCount(1);
      await expect(seedPickupDayRow(page)).toBeVisible();
      await expectNoAxeViolations(page);

      await connectionBack(page);
      await expect(note).toHaveCount(0);
    });

    test(`„Heute“ bei gestörtem Server: Hinweis „Server gestört.“ mit dem Weg auf Papier, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await openTodayView(page);
      await expect(seedPickupDayRow(page)).toBeVisible();

      await page.route(isDayList, (route) => route.fulfill(SERVICE_UNAVAILABLE));
      await page.route('**/api/health', (route) => route.fulfill(SERVICE_UNAVAILABLE));
      await dayMain(page).getByRole('button', { name: 'Neu laden' }).click();

      await expect(page.getByRole('banner').getByText(/^Störung$/)).toBeVisible();
      const note = dayMain(page).getByRole('group', { name: 'Server gestört.' });
      await expect(note).toBeVisible();
      await expect(note).toContainText(PAPER_WAY);
      await expect(seedPickupDayRow(page)).toBeVisible();
      await expectNoAxeViolations(page);

      await page.unroute(isDayList);
      await page.unroute('**/api/health');
    });

    test(`„Heute“ ohne Netz geöffnet: nur der Papier-Hinweis, keine zweite Fehlerfläche, axe ohne Verstöße; nach der Rückkehr lädt die Liste (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await lostConnection(page);
      await expect(offlineStatus(page)).toBeVisible();

      await page
        .getByRole('navigation', { name: 'Ansichten' })
        .getByRole('link', { name: 'Heute' })
        .click();
      await expect(
        page.getByRole('heading', { level: 1, name: 'Bestellungen heute' }),
      ).toBeVisible();

      const note = dayMain(page).getByRole('group', { name: 'Keine Verbindung.' });
      await expect(note).toBeVisible();
      await expect(note).toContainText(PAPER_WAY);
      await expect(dayMain(page).getByRole('heading', { name: 'Keine Verbindung.' })).toHaveCount(
        0,
      );
      await expect(dayMain(page).getByText('Keine Verbindung.', { exact: true })).toHaveCount(1);
      await expectNoAxeViolations(page);

      await connectionBack(page);
      await expect(note).toHaveCount(0);
      // Von selbst oder per Knopf auf der Seite — welcher Weg, legt dieser Test nicht fest.
      const table = dayMain(page).getByRole('table');
      const retry = dayMain(page).getByRole('button', { name: /Erneut versuchen|Neu laden/ });
      await expect(table.or(retry).first()).toBeVisible();
      if (!(await table.isVisible())) await retry.first().click();
      await expect(seedPickupDayRow(page)).toBeVisible();
    });

    test(`„Heute“ bei gestörtem Server geöffnet: nur „Server gestört.“, kein „Etwas ist schiefgelaufen“, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      await page.route(isDayList, (route) => route.fulfill(SERVICE_UNAVAILABLE));
      await page.route('**/api/health', (route) => route.fulfill(SERVICE_UNAVAILABLE));

      await page
        .getByRole('navigation', { name: 'Ansichten' })
        .getByRole('link', { name: 'Heute' })
        .click();

      await expect(page.getByRole('banner').getByText(/^Störung$/)).toBeVisible();
      const note = dayMain(page).getByRole('group', { name: 'Server gestört.' });
      await expect(note).toBeVisible();
      await expect(note).toContainText(PAPER_WAY);
      await expect(dayMain(page).getByText(/Etwas ist schiefgelaufen/)).toHaveCount(0);
      await expectNoAxeViolations(page);

      await page.unroute(isDayList);
      await page.unroute('**/api/health');
    });
  }
});
