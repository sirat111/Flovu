import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import {
  ENV_SOURCE_FLAG,
  ENV_SOURCE_FLAG_VALUE,
} from '../packages/db/test/helpers/test-env-source.js';
import {
  axeBothSchemes,
  enterRestaurant,
  expectNoOverflow,
  LOCK_REASON,
  SEED_RESTAURANT,
  shot,
} from './betreiber-im-betrieb.js';
import { enrolSeedRestaurant, ensureDemoCustomers } from './betreiber-konto.js';
import {
  COLA,
  createComboViaApi,
  enterOwner,
  escapeForRegExp,
  MARGHERITA,
  prepareComboMenu,
  SALAD,
  SALAD_NUMBER,
  SALAMI,
  seedAndRead,
  setUpDevice,
  SIZE_32,
} from './kombi-testaufbau.js';

// Im Betreiber-Zugriff (ADR 0075) Bestellungen aufnehmen und ändern, im echten Browser gegen den echten Server:
// Abholung mit Kombi, danach geändert und der geänderte Bon am nachgestellten Drucker; Mitnehmen; Lieferung mit den
// Ausnahmen, die nur eine Person des Restaurants geben darf (Gesamtpreis von Hand, unter dem Mindestbestellwert, ohne
// Straße oder Hausnummer): gesperrt mit Grund und in keiner Anfrage. Kein Kundenvorschlag, keine Anfrage an die
// Kundensuche, nichts auf dem Rechner abgelegt. Der Verlauf nennt den Betreiber. Dazu die vier Breiten, hell und dunkel
// mit axe. Alles erfunden, keine festen Wartezeiten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const fromEnvironment = process.env[ENV_SOURCE_FLAG] === ENV_SOURCE_FLAG_VALUE;

const COMBO = 'Familienabend (erfunden)';
const FUNGHI = 'Pizza Funghi (erfunden)';
const ALTDORF_OPTION = 'Altdorf (erfunden) · 99911';
const WIDTHS = [1280, 800, 390, 360] as const;
// Felder einer Anfrage, die eine Ausnahme einer Person tragen; die offene Adresse ist ein fehlendes Feld (unten).
const EXCEPTION_FIELDS = ['manual_total_cents', 'waive_minimum_order'];

let tenantId: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser, baseURL }) => {
  const seed = seedAndRead();
  ensureDemoCustomers();
  tenantId = enrolSeedRestaurant();
  // Die Kombi legt der Inhaber an, unter dem Rechnernamen des Restaurants.
  const context = await browser.newContext({
    baseURL: `http://127.0.0.1:${new URL(baseURL ?? '').port}`,
    serviceWorkers: 'block',
  });
  const owner = await context.newPage();
  await setUpDevice(owner, seed);
  await enterOwner(owner, seed);
  await createComboViaApi(owner, await prepareComboMenu(owner), {
    name: COMBO,
    priceCents: 2790,
  });
  await context.close();
});

// Was die App an das Restaurant schickt: Vorschau, Anlegen, Ändern, Kundensuche.
interface Sent {
  readonly bodies: string[];
  readonly customerSearches: string[];
}

function watchRequests(page: Page): Sent {
  const sent: Sent = { bodies: [], customerSearches: [] };
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/customers')) sent.customerSearches.push(pathname);
    if (pathname.startsWith('/api/orders') && request.method() === 'POST') {
      sent.bodies.push(request.postData() ?? '');
    }
  });
  return sent;
}

function expectNoExceptionSent(sent: Sent): void {
  expect(sent.bodies.length).toBeGreaterThan(0);
  for (const field of EXCEPTION_FIELDS) expect(sent.bodies.join('\n')).not.toContain(field);
  expect(sent.customerSearches).toEqual([]);
}

const isPreview = (request: Request): boolean =>
  new URL(request.url()).pathname === '/api/orders/preview' && request.method() === 'POST';

const ticket = (page: Page): Locator => page.getByRole('complementary', { name: 'Bestellzettel' });
const createButton = (page: Page): Locator =>
  page.getByRole('button', { name: 'Bestellung anlegen' });
const totalLine = (page: Page): Locator =>
  ticket(page).getByRole('button', { name: /Gesamtpreis ändern/ });
const accessBar = (page: Page): Locator => page.getByRole('region', { name: 'Betreiber-Zugriff' });

async function start(page: Page, type: 'Lieferung' | 'Abholung' | 'Mitnehmen'): Promise<void> {
  await page
    .getByRole('banner')
    .getByRole('group', { name: 'Neue Bestellung' })
    .getByRole('button', { name: type })
    .click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
  await expect(accessBar(page)).toBeVisible();
}

// Ein Tipp in der Karte nimmt ein Stück auf; wartet auf die Rechnung des Servers dazu.
async function take(page: Page, entry: RegExp, query?: string): Promise<void> {
  if (query !== undefined) {
    await page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ }).fill(query);
  }
  const answered = page.waitForResponse((response) => isPreview(response.request()));
  await page.getByRole('region', { name: 'Karte' }).getByRole('button', { name: entry }).click();
  expect((await answered).status()).toBe(200);
}

// Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
const dish = (number: string, name: string, size?: string): RegExp =>
  new RegExp(`^${number} ${escapeForRegExp(name)}${size === undefined ? '' : `, ${size} `}`);

async function toCustomerStep(page: Page): Promise<void> {
  const next = ticket(page).getByRole('button', { name: /^Weiter: Kunde/ });
  // Taste statt Tipp: „Bestellung anlegen“ folgt sofort (Tipp-Schutz).
  if ((await next.count()) > 0) await next.press('Enter');
  await expect(page.getByRole('textbox', { name: /^Name/ })).toBeVisible();
}

async function create(page: Page): Promise<{ readonly id: string; readonly number: string }> {
  const created = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/orders' && response.request().method() === 'POST',
  );
  await createButton(page).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const body: unknown = await response.json();
  const text = (key: string): string => {
    const value: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
    if (typeof value !== 'string') throw new Error(`Antwort ohne ${key}`);
    return value;
  };
  const number = text('order_number');
  await expect(page.getByRole('heading', { name: `Bestellung ${number} angelegt` })).toBeFocused();
  return { id: text('order_id'), number };
}

// Gesperrt heißt: fokussierbar, mit dem Grund verbunden, ein Tipp öffnet und schickt nichts.
async function expectLocked(page: Page, control: Locator, reason: RegExp): Promise<void> {
  await expect(control).toHaveAttribute('aria-disabled', 'true');
  await expect(control).toHaveAccessibleDescription(reason);
  const seen: string[] = [];
  const onRequest = (request: Request) => seen.push(request.url());
  page.on('request', onRequest);
  await control.focus();
  await page.keyboard.press('Enter');
  // Playwright tippt `aria-disabled` nur mit `force`.
  await control.click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  page.off('request', onRequest);
  expect(seen).toEqual([]);
}

const LOCKED = new RegExp(escapeForRegExp(LOCK_REASON.replace(/\.$/, '')));

async function expectNothingStored(page: Page): Promise<void> {
  const stored = await page.evaluate(async () => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    databases: (await indexedDB.databases()).length,
  }));
  expect(stored).toEqual({ local: 0, session: 0, databases: 0 });
}

interface Printer {
  readonly device: string;
  readonly key: string;
}

// Drucker des Restaurants über denselben Befehl wie im Betrieb; die Zugangsdaten gibt er nur einmal aus.
function registerPrinter(): Printer {
  const output = execFileSync(
    process.execPath,
    [
      ...(fromEnvironment ? [] : ['--env-file=.env']),
      '--import',
      './apps/api/demo/enable-ts.mjs',
      'apps/api/ops/register-printer.ts',
      '--tenant',
      tenantId,
    ],
    { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const device = /^Geräte-ID\s+(\S+)$/m.exec(output)?.[1];
  const key = /^Schlüssel\s+(\S+)$/m.exec(output)?.[1];
  if (device === undefined || key === undefined) throw new Error('Drucker nicht angelegt');
  return { device, key };
}

// Ein Takt des Druckers (CloudPRNT): fragen, holen, bestätigen, bis nichts mehr wartet; gibt die Zahl der Bons zurück.
async function printAll(printer: Printer, origin: string): Promise<number> {
  const url = `${origin}/api/cloudprnt`;
  const authorization = `Basic ${Buffer.from(`${printer.device}:${printer.key}`).toString('base64')}`;
  const where = 'uid=erfundene-drucker-uid-0002&mac=02%3A00%3A00%3A00%3A00%3A02';
  for (let printed = 0; ; printed += 1) {
    const polled = await fetch(url, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        status: '23 86 00 00 00 00 00 00 00',
        printerMAC: '02:00:00:00:00:02',
        printingInProgress: false,
        statusCode: '200%20OK',
      }),
    });
    expect(polled.status).toBe(200);
    const answer: unknown = await polled.json();
    const ready: unknown =
      typeof answer === 'object' && answer !== null ? Reflect.get(answer, 'jobReady') : undefined;
    if (ready !== true) return printed;
    const type = encodeURIComponent('application/vnd.star.starprnt');
    const job = await fetch(`${url}?${where}&type=${type}`, { headers: { authorization } });
    expect(job.status).toBe(200);
    await job.arrayBuffer();
    const confirmed = await fetch(`${url}?code=200%20OK&${where}`, {
      method: 'DELETE',
      headers: { authorization },
    });
    expect(confirmed.status).toBe(200);
  }
}

test('Abholung mit Kombi aufnehmen, ändern und den geänderten Bon drucken; im Verlauf steht „Betreiber“', async ({
  page,
}) => {
  test.slow();
  const printer = registerPrinter();
  const sent = watchRequests(page);
  const origin = await enterRestaurant(page, SEED_RESTAURANT);
  await printAll(printer, origin);

  await start(page, 'Abholung');
  await take(page, dish('1', MARGHERITA, SIZE_32));
  await take(page, dish('2', SALAMI, SIZE_32));
  await take(page, dish(SALAD_NUMBER, SALAD), 'Salat');
  await take(page, dish('40', COLA), 'Cola');
  await ticket(page)
    .getByRole('button', { name: `Wählen: Kombi ${COMBO}` })
    .click();
  await expect(ticket(page).getByRole('group', { name: `Kombi ${COMBO}` })).toBeVisible();
  await page.getByLabel(/^Rufnummer/).fill('+49 30 23125 821');
  await toCustomerStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill('Betreiber-Abholung (erfunden)');
  const order = await create(page);
  await axeBothSchemes(page, 'angelegt');
  // Der Bon entsteht nach der Antwort aus dem Ereignis der Bestellung.
  await expect.poll(() => printAll(printer, origin)).toBeGreaterThan(0);

  // Ändern: eine Pizza mehr; gerechnet wird am Server.
  await page.goto(`${origin}/?order=${order.id}`);
  const sheet = page.getByRole('dialog', { name: `Bestellung ${order.number}` });
  await expect(sheet.getByText(LOCK_REASON)).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Ändern', exact: true }).click();
  const view = page.getByRole('region', { name: `Bestellung ${order.number} ändern` });
  await expect(view.getByText('Neue Summe', { exact: true })).toBeVisible();
  await expect(view.getByRole('region', { name: 'Betreiber-Zugriff' })).toBeVisible();
  await view.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ }).fill('Funghi');
  const recomputed = page.waitForResponse((response) => isPreview(response.request()));
  await view.getByRole('button', { name: dish('23', FUNGHI, SIZE_32) }).click();
  expect((await recomputed).status()).toBe(200);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width > 800 ? 800 : 844 });
    await expectNoOverflow(page, `beim Ändern bei ${width} px`);
    if (width === 1280 || width === 390) await axeBothSchemes(page, `aendern-${width}`);
    else await shot(page, `aendern-${width}-light`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await view.getByRole('button', { name: 'Änderung speichern' }).click();
  await expect(
    page.getByRole('heading', { name: `Bestellung ${order.number} geändert` }),
  ).toBeVisible();

  // Der alte Bon ist gedruckt: der geänderte wird angeboten, einmal angefordert und kommt.
  await expect(view).toContainText('oder dem Restaurant Bescheid geben');
  await axeBothSchemes(page, 'geaendert');
  await view.getByRole('button', { name: 'Geänderten Bon drucken' }).click();
  await expect(view).toContainText('Geänderter Bon ist angefordert');
  await expect.poll(() => printAll(printer, origin)).toBe(1);
  await view.getByRole('button', { name: 'Fertig' }).click();

  // Der Verlauf steht im Blatt unter „Heute“.
  await sheet.getByRole('button', { name: 'Schließen' }).click();
  await page.getByRole('link', { name: 'Heute', exact: true }).click();
  await page
    .getByRole('table')
    .getByRole('row')
    .filter({ hasText: 'Betreiber-Abholung (erfunden)' })
    .getByText('Betreiber-Abholung (erfunden)')
    .click();
  const history = sheet.getByRole('region', { name: 'Verlauf' });
  await expect(
    history.getByRole('listitem').filter({ hasText: 'Geändert (Fassung 2)' }),
  ).toContainText('Betreiber');
  await expect(history.getByRole('listitem').first()).toContainText('Betreiber');
  await expect(page.getByText(/Papier|von Hand schreiben|Gesamtpreis von Hand/)).toHaveCount(0);
  expectNoExceptionSent(sent);
  await expectNothingStored(page);
});

test('Mitnehmen aufnehmen', async ({ page }) => {
  const sent = watchRequests(page);
  await enterRestaurant(page, SEED_RESTAURANT);
  await start(page, 'Mitnehmen');
  await take(page, dish('23', FUNGHI, SIZE_32));
  await toCustomerStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill('Betreiber-Mitnahme (erfunden)');
  await create(page);
  expectNoExceptionSent(sent);
});

test('Lieferung: Gesamtpreis, Mindestbestellwert und offene Adresse sind gesperrt und in keiner Anfrage; ohne Ausnahme geht sie durch', async ({
  page,
}) => {
  test.slow();
  const sent = watchRequests(page);
  await enterRestaurant(page, SEED_RESTAURANT);
  await start(page, 'Lieferung');
  await take(page, dish('23', FUNGHI, SIZE_32));

  // Eine vollständige Rufnummer fragt die Kundensuche nicht.
  await page.getByLabel(/^Rufnummer/).fill('+49 30 23125 822');
  await toCustomerStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill('Betreiber-Lieferung (erfunden)');
  const priced = page.waitForResponse((response) =>
    (response.request().postData() ?? '').includes('"delivery_address"'),
  );
  await page.getByRole('combobox', { name: 'Zone' }).selectOption({ label: ALTDORF_OPTION });
  expect((await priced).status()).toBe(200);

  // Ohne Straße und Hausnummer, danach unter dem Mindestbestellwert: gesperrt, der Grund nennt den nächsten Schritt.
  await expectLocked(page, createButton(page), /ohne Straße und Hausnummer anlegen/);
  await page.getByRole('combobox', { name: 'Straße', exact: true }).fill('Linienweg (erfunden)');
  await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
  await page
    .getByRole('group', { name: 'Adresse merken?' })
    .getByRole('button', { name: 'Nein' })
    .click();
  await expect(createButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(createButton(page)).toHaveAccessibleDescription(
    /unter dem Mindestbestellwert von .* anlegen/,
  );
  // Der Tipp führt zu den Artikeln, ohne Rückfrage nach einer Ausnahme.
  await createButton(page).click({ force: true });
  await expect(page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await toCustomerStep(page);
  await axeBothSchemes(page, 'unter-mindestwert');

  await page.getByRole('button', { name: 'Artikel ergänzen' }).click();
  await take(page, dish('23', FUNGHI, SIZE_32));
  await toCustomerStep(page);
  await expect(createButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expectLocked(page, totalLine(page), LOCKED);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width > 800 ? 800 : 844 });
    await expect(accessBar(page)).toBeAttached();
    await expectNoOverflow(page, `bei der Aufnahme bei ${width} px`);
    // Knopf und Summenzeile bleiben ganz erreichbar, ihr Grund steht dabei.
    for (const control of [createButton(page), totalLine(page)]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await axeBothSchemes(page, `lieferung-${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  await create(page);
  expectNoExceptionSent(sent);
  expect(sent.bodies.filter((body) => body.includes('"idempotency_key"'))).toEqual([
    expect.stringMatching(/"street":"Linienweg \(erfunden\)","house_number":"7a"/),
  ]);
  await expectNothingStored(page);
});
