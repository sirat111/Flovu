import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import {
  OpenOrdersResponseSchema,
  OperatorSessionInfoSchema,
} from '../packages/schemas/src/index.js';
import {
  accessAuditOf,
  createOperatorAccount,
  enrolSeedRestaurant,
  ensureDemoCustomers,
} from './betreiber-konto.js';
import { axeBothSchemes, LOCK_REASON, shot } from './betreiber-im-betrieb.js';

// Der Betreiber im Betrieb eines Restaurants als Ganzes (ADR 0075), im echten Browser über beide Rechnernamen: von
// der Kundenseite über die erneute Code-Abfrage in die Restaurant-App, dort durchgehend der Hinweisbalken und die
// Bestellungen: Was der Server erlaubt, geht wie beim Personal und steht als „Betreiber“ im Verlauf; das Übrige ist mit
// Grund gesperrt. Nichts auf dem Rechner abgelegt, kein Ausfall-Stand eines anderen Restaurants, Anfrage, Beginn und Ende
// im Betreiber-Protokoll, „Zugriff beenden“, ein Ende von der Betreiber-Seite und ein zweites Einlösen desselben Tickets,
// die Ansage kurz vor dem spätesten Ende und die Endseite nach einem Ende ohne Knopf. Keine festen Wartezeiten — nur
// Warten auf Zustand. Restaurants, Konten und Bestellungen sind
// erfunden.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const WIDTHS = [1280, 800, 390, 360] as const;
const AXE_WIDTH_NARROW = 390;
const MIN_TARGET_PX = 52;

// Erfundene Kunden aus dem Verzeichnis (`ensureDemoCustomers`); sie haben weder Bestellungen noch Personen.
const RESTAURANT_A = 'Pizzeria Sonnenschein (erfunden)';
const RESTAURANT_C = 'Imbiss Mondschein (erfunden)';
// Das Restaurant der Testdaten (`pnpm seed`) mit Gerät, Personen und offenen Bestellungen; im Verzeichnis über
// `enrolSeedRestaurant`. Betreten im Hauptablauf, als Restaurant B das, das vorher echt im Browser arbeitete.
const RESTAURANT_B = 'Pizzeria Vorführung (erfunden)';
// Bestellungen aus den Testdaten: eine unquittierte Lieferung und eine quittierte Abholung.
const UNACKNOWLEDGED = 'Familie Muster (erfunden)';
const ACKNOWLEDGED = 'Abholung Beispiel (erfunden)';
const B_TRACES = [
  RESTAURANT_B,
  'Lindenweg (erfunden)',
  'Spaghetti Bolognese (erfunden)',
  'Pizza Salami (erfunden)',
];

const NOTE = 'Klingel geht nicht (erfunden)';
const ACCESS_COOKIE = '__Host-flovu_staff_access';
const STAFF_COOKIE = '__Host-fluvo_session';
const MARK_COOKIE = '__Host-flovu_staff_access_mark';
const OPERATOR_COOKIE = '__Host-flovu_operator';
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

// Setzt die Test-DB neu und liest Geräte-Code und eine Annahme-Person des Restaurants B aus der Ausgabe.
function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());
  let person: { readonly displayName: string; readonly pin: string } | undefined;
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
  return { deviceCode: codeLine.trim(), ...person };
}

let seed: SeedData;
let seedTenantId: string;

test.beforeAll(() => {
  // Erst die Testdaten (sie leeren die Datenbank), dann die Kunden im Verzeichnis — sie entstehen nur in ein leeres —,
  // zuletzt das Restaurant der Testdaten dazu.
  seed = seedAndRead();
  ensureDemoCustomers();
  seedTenantId = enrolSeedRestaurant();
});

// Die Restaurant-App liegt unter dem anderen Rechnernamen desselben Servers.
function restaurantOrigin(baseURL: string | undefined): string {
  return `http://127.0.0.1:${new URL(baseURL ?? '').port}`;
}

const accessBar = (page: Page) => page.getByRole('region', { name: /^Betreiber-Zugriff/ });

async function expectBar(page: Page, restaurant: string, where: string): Promise<void> {
  const bar = accessBar(page);
  await expect(bar, `Balken ${where}`).toBeVisible();
  await expect(bar, `Balken ${where}`).toContainText(`Betreiber-Zugriff auf ${restaurant}.`);
  await expect(bar, `Balken ${where}`).toContainText(
    'Was du änderst, steht dort als „Betreiber“ im Verlauf.',
  );
  await expect(bar, `Balken ${where}`).not.toContainText(LOCK_REASON);
  await expect(bar, `Balken ${where}`).toContainText(/endet spätestens \d{1,2}:\d{2}/);
  await expect(bar.getByRole('button', { name: 'Zugriff beenden' })).toBeVisible();
}

interface Entered {
  readonly login: string;
  readonly ticket: string;
  readonly redeemUrl: string;
  readonly tenantId: string;
  readonly customerUrl: string;
  readonly origin: string;
  // Namen der Cookies, die der Browser beim Einlösen mitschickte (ohne Werte).
  readonly redeemCookies: readonly string[];
}

// Anmelden im Betreiber-Bereich, Kundenseite, „In den Betrieb gehen“, Code erneut, Einlösen: bis in die App.
async function enterRestaurant(page: Page, restaurant: string): Promise<Entered> {
  const account = createOperatorAccount();
  await page.goto('/');
  await page.getByLabel('Anmeldename').fill(account.login);
  await page.getByLabel('Passwort').fill(account.password);
  await page.getByLabel('Code', { exact: true }).fill(account.code());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page
    .getByRole('table', { name: 'Alle Restaurants' })
    .getByRole('link', { name: restaurant })
    .click();
  const enter = page
    .getByRole('region', { name: 'Betrieb' })
    .getByRole('button', { name: 'In den Betrieb gehen' });
  await enter.click();
  const customerUrl = page.url();
  const tenantId = new URL(customerUrl).pathname.split('/').at(-1) ?? '';
  const form = page.getByRole('form', { name: 'Code bestätigen' });
  const redeemed = page.waitForResponse((response) =>
    response.url().endsWith('/api/staff-access/redeem'),
  );
  await form.getByRole('textbox', { name: 'Code' }).fill(account.code());
  await form.getByRole('button', { name: 'Betrieb öffnen' }).click();
  const redeem = await redeemed;
  expect(redeem.status()).toBe(303);
  const ticket = new URLSearchParams(redeem.request().postData() ?? '').get('ticket') ?? '';
  expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const origin = new URL(redeem.url()).origin;
  const redeemCookies = ((await redeem.request().allHeaders())['cookie'] ?? '')
    .split(';')
    .map((pair) => pair.split('=')[0]?.trim() ?? '')
    .filter((name) => name !== '');
  await page.waitForURL(`${origin}/**`);
  return {
    login: account.login,
    ticket,
    redeemUrl: redeem.url(),
    tenantId,
    customerUrl,
    origin,
    redeemCookies,
  };
}

// Ein gesperrter Knopf: sichtbar, fokussierbar, nennt den Grund, und ein Tipp schickt nichts Änderndes.
async function expectLocked(
  page: Page,
  button: ReturnType<Page['getByRole']>,
  mutating: () => readonly string[],
): Promise<void> {
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  // `aria-disabled`, nie `disabled`: sonst erreichte die Tastatur ihn nicht.
  expect(await button.evaluate((element) => element.hasAttribute('disabled'))).toBe(false);
  await expect(button).toHaveAccessibleDescription(new RegExp(LOCK_REASON.replace('.', '\\.')));
  await button.focus();
  await expect(button).toBeFocused();
  const before = mutating().length;
  const url = page.url();
  const dialogs = await page.getByRole('dialog').count();
  // Mit der Tastatur und als Tipp; Playwright selbst tippt `aria-disabled` nur mit `force`.
  await page.keyboard.press('Enter');
  await button.click({ force: true });
  // Der Grund steht sichtbar da; die Seite bleibt, es öffnet sich nichts.
  await expect(page.getByText(LOCK_REASON).first()).toBeVisible();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('dialog')).toHaveCount(dialogs);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(mutating().slice(before)).toEqual([]);
}

// Offen wie beim Personal: nicht gesperrt und ohne Grund.
async function expectOpen(button: ReturnType<Page['getByRole']>): Promise<void> {
  await expect(button).toBeVisible();
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  await expect(button).not.toHaveAccessibleDescription(new RegExp(LOCK_REASON.replace('.', '\\.')));
}

interface StorageState {
  readonly localStorage: number;
  readonly databases: readonly string[];
  readonly apiCacheEntries: readonly string[];
  readonly workers: number;
}

function storageState(page: Page): Promise<StorageState> {
  return page.evaluate(async () => {
    const databases = (await indexedDB.databases()).map((database) => database.name ?? '');
    const apiCacheEntries: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname.startsWith('/api/')) apiCacheEntries.push(request.url);
      }
    }
    const workers = (await navigator.serviceWorker.getRegistrations()).length;
    return { localStorage: window.localStorage.length, databases, apiCacheEntries, workers };
  });
}

// Liest den Ausfall-Stand wie die App, ohne die Datenbank anzulegen.
function storedSnapshot(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const known = await indexedDB.databases();
    if (!known.some((database) => database.name === 'fluvo-outage')) return null;
    return new Promise<string | null>((resolve, reject) => {
      const open = indexedDB.open('fluvo-outage');
      open.onerror = () => reject(new Error('open failed'));
      open.onsuccess = () => {
        const database = open.result;
        const read = database.transaction('snapshot').objectStore('snapshot').get('current');
        read.onerror = () => reject(new Error('read failed'));
        read.onsuccess = () => {
          database.close();
          resolve(read.result === undefined ? null : JSON.stringify(read.result));
        };
      };
    });
  });
}

// Eine Bestellung der Übersicht (Liste) oder von „Heute“ (Tabelle) über ihren Öffnen-Knopf; das Blatt trägt ihre Nummer.
async function openOrder(
  page: Page,
  text: string,
  row: 'listitem' | 'row' = 'listitem',
): Promise<ReturnType<Page['getByRole']>> {
  const open = page
    .getByRole(row)
    .filter({ hasText: text })
    .getByRole('button', { name: /öffnen$/ })
    .first();
  const label = (await open.getAttribute('aria-label')) ?? (await open.textContent()) ?? '';
  const number = /^Bestellung (.+) öffnen$/.exec(label.trim())?.[1];
  if (number === undefined) throw new Error('Bestellnummer nicht lesbar');
  await open.click();
  const sheet = page.getByRole('dialog', { name: `Bestellung ${number}` });
  await expect(sheet.getByRole('heading', { name: `Bestellung ${number}` })).toBeVisible();
  return sheet;
}

// Balken und Meldung kurz vor dem spätesten Ende.
const ENDS_SOON = /^Der Zugriff endet in höchstens 5 Minuten, um \d\d:\d\d\./;
const endNotice = (page: Page) =>
  page.locator('[role="alert"] .toast').filter({ hasText: ENDS_SOON });

// Stellt die Uhr des Servers so viele Minuten vor das späteste Ende.
async function setMinutesLeft(page: Page, minutes: number): Promise<void> {
  await page.route('**/api/session', async (route) => {
    const response = await route.fetch();
    const session = OperatorSessionInfoSchema.parse(await response.json());
    const serverTime = new Date(Date.parse(session.access_ends_at) - minutes * 60_000);
    await route.fulfill({
      response,
      json: { ...session, server_time: serverTime.toISOString() },
    });
  });
}

// Was die Jetzt-Leiste trägt, gleich was die Fälle davor an den Bestellungen geändert haben: Entweder wartet alles aufs
// Quittieren, oder alles ist über der Zeit; dann ist auch die Uhrzeit ein Knopf.
async function setNowBar(page: Page, state: 'waiting' | 'overdue'): Promise<void> {
  await page.route(/\/api\/orders\?(.*&)?view=open/, async (route) => {
    const response = await route.fetch();
    const list = OpenOrdersResponseSchema.parse(await response.json());
    const due = new Date(Date.parse(list.server_time) - 10 * 60_000).toISOString();
    const orders = list.orders.map((order) => ({
      ...order,
      acknowledged: state === 'overdue',
      is_preorder: false,
      due_at: due,
    }));
    await route.fulfill({ response, json: { ...list, orders } });
  });
}

interface NoticeSpot {
  readonly scrolled: number;
  readonly barTop: number;
  // Knöpfe der Jetzt-Leiste, von denen die Meldung etwas verdeckt.
  readonly covered: readonly string[];
  // Anteil der Meldung, der zu sehen ist.
  readonly shown: number;
}

// Rollt die Übersicht vom Anfang bis weit hinter die Jetzt-Leiste und misst an jeder Stelle, was oben liegt.
function noticeWhileScrolling(page: Page): Promise<readonly NoticeSpot[]> {
  return page.evaluate(async () => {
    const bar = document.querySelector<HTMLElement>('.overview .now');
    const notice = document.querySelector<HTMLElement>('[role="alert"] .toast');
    if (bar === null || bar.parentElement === null || notice === null) {
      throw new Error('Jetzt-Leiste oder Meldung fehlt');
    }
    // Lang genug zum Rollen, gleich wie viele Bestellungen die Testdaten haben.
    bar.parentElement.style.minHeight = '300vh';
    // Verdeckt ist auch, was ein Tipp durch die Meldung hindurch noch träfe.
    notice.style.pointerEvents = 'auto';
    const steps = [0.1, 0.3, 0.5, 0.7, 0.9];
    const topAt = (element: Element) => {
      const box = element.getBoundingClientRect();
      return steps.flatMap((x) =>
        steps.map((y) =>
          document.elementFromPoint(box.left + box.width * x, box.top + box.height * y),
        ),
      );
    };
    const isNotice = (top: Element | null) => top !== null && notice.contains(top);
    const spots: NoticeSpot[] = [];
    window.scrollTo({ top: 0, behavior: 'instant' });
    const end = bar.getBoundingClientRect().top + 200;
    for (let scrolled = 0; scrolled < end; scrolled += 20) {
      window.scrollTo({ top: scrolled, behavior: 'instant' });
      // Das Rollen meldet der Browser mit dem nächsten Bild; erst danach steht die Meldung an ihrer Stelle.
      for (let frame = 0; frame < 2; frame += 1) await new Promise(requestAnimationFrame);
      const own = topAt(notice);
      spots.push({
        scrolled,
        barTop: Math.round(bar.getBoundingClientRect().top),
        covered: [...bar.querySelectorAll('button')]
          .filter((button) => topAt(button).some(isNotice))
          .map((button) => button.textContent.trim()),
        shown: own.filter(isNotice).length / own.length,
      });
    }
    notice.style.removeProperty('pointer-events');
    return spots;
  });
}

// Überdeckt die Meldung etwas vom Ziel samt Fokus-Umriss (3 px Linie, 3 px Abstand)?
async function underNotice(page: Page, target: Locator): Promise<boolean> {
  const notice = await endNotice(page).boundingBox();
  const box = await target.boundingBox();
  if (notice === null || box === null) throw new Error('Meldung oder Ziel nicht messbar');
  const outline = 6;
  return (
    box.x - outline < notice.x + notice.width &&
    box.x + box.width + outline > notice.x &&
    box.y - outline < notice.y + notice.height &&
    box.y + box.height + outline > notice.y
  );
}

// Trifft ein Tipp auf die Mitte der Meldung sie selbst? Nicht, wenn sie ihn durchlässt oder etwas über ihr liegt.
function catchesTap(page: Page): Promise<boolean> {
  return endNotice(page).evaluate((notice) => {
    const box = notice.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return top !== null && notice.contains(top);
  });
}

// Rollt das Ziel unter die Meldung und geht mit der Taste darauf: Der Browser muss es unter ihr hervorrollen.
async function expectFocusClearOfNotice(page: Page, target: Locator, where: string): Promise<void> {
  await expect(endNotice(page)).toBeVisible();
  await target.evaluate(async (element) => {
    const notice = document.querySelector('[role="alert"] .toast');
    // „Bestellung ändern“ liegt über der Seite und rollt in sich.
    const amend = element.closest('.amend');
    const content =
      amend === null
        ? document.querySelector('main')
        : amend.querySelector<HTMLElement>('.new-order');
    if (notice === null || content === null) throw new Error('Meldung oder Inhalt fehlt');
    content.style.minHeight = '300vh';
    const middle = (of: Element) => {
      const box = of.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    // Zweimal, denn beim ersten Rollen kann die Meldung unter die Jetzt-Leiste rücken.
    for (let round = 0; round < 2; round += 1) {
      (amend ?? window).scrollBy({ top: middle(element) - middle(notice), behavior: 'instant' });
      for (let frame = 0; frame < 2; frame += 1) await new Promise(requestAnimationFrame);
    }
    const stops = [
      ...document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea'),
    ].filter((stop) => stop.closest('[inert]') === null && stop.getClientRects().length > 0);
    const next = stops[stops.findIndex((stop) => stop === element) + 1];
    if (next === undefined) throw new Error('kein Tippziel nach dem Ziel');
    next.focus({ preventScroll: true });
  });
  expect(await underNotice(page, target), `Vorbedingung ${where}: unter der Meldung`).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect(target).toBeFocused();
  await expect
    .poll(() => underNotice(page, target), { message: `Fokus ${where} frei von der Meldung` })
    .toBe(false);
  await expect(endNotice(page), `Meldung steht noch ${where}`).toBeVisible();
}

async function markGone(page: Page, origin: string): Promise<void> {
  await expect
    .poll(async () => (await page.context().cookies(origin)).map((cookie) => cookie.name))
    .not.toContain(MARK_COOKIE);
}

// Restaurant B arbeitet echt auf diesem Rechner: Gerät, Person, Übersicht, Service Worker; der Stand für den Ausfall
// entsteht. Gegenprobe: Ohne Netz zeigt B nach dem Neuladen genau diesen Stand.
async function workAsRestaurantB(
  page: Page,
  context: BrowserContext,
  origin: string,
): Promise<void> {
  await page.goto(`${origin}/`);
  await page.getByRole('textbox').fill(seed.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(seed.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of seed.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await expect.poll(() => storedSnapshot(page)).toContain('Lindenweg (erfunden)');

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: /nur zum Lesen/ })).toBeAttached();
  await expect(page.getByText(/Lindenweg \(erfunden\) 7/)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

test.describe('Betreiber im Betrieb eines Restaurants', () => {
  test('Balken über alle Ansichten, Bestellungen bearbeiten, Übriges gesperrt, nichts auf dem Rechner, kein Ticket in Adresse oder Konsole, Protokoll, Zugriff beenden', async ({
    page,
    context,
    baseURL,
  }) => {
    // Viele Ansichten, je hell und dunkel mit axe, dazu vier Breiten: dafür reicht die übliche Zeit nicht.
    test.slow();
    const origin = restaurantOrigin(baseURL);
    const said: string[] = [];
    const addresses: string[] = [];
    const navigations: string[] = [];
    const writes: string[] = [];
    page.on('console', (message) => said.push(message.text()));
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) navigations.push(frame.url());
    });
    page.on('request', (request) => {
      addresses.push(request.url());
      const url = new URL(request.url());
      if (url.origin !== origin || READS.has(request.method())) return;
      // Das Formular der Kundenseite selbst ist der Weg hinein.
      if (url.pathname === '/api/staff-access/redeem') return;
      writes.push(`${request.method()} ${url.pathname}`);
    });
    const mutating = () => writes;
    // Antworten des Restaurant-Namens in ihrer Reihenfolge, für die Meldung, falls beim Beenden mehr geschieht.
    const answers: string[] = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin !== origin) return;
      answers.push(`${response.request().method()} ${url.pathname} ${response.status()}`);
    });

    const entered = await enterRestaurant(page, RESTAURANT_B);
    expect(entered.origin).toBe(origin);
    expect(entered.tenantId).toBe(seedTenantId);
    await expectBar(page, RESTAURANT_B, 'nach dem Einlösen');
    await expect(page).toHaveURL(`${origin}/`);
    const session = await page.evaluate(async () => {
      const response = await fetch('/api/session');
      return { status: response.status, body: (await response.json()) as unknown };
    });
    expect(session.status).toBe(200);
    expect(session.body).toMatchObject({ access: 'operator', tenant_id: seedTenantId });
    expect(accessAuditOf(entered.login)).toEqual([
      { action: 'operator.customer_access_requested', customer: seedTenantId },
      { action: 'operator.customer_access_started', customer: seedTenantId },
    ]);

    // Annahme: die Bestellungen des Restaurants; „Neue Bestellung“ ist offen (`betreiber-zugriff-aufnahme.spec.ts`).
    await expect(page.getByRole('heading', { name: 'Quittieren', exact: true })).toBeVisible();
    await expect(
      page.getByRole('listitem').filter({ hasText: UNACKNOWLEDGED }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('listitem').filter({ hasText: ACKNOWLEDGED }).first(),
    ).toBeVisible();
    const newOrder = page.getByRole('group', { name: 'Neue Bestellung' });
    for (const type of ['Lieferung', 'Abholung', 'Mitnehmen']) {
      await expectOpen(newOrder.getByRole('button', { name: type }));
    }
    await axeBothSchemes(page, 'annahme');

    // Detailblatt: „Ändern“ ist offen wie die Handlungen daneben, ohne Sperrgrund.
    const unacknowledged = await openOrder(page, UNACKNOWLEDGED);
    await expectOpen(unacknowledged.getByRole('button', { name: 'Ändern', exact: true }));
    await expect(unacknowledged.getByText(LOCK_REASON)).toHaveCount(0);
    await expectOpen(unacknowledged.getByRole('button', { name: 'Stornieren' }));
    await axeBothSchemes(page, 'blatt-quittieren');

    // Quittieren: ein Tipp, eine Anfrage; die Bestellung wechselt in ihre Spalte.
    const acknowledge = unacknowledged.getByRole('button', { name: /^Quittieren/ });
    await expectOpen(acknowledge);
    await acknowledge.click();
    await expect(acknowledge).toBeHidden();
    expect(writes).toEqual([
      expect.stringMatching(/^POST \/api\/orders\/[0-9a-f-]+\/acknowledge$/),
    ]);
    await page.keyboard.press('Escape');
    await expect(unacknowledged).toBeHidden();

    // Notiz ändern: Die Ebene öffnet sich, gespeichert wird einmal.
    const acknowledged = await openOrder(page, ACKNOWLEDGED);
    await expectOpen(acknowledged.getByRole('button', { name: /^Abgeholt/ }));
    await acknowledged.getByRole('button', { name: 'Notiz ändern' }).click();
    const note = page.getByRole('dialog', { name: 'Notiz ändern' });
    await note.getByRole('textbox', { name: /Notiz/ }).fill(NOTE);
    await note.getByRole('button', { name: 'Notiz speichern' }).click();
    await expect(note).toBeHidden();
    await expect(acknowledged.getByText(NOTE)).toBeVisible();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatch(/^POST \/api\/orders\/[0-9a-f-]+\/note$/);
    await page.keyboard.press('Escape');
    await expect(acknowledged).toBeHidden();

    // Kein waagerechter Überlauf, „Zugriff beenden“ groß genug zum Tippen; axe auch schmal.
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width > 800 ? 800 : 844 });
      await expectBar(page, RESTAURANT_B, `bei ${width} px`);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `Überlauf bei ${width} px`).toBeLessThanOrEqual(0);
      const end = await accessBar(page)
        .getByRole('button', { name: 'Zugriff beenden' })
        .boundingBox();
      expect(end?.height ?? 0, `Tippziel bei ${width} px`).toBeGreaterThanOrEqual(MIN_TARGET_PX);
      if (width === AXE_WIDTH_NARROW) await axeBothSchemes(page, `annahme-${width}`);
      if (width === 360) {
        await page.emulateMedia({ colorScheme: 'dark' });
        await shot(page, 'annahme-360-dark');
        await page.emulateMedia({ colorScheme: 'light' });
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.reload();
    await expectBar(page, RESTAURANT_B, 'nach dem Neuladen auf /');

    await page
      .getByRole('navigation', { name: 'Ansichten' })
      .getByRole('link', { name: 'Heute', exact: true })
      .click();
    await expect(page).toHaveURL(`${origin}/heute`);
    await expectBar(page, RESTAURANT_B, 'auf /heute');
    // Der Verlauf nennt den Betreiber, nicht eine Person des Restaurants.
    const today = await openOrder(page, ACKNOWLEDGED, 'row');
    await expect(
      today.getByRole('listitem').filter({ hasText: 'Notiz' }).filter({ hasText: 'Betreiber' }),
    ).toBeVisible();
    await expectOpen(today.getByRole('button', { name: 'Bon drucken' }));
    await axeBothSchemes(page, 'heute-blatt');
    await page.keyboard.press('Escape');
    await expect(today).toBeHidden();

    // Inhaber-Bereich über das Logo, ohne PIN.
    await page.getByRole('button', { name: /Zum Inhaber-Bereich/ }).click();
    await expect(page).toHaveURL(`${origin}/inhaber`);
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
    await expectBar(page, RESTAURANT_B, 'in der Übersicht');
    await axeBothSchemes(page, 'inhaber-uebersicht');

    const views = page.getByRole('navigation', { name: 'Ansichten' });
    await views.getByRole('link', { name: 'Tagesabschluss' }).click();
    await expect(page).toHaveURL(`${origin}/inhaber/tagesabschluss`);
    await expectBar(page, RESTAURANT_B, 'im Tagesabschluss');
    await expectLocked(page, page.getByRole('button', { name: /abschließen$/ }), mutating);

    await views.getByRole('link', { name: 'Übersicht' }).click();
    await page
      .getByRole('region', { name: 'Einstellen' })
      .getByRole('link', { name: /^Mitarbeiter und Geräte/ })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Mitarbeiter und Geräte', level: 1 }),
    ).toBeVisible();
    await expectBar(page, RESTAURANT_B, 'bei den Mitarbeitern');
    await expectLocked(page, page.getByRole('button', { name: 'Person anlegen' }), mutating);
    await axeBothSchemes(page, 'inhaber-mitarbeiter');

    await views.getByRole('link', { name: 'Speisekarte' }).click();
    await expect(page).toHaveURL(`${origin}/inhaber/speisekarte`);
    await expectBar(page, RESTAURANT_B, 'in der Speisekarte');
    await expectOpen(page.getByRole('button', { name: 'Neuer Artikel' }));

    await views.getByRole('link', { name: 'Übersicht' }).click();
    await page.getByRole('link', { name: /^Kundendaten/ }).click();
    await expect(page).toHaveURL(`${origin}/inhaber/kundendaten`);
    await expectBar(page, RESTAURANT_B, 'in den Kundendaten');
    await expectLocked(page, page.getByRole('button', { name: 'Suchen', exact: true }), mutating);
    await page.reload();
    await expect(page).toHaveURL(`${origin}/inhaber/kundendaten`);
    await expectBar(page, RESTAURANT_B, 'nach dem Neuladen in den Kundendaten');

    // Nichts auf dem Rechner abgelegt.
    expect(await storageState(page)).toEqual({
      localStorage: 0,
      databases: [],
      apiCacheEntries: [],
      workers: 0,
    });
    // Bis hier nur die beiden Handlungen, nichts still im Hintergrund.
    expect(writes).toHaveLength(2);

    // Kein Ticket und kein Sitzungswert in einer Adresse oder in der Konsole.
    const cookies = await context.cookies(origin);
    const accessCookie = cookies.find((cookie) => cookie.name === ACCESS_COOKIE)?.value ?? '';
    expect(accessCookie).not.toBe('');
    expect(cookies.find((cookie) => cookie.name === MARK_COOKIE)?.value).toBe('1');
    for (const secret of [entered.ticket, accessCookie]) {
      expect(navigations.join('\n')).not.toContain(secret);
      expect(addresses.join('\n')).not.toContain(secret);
      expect(said.join('\n')).not.toContain(secret);
    }

    // Zugriff beenden: Der Server beendet ihn, kurz steht „Zugriff beendet“ mit dem Rückweg, dann wechselt die App zur
    // Seite dieses Restaurants im Betreiber-Bereich. Diesen ersten Wechsel bricht der Test ab, sobald die App ihn
    // auslöst — solange er liefe, warteten alle Prüfungen auf sein Ende; abgebrochen bleibt die Zwischenseite stehen.
    // Weiter geht es dann über ihren Link zur selben Adresse.
    const operatorOrigin = new URL(baseURL ?? '').origin;
    const returnUrl = `${operatorOrigin}/kunden/${seedTenantId}`;
    const isReturn = (url: URL) =>
      url.origin === operatorOrigin && url.pathname === `/kunden/${seedTenantId}`;
    let returnRequested: (url: string) => void = () => undefined;
    const returnSeen = new Promise<string>((resolve) => {
      returnRequested = resolve;
    });
    let held = false;
    await page.route(isReturn, async (route) => {
      if (held || !route.request().isNavigationRequest()) {
        await route.continue();
        return;
      }
      held = true;
      returnRequested(route.request().url());
      await route.abort('aborted');
    });
    const answeredBefore = answers.length;
    await accessBar(page).getByRole('button', { name: 'Zugriff beenden' }).click();
    expect(await returnSeen).toBe(returnUrl);
    await expect(page.getByRole('heading', { name: 'Zugriff beendet', level: 1 })).toBeVisible();
    await expect(page).toHaveURL(`${origin}/zugriff/beendet`);
    await expect(
      page.getByText(
        'Der Betreiber-Zugriff auf diesen Betrieb ist beendet. Es geht zurück in den Betreiber-Bereich.',
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Zur Seite des Betriebs im Betreiber-Bereich' }),
    ).toHaveAttribute('href', returnUrl);
    await expect(accessBar(page)).toHaveCount(0);
    // Weich, damit Protokoll und Rückweg auch dann geprüft werden.
    expect
      .soft(
        writes,
        `Antworten ab dem Tipp auf „Zugriff beenden“: ${answers.slice(answeredBefore).join(' | ')}`,
      )
      .toEqual([...writes.slice(0, 2), 'POST /api/staff-access/end']);
    await axeBothSchemes(page, 'zugriff-beendet');
    const after = await page.evaluate(async () => (await fetch('/api/session')).status);
    expect(after).toBe(401);
    const left = (await context.cookies(origin)).map((cookie) => cookie.name);
    expect(left).not.toContain(MARK_COOKIE);
    expect(left).not.toContain(ACCESS_COOKIE);
    expect(accessAuditOf(entered.login)).toEqual([
      { action: 'operator.customer_access_requested', customer: seedTenantId },
      { action: 'operator.customer_access_started', customer: seedTenantId },
      { action: 'operator.customer_access_ended', customer: seedTenantId },
    ]);

    // Weiter zur Kundenseite im Betreiber-Bereich: Der Betreiber bleibt angemeldet. Sein Cookie ist `SameSite=Strict`;
    // ob es schon den Seitenaufruf vom anderen Rechnernamen begleitet, zählt nicht, nur dass die Seite danach mit ihm
    // arbeitet.
    const documentLoaded = page.waitForResponse(
      (response) => isReturn(new URL(response.url())) && response.request().isNavigationRequest(),
    );
    await page.getByRole('link', { name: 'Zur Seite des Betriebs im Betreiber-Bereich' }).click();
    const sentWithDocument = ((await (await documentLoaded).request().allHeaders())['cookie'] ?? '')
      .split(';')
      .map((pair) => pair.split('=')[0]?.trim() ?? '')
      .filter((name) => name !== '');
    test.info().annotations.push({
      type: 'Cookies beim Aufruf der Kundenseite',
      description: sentWithDocument.join(', ') || 'keine',
    });
    await page.waitForURL(returnUrl);
    await expect(page.getByRole('heading', { name: 'Kunde', level: 1 })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Stammdaten' })).toContainText(RESTAURANT_B);
    await expect(
      page
        .getByRole('region', { name: 'Betrieb' })
        .getByRole('button', { name: 'In den Betrieb gehen' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Abmelden' })).toBeVisible();
    await expect(page.getByLabel('Anmeldename')).toHaveCount(0);
    expect((await context.cookies(operatorOrigin)).map((cookie) => cookie.name)).toContain(
      OPERATOR_COOKIE,
    );
    expect(await page.evaluate(async () => (await fetch('/api/operator/session')).status)).toBe(
      200,
    );
    await page.unroute(isReturn);
    await shot(page, 'zurueck-im-betreiber-bereich');

    // „Zurück“ führt auf „Zugriff beendet“ der Restaurant-App, nie in den beendeten Zugriff.
    await page.goBack();
    await expect(page).toHaveURL(`${origin}/zugriff/beendet`);
    await expect(page.getByRole('heading', { name: 'Zugriff beendet', level: 1 })).toBeVisible();
    await expect(accessBar(page)).toHaveCount(0);
    // Den Rückweg kannte nur der Arbeitsspeicher der beendeten Seite; nach einem Neuladen gibt es keinen Link.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Zugriff beendet', level: 1 })).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Zur Seite des Betriebs im Betreiber-Bereich' }),
    ).toHaveCount(0);
    await expect(accessBar(page)).toHaveCount(0);

    // Ohne Merker ist `/` wieder die Restaurant-App wie auf jedem Rechner: Einrichtung eines Geräts.
    await page.goto(`${origin}/`);
    await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
    await expect(accessBar(page)).toHaveCount(0);
    await shot(page, 'danach-anmeldung');
  });

  test('Abmelden im Betreiber-Bereich beendet den Zugriff: die nächste Handlung zeigt „Zugriff beendet“, danach die Anmeldung', async ({
    page,
    context,
    baseURL,
  }) => {
    // Konto über das Hilfsskript, Anmeldung und Übergabe über zwei Rechnernamen: mehr als die übliche Zeit.
    test.slow();
    const origin = restaurantOrigin(baseURL);
    const entered = await enterRestaurant(page, RESTAURANT_C);
    await expectBar(page, RESTAURANT_C, 'nach dem Einlösen');
    await expect(
      page.getByRole('heading', { name: 'Offene Bestellungen', level: 1 }),
    ).toBeVisible();

    // Kurz vor dem spätesten Ende, mit gestellter Uhr des Servers: Balken und Meldung sagen es.
    await setMinutesLeft(page, 4);
    for (const width of [1280, AXE_WIDTH_NARROW]) {
      await page.setViewportSize({ width, height: 800 });
      await page.reload();
      await expect(accessBar(page).getByText(ENDS_SOON)).toBeVisible();
      await expect(endNotice(page)).toBeVisible();
      await axeBothSchemes(page, `endet-bald-${width}`);
      // Verdeckt ein Blatt den Balken, steht es im Blatt.
      await page.goto(`${origin}/inhaber/speisekarte`);
      await page.getByRole('button', { name: 'Kategorien', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Kategorien' });
      await expect(sheet.locator('.sheet-live').getByText(ENDS_SOON)).toBeVisible();
      await expect(sheet.getByRole('button', { name: 'Zurück' })).toBeInViewport();
      await axeBothSchemes(page, `endet-bald-blatt-${width}`);
      await page.goto(`${origin}/`);
      await expect(accessBar(page).getByText(ENDS_SOON)).toBeVisible();
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.unroute('**/api/session');
    await page.reload();
    await expect(accessBar(page).getByText(ENDS_SOON)).toHaveCount(0);

    // Eine angefangene Bestellung, die mit dem Ende verloren geht.
    await page
      .getByRole('group', { name: 'Neue Bestellung' })
      .getByRole('button', { name: /Mitnehmen/ })
      .click();
    await page.getByRole('tab', { name: /Kunde/ }).click();
    await page.getByRole('textbox', { name: /Name/ }).fill('Testkunde Ende (erfunden)');
    await page.getByRole('button', { name: 'Übersicht' }).click();

    // Im zweiten Tab derselbe Betreiber, abgemeldet.
    const operator = await context.newPage();
    await operator.goto('/');
    await operator.getByRole('button', { name: 'Abmelden' }).click();
    await expect(operator.getByLabel('Anmeldename')).toBeVisible();
    await operator.close();

    // Ohne Takt im Zugriff merkt die App es mit der nächsten Handlung.
    await expectBar(page, RESTAURANT_C, 'vor der nächsten Handlung');
    await page.getByRole('button', { name: 'Neu laden' }).click();
    await expect(page.getByRole('heading', { name: 'Zugriff beendet', level: 1 })).toBeFocused();
    await expect(page.getByText('Eine offene Eingabe wurde verworfen.')).toBeVisible();
    // Der Weg zurück ist ein Link; von selbst verlässt die Seite niemanden.
    await expect(
      page.getByRole('link', { name: 'Zur Seite des Betriebs im Betreiber-Bereich' }),
    ).toHaveAttribute('href', /\/kunden\/[0-9a-f-]{36}$/);
    await expect(page).toHaveURL(`${origin}/zugriff/abgelaufen`);
    await expect(accessBar(page)).toHaveCount(0);
    await markGone(page, origin);
    expect(await page.evaluate(async () => (await fetch('/api/session')).status)).toBe(401);
    for (const width of [1280, AXE_WIDTH_NARROW]) {
      await page.setViewportSize({ width, height: 800 });
      await axeBothSchemes(page, `abgelaufen-${width}`);
    }
    expect(accessAuditOf(entered.login).map((entry) => entry.action)).toEqual([
      'operator.customer_access_requested',
      'operator.customer_access_started',
      'operator.customer_access_ended',
    ]);

    await page.goto(`${origin}/`);
    await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
    await expect(accessBar(page)).toHaveCount(0);
  });

  test('kurz vor dem Ende: Die Meldung verdeckt beim Rollen der Übersicht keinen Knopf der Jetzt-Leiste und lässt keinen Tipp durch', async ({
    page,
  }) => {
    // Konto, Anmeldung und Übergabe, dazu je Breite zwei Stände der Leiste: mehr als die übliche Zeit.
    test.slow();
    await enterRestaurant(page, RESTAURANT_B);
    await setMinutesLeft(page, 4);
    const bar = page.getByRole('region', { name: 'Jetzt' });
    for (const [state, button] of [
      ['waiting', /^Quittieren/],
      ['overdue', /(Lieferzeit|Abholzeit) ändern$/],
    ] as const) {
      await setNowBar(page, state);
      for (const width of [360, 390, 600, 800, 1280]) {
        const where = `bei ${width} px (${state})`;
        await page.setViewportSize({ width, height: 800 });
        await page.reload();
        await expect(bar.getByRole('button', { name: button })).toBeVisible();
        await expect(endNotice(page)).toBeVisible();
        const spots = await noticeWhileScrolling(page);
        // Weich, damit ein Lauf jede Breite nennt.
        expect
          .soft(
            spots.filter((spot) => spot.covered.length > 0),
            `verdeckte Knöpfe ${where}`,
          )
          .toEqual([]);
        // Am Seitenanfang und unter der klebenden Leiste ist die Meldung ganz zu sehen, dazwischen nie ganz weg.
        const resting = spots.filter((spot) => spot.scrolled === 0 || spot.barTop === 0);
        expect(resting.length, `Leiste klebt ${where}`).toBeGreaterThan(2);
        expect(
          resting.filter((spot) => spot.shown < 1),
          `Meldung ganz zu sehen ${where}`,
        ).toEqual([]);
        expect(
          spots.filter((spot) => spot.shown < 0.3),
          `Meldung nie verschwunden ${where}`,
        ).toEqual([]);
        // Wer sie wegtippen will, trifft sie und nicht, was darunter liegt.
        expect.soft(await catchesTap(page), `Tipp auf die Meldung ${where}`).toBe(true);
        await expect(endNotice(page), `Meldung steht noch ${where}`).toBeVisible();
        await page.screenshot({
          path: test.info().outputPath(`endet-bald-gerollt-${state}-${width}.png`),
        });
      }
    }
  });

  test('kurz vor dem Ende: Ein Fokusziel unter der Meldung rollt frei, auch wenn sie erst über ihm erscheint', async ({
    page,
    baseURL,
  }) => {
    // Konto über das Hilfsskript, Anmeldung und Übergabe über zwei Rechnernamen: mehr als die übliche Zeit.
    test.slow();
    const origin = restaurantOrigin(baseURL);
    await page.clock.install();
    await enterRestaurant(page, RESTAURANT_B);
    await setMinutesLeft(page, 4);

    await page.setViewportSize({ width: 600, height: 800 });
    await page.goto(`${origin}/`);
    const row = page.getByRole('listitem').filter({ hasText: ACKNOWLEDGED });
    await expectFocusClearOfNotice(
      page,
      row.getByRole('button', { name: /öffnen$/ }).first(),
      'in der Übersicht',
    );

    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`${origin}/heute`);
    await expectFocusClearOfNotice(
      page,
      page
        .getByRole('row')
        .filter({ hasText: ACKNOWLEDGED })
        .getByRole('button', { name: /öffnen$/ })
        .first(),
      'in „Heute“',
    );

    await page.setViewportSize({ width: AXE_WIDTH_NARROW, height: 800 });
    await page.goto(`${origin}/inhaber/speisekarte`);
    await expectFocusClearOfNotice(
      page,
      page.getByRole('button', { name: /^Bearbeiten/ }).nth(1),
      'in der Speisekarte',
    );

    // Die Meldung kommt, während jemand in einem Feld ganz oben im Bild tippt.
    await page.unroute('**/api/session');
    await setMinutesLeft(page, 10);
    await page.goto(`${origin}/heute`);
    const search = page.getByRole('searchbox');
    await search.focus();
    const fieldTop = await search.evaluate((field) => {
      const main = document.querySelector('main');
      if (main !== null) main.style.minHeight = '300vh';
      window.scrollBy({ top: field.getBoundingClientRect().top - 40, behavior: 'instant' });
      return field.getBoundingClientRect().top;
    });
    expect(Math.round(fieldTop), 'Vorbedingung: Das Feld steht, wo die Meldung erscheint').toBe(40);
    await expect(endNotice(page)).toHaveCount(0);
    await page.clock.fastForward(6 * 60_000);
    await expect(endNotice(page)).toBeVisible();
    await expect(search).toBeFocused();
    await expect
      .poll(() => underNotice(page, search), { message: 'Suchfeld frei von der Meldung' })
      .toBe(false);
  });

  test('kurz vor dem Ende: Über „Bestellung ändern“ steht die Meldung ganz oben und verdeckt kein Fokusziel', async ({
    page,
    baseURL,
  }) => {
    test.slow();
    const origin = restaurantOrigin(baseURL);
    await page.clock.install();
    await enterRestaurant(page, RESTAURANT_B);
    await setMinutesLeft(page, 10);
    for (const width of [390, 800]) {
      const where = `beim Ändern bei ${width} px`;
      await page.setViewportSize({ width, height: 800 });
      // Frisch geöffnet statt neu geladen: Sonst stünde noch der Verlaufseintrag der offenen Ansicht oben.
      await page.goto(`${origin}/`);
      const sheet = await openOrder(page, ACKNOWLEDGED);
      await sheet.getByRole('button', { name: 'Ändern', exact: true }).click();
      const view = page.getByRole('region', { name: /^Bestellung .+ ändern$/ });
      const search = view.getByRole('searchbox').or(view.getByRole('combobox')).first();
      await expect(search).toBeVisible();
      await expect(endNotice(page)).toHaveCount(0);
      // Die Übersicht dahinter ist gerollt und ihre Leiste klebt; für die Meldung zählt sie hier nicht.
      const barTop = await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('.overview .now');
        if (bar === null || bar.parentElement === null) throw new Error('Jetzt-Leiste fehlt');
        bar.parentElement.style.minHeight = '300vh';
        window.scrollBy({ top: bar.getBoundingClientRect().top + 60, behavior: 'instant' });
        return bar.getBoundingClientRect().top;
      });
      expect(barTop, `Vorbedingung ${where}: die Leiste dahinter klebt`).toBe(0);

      await page.clock.fastForward(6 * 60_000);

      await expect(endNotice(page)).toBeVisible();
      expect.soft((await endNotice(page).boundingBox())?.y, `Lage ${where}`).toBeLessThan(40);
      expect.soft(await catchesTap(page), `Meldung zu sehen ${where}`).toBe(true);
      await shot(page, `endet-bald-aendern-${width}`);
      await expectFocusClearOfNotice(page, search, where);
    }
  });

  test('dasselbe Ticket ein zweites Mal: deutsche Seite statt Server-Antwort', async ({
    page,
    baseURL,
  }) => {
    // Konto über das Hilfsskript, Anmeldung und Übergabe über zwei Rechnernamen: mehr als die übliche Zeit.
    test.slow();
    const origin = restaurantOrigin(baseURL);
    const entered = await enterRestaurant(page, RESTAURANT_C);
    await expectBar(page, RESTAURANT_C, 'nach dem Einlösen');

    // Zurück auf die Kundenseite; dort das Formular mit demselben Ticket noch einmal absenden.
    await page.goto(entered.customerUrl);
    await expect(
      page
        .getByRole('region', { name: 'Betrieb' })
        .getByRole('button', { name: 'In den Betrieb gehen' }),
    ).toBeVisible();
    const refused = page.waitForResponse((response) =>
      response.url().endsWith('/api/staff-access/redeem'),
    );
    await page.evaluate(
      ({ action, ticket }) => {
        const form = document.createElement('form');
        form.method = 'post';
        form.action = action;
        const field = document.createElement('input');
        field.type = 'hidden';
        field.name = 'ticket';
        field.value = ticket;
        form.append(field);
        document.body.append(form);
        form.submit();
      },
      { action: entered.redeemUrl, ticket: entered.ticket },
    );
    const answer = await refused;
    expect(answer.status()).toBe(303);
    await page.waitForURL(`${origin}/zugriff/abgewiesen`);
    await expect(
      page.getByRole('heading', { name: 'Zugriff nicht möglich', level: 1 }),
    ).toBeVisible();
    await expect(page.locator('body')).not.toContainText('unauthorized');
    expect(page.url()).not.toContain(entered.ticket);
  });

  test('die Seiten rund um den Zugriff sind direkt aufrufbar und ohne axe-Verstöße', async ({
    page,
    baseURL,
  }) => {
    const origin = restaurantOrigin(baseURL);
    const pages = [
      { path: '/zugriff/abgewiesen', title: 'Zugriff nicht möglich', name: 'abgewiesen' },
      { path: '/zugriff/zu-viele-versuche', title: 'Zu viele Versuche', name: 'zu-viele' },
      { path: '/zugriff/stoerung', title: 'Zugriff gerade gestört', name: 'stoerung' },
      {
        path: '/zugriff/anderes-fenster',
        title: 'Dieses Fenster gilt nicht mehr',
        name: 'anderes-fenster',
      },
    ];
    for (const target of pages) {
      await page.goto(`${origin}${target.path}`);
      await expect(page.getByRole('heading', { name: target.title, level: 1 })).toBeFocused();
      await expect(page).toHaveTitle(`${target.title} · flovu`);
      await axeBothSchemes(page, `seite-${target.name}`);
    }
  });

  test('echte Sitzung und Ausfall-Stand von Restaurant B im selben Browser: A öffnet mit Balken und zeigt nie etwas von B, auch nicht ohne Netz', async ({
    page,
    context,
    baseURL,
  }) => {
    test.slow();
    const origin = restaurantOrigin(baseURL);
    await workAsRestaurantB(page, context, origin);
    expect((await context.cookies(origin)).map((cookie) => cookie.name)).toContain(STAFF_COOKIE);

    const entered = await enterRestaurant(page, RESTAURANT_A);
    const cookies = (await context.cookies(origin)).map((cookie) => cookie.name).sort();
    const session = await page.evaluate(async () => (await fetch('/api/session')).status);
    await shot(page, 'b-sitzung-a-zugriff');
    expect(
      session,
      `Sitzung nach dem Einlösen; Cookies im Browser: ${cookies.join(', ')}; beim Einlösen mitgeschickt: ${entered.redeemCookies.join(', ') || 'keine'}`,
    ).toBe(200);
    expect(cookies).not.toContain(STAFF_COOKIE);
    await expectBar(page, RESTAURANT_A, 'nach dem Einlösen neben einer Sitzung von B');
    await expect(
      page.getByRole('heading', { name: 'Offene Bestellungen', level: 1 }),
    ).toBeVisible();
    // Der Stand von B liegt noch auf dem Rechner; gezeigt wird er nicht.
    expect(await storedSnapshot(page)).toContain('Lindenweg (erfunden)');
    const online = await page.locator('body').innerText();
    for (const trace of B_TRACES) expect(online, `online: ${trace}`).not.toContain(trace);
    await expect(page.getByRole('heading', { name: /nur zum Lesen/ })).toHaveCount(0);

    // Neuladen ohne Netz: der Service Worker von B liefert die App, sie zeigt aber nichts von B.
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Keine Verbindung.', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: /nur zum Lesen/ })).toHaveCount(0);
    const offline = await page.locator('body').innerText();
    for (const trace of B_TRACES) expect(offline, `ohne Netz: ${trace}`).not.toContain(trace);
    await shot(page, 'b-stand-a-ohne-netz');

    // Die App merkt die Rückkehr selbst und beginnt neu; gezeigt wird von B weiter nichts.
    await context.setOffline(false);
    await expect(
      page.getByRole('heading', { name: 'Offene Bestellungen', level: 1 }),
    ).toBeVisible();
    await expectBar(page, RESTAURANT_A, 'nach der Rückkehr des Netzes');
    await shot(page, 'b-stand-a-zurueck');
    const back = await page.locator('body').innerText();
    for (const trace of B_TRACES) expect(back, `zurück: ${trace}`).not.toContain(trace);
  });
});
