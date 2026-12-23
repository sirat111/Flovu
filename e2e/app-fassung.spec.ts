import { execSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Request } from '@playwright/test';
import { ackButton, acknowledgeAll, inject } from './live-aufbau.js';

// Ende-zu-Ende: eine neue App-Fassung kommt auf das laufende Tablet (Q63), mit dem echten Service Worker
// gegen den echten Server. Die neue Fassung entsteht, indem die gebaute `sw.js` andere Bytes bekommt; nach
// jedem Test steht sie wieder wie gebaut da. Der Takt läuft über die Uhr des Browsers, also ohne feste
// Wartezeit. Beim echten Tablet kommen andere Größen und das Betriebssystem dazu; das belegt nur das Gerät.
// Erfundene Rufnummer.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const SW_FILE = fileURLToPath(new URL('../apps/web-staff/dist/sw.js', import.meta.url));

const PHONE = '+49 30 23125 781';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const CHECK_INTERVAL = 5 * 60_000;
const QUIET_PERIOD = 31_000;
const WAITING_NOTE = 'Neue Fassung wartet, bis nichts mehr offen ist.';
const RELOAD_NOTE = 'Die App lädt gleich neu.';
const STUCK_NOTE = 'Aktualisierung klemmt, bitte melden.';
const CHECK_FAILED = 'Prüfung auf neue App-Fassung fehlgeschlagen';

declare global {
  interface Window {
    __sameDocument?: boolean;
  }
}

// Stand eines Service Workers, wie ihn das Entwicklerwerkzeug des Browsers meldet.
interface WorkerVersion {
  readonly versionId: string;
  readonly registrationId: string;
  readonly status: 'new' | 'installing' | 'installed' | 'activating' | 'activated' | 'redundant';
  readonly runningStatus: 'stopped' | 'starting' | 'running' | 'stopping';
}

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
    const displayName = match?.[1];
    const pin = match?.[2];
    if (displayName === undefined || pin === undefined) continue;
    person = { displayName, pin };
    break;
  }
  const codeLine = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (codeLine === undefined) throw new Error('Geraete-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');
  return { deviceCode: codeLine.trim(), ...person };
}

let seed: SeedData;
let builtWorker = '';

test.beforeAll(() => {
  seed = seedAndRead();
  builtWorker = readFileSync(SW_FILE, 'utf8');
});

test.afterEach(() => {
  writeFileSync(SW_FILE, builtWorker);
});

// Anfragen der App an den Server, auf die noch keine Antwort da ist. Ihr Zeitlimit läuft über die Uhr des Browsers:
// Überholte ein Sprung der Uhr eine, bräche die App sie ab, hielte das für einen Ausfall und begänne die Ruhefrist
// von vorn. Auf einem langsamen Rechner ist beim Sprung oft noch eine unterwegs.
const openRequests = new WeakMap<Page, Set<Request>>();

test.beforeEach(({ page }) => {
  const open = new Set<Request>();
  openRequests.set(page, open);
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) open.add(request);
  });
  page.on('response', (response) => open.delete(response.request()));
  page.on('requestfailed', (request) => open.delete(request));
});

async function requestsAnswered(page: Page): Promise<void> {
  const open = openRequests.get(page);
  if (open === undefined) throw new Error('keine Aufzeichnung der Anfragen für diese Seite');
  // Mit den Pfaden: Bleibt eine offen, nennt die Meldung sie.
  await expect.poll(() => [...open].map((request) => new URL(request.url()).pathname)).toEqual([]);
}

// Zeitlimit einer Anfrage der App (DEFAULT_TIMEOUT_MS in apps/web-staff/src/api/http.ts).
const REQUEST_TIMEOUT = 10_000;
// Die Uhr geht in Schritten von höchstens der Hälfte dieses Zeitlimits vor, und vor jedem Schritt sind alle
// sichtbaren Anfragen beantwortet. Eine Anfrage, die der Test beim Schritt noch nicht sieht (eben erst
// abgeschickt, oder die nächste einer Kette), sieht er vor dem folgenden; bis dahin ist ihr Zeitlimit nicht
// abgelaufen. Ein einziger großer Sprung gälte dagegen jeder solchen Anfrage als Ablauf ihres Zeitlimits.
const CLOCK_STEP = REQUEST_TIMEOUT / 2;

async function advanceClock(page: Page, ms: number): Promise<void> {
  for (let done = 0; done < ms; done += CLOCK_STEP) {
    await requestsAnswered(page);
    await page.clock.fastForward(Math.min(CLOCK_STEP, ms - done));
  }
}

// Ein langer Sprung in einem Stück, solange eine Eingabe offen ist: Bricht er dabei eine Anfrage ab, zählt das
// nicht, denn die Ruhefrist beginnt ohnehin erst mit dem Schließen der Eingabe.
async function jumpClockOnce(page: Page, ms: number): Promise<void> {
  await requestsAnswered(page);
  await page.clock.fastForward(ms);
}

// Geht im selben Moment, in dem die App die wartende Fassung ruft, eine Hintergrund-Abfrage hinaus, weckt sie den alten
// Service Worker wieder, und die neue wartet, bis er schläft: ohne Playwright 30 Sekunden nach der letzten Abfrage,
// spätestens nach 5 Minuten. Am Tablet liegen Ruf und Abfragen fast immer auseinander; hier löst ein Uhrschritt beides
// zugleich aus, und als Entwicklerwerkzeug hält Playwright den alten wach. Darum legt der Test den untätigen alten
// schlafen. Wie lange die Übernahme nach so einem Zusammentreffen am Gerät dauert, belegt er nicht. Ein fehlender Ruf
// fällt weiter auf: Gehört die Seite einem Service Worker, wird die wartende Fassung durch das Anhalten allein nie aktiv.
async function reloadAfterQuiet(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const versions = new Map<string, WorkerVersion>();
  cdp.on('ServiceWorker.workerVersionUpdated', (update) => {
    for (const version of update.versions) versions.set(version.versionId, version);
  });
  await cdp.send('ServiceWorker.enable');
  let loaded = false;
  page.once('load', () => {
    loaded = true;
  });

  await advanceClock(page, QUIET_PERIOD);
  // Ohne eigene Zeitgrenze: Kommt das Neuladen nie, endet der Test an seiner.
  await expect
    .poll(
      async () => {
        if (loaded) return true;
        // Erst wenn nichts mehr unterwegs ist: Das Anhalten risse eine laufende Anfrage ab.
        if (openRequests.get(page)?.size !== 0) return false;
        const all = [...versions.values()];
        const waiting = all.find((version) => version.status === 'installed');
        const old = all.find(
          (version) =>
            version.registrationId === waiting?.registrationId &&
            version.status === 'activated' &&
            version.runningStatus === 'running',
        );
        if (old !== undefined) {
          await cdp.send('ServiceWorker.stopWorker', { versionId: old.versionId });
        }
        return loaded;
      },
      { timeout: 0 },
    )
    .toBe(true);
  await cdp.detach();
}

function deployNewVersion(): void {
  writeFileSync(SW_FILE, `${builtWorker}\n// neue Fassung ${String(Date.now())}\n`);
}

async function signIn(page: Page): Promise<void> {
  await page.goto('/');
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
}

// Der Service Worker läuft; noch gehört ihm die Seite nicht (erster Lauf, `clientsClaim` ist aus).
async function workerActive(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}

async function controlledAfterReload(page: Page): Promise<void> {
  await workerActive(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

function hasWaitingWorker(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.waiting !== null && registration?.waiting !== undefined;
  });
}

async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__sameDocument = true;
  });
}

function stillSameDocument(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__sameDocument === true);
}

function versionNote(page: Page) {
  return page.getByRole('navigation', { name: 'Ansichten' }).getByText(/^Fassung /);
}

async function openPickupWithPhone(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'Neue Bestellung' })
    .getByRole('button', { name: /Abholung/ })
    .click();
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(PHONE);
  // Das Feld lässt los: mit Fokus darin gälte die Seite bei wenig Höhe als „Tastatur offen“.
  await page.getByRole('heading', { level: 1 }).first().focus();
}

async function versionWaits(page: Page): Promise<void> {
  deployNewVersion();
  await advanceClock(page, CHECK_INTERVAL);
  await expect.poll(() => hasWaitingWorker(page)).toBe(true);
}

// Die Rückkehr ans Tablet prüft sofort und beginnt die Ruhefrist neu, ohne dass sie abläuft.
async function startFreshQuiet(page: Page): Promise<void> {
  deployNewVersion();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => hasWaitingWorker(page)).toBe(true);
}

// Ohne `sw.js` scheitert `update()` wirklich. Je Prüfung wird der Fehler abgewartet, damit jede einzeln zählt.
async function failChecks(page: Page, times: number): Promise<void> {
  let failed = 0;
  page.on('console', (message) => {
    if (message.text().includes(CHECK_FAILED)) failed += 1;
  });
  rmSync(SW_FILE, { force: true });
  for (let round = 1; round <= times; round += 1) {
    await advanceClock(page, CHECK_INTERVAL);
    await expect.poll(() => failed).toBeGreaterThanOrEqual(round);
  }
}

test.describe('Neue App-Fassung auf dem laufenden Tablet', () => {
  test('die Leiste nennt die gebaute Fassung', async ({ page }) => {
    await signIn(page);
    const sha = execSync('git rev-parse --short HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
    await expect(versionNote(page)).toHaveText(`Fassung ${process.env.FLOVU_APP_VERSION ?? sha}`);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße mit Fassung und wartendem Satz (${colorScheme})`, async ({ page }) => {
      await page.clock.install();
      await page.emulateMedia({ colorScheme });
      await signIn(page);
      await controlledAfterReload(page);
      await expect(versionNote(page)).toBeVisible();
      await openPickupWithPhone(page);
      await versionWaits(page);
      await expect(page.getByText(WAITING_NOTE)).toBeVisible();

      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

      expect(results.violations).toEqual([]);
    });

    test(`axe ohne Verstöße mit der Ankündigung des Neuladens (${colorScheme})`, async ({
      page,
    }) => {
      await page.clock.install();
      await page.emulateMedia({ colorScheme });
      await signIn(page);
      await controlledAfterReload(page);
      await acknowledgeAll(page);
      await startFreshQuiet(page);
      await expect(
        page.getByRole('navigation', { name: 'Ansichten' }).getByText(RELOAD_NOTE),
      ).toBeVisible();

      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

      expect(results.violations).toEqual([]);
    });

    test(`axe ohne Verstöße, wenn die Übernahme klemmt (${colorScheme})`, async ({ page }) => {
      await page.clock.install();
      await page.emulateMedia({ colorScheme });
      await signIn(page);
      await controlledAfterReload(page);
      await failChecks(page, 3);
      await expect(page.getByText(STUCK_NOTE)).toBeVisible();

      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

      expect(results.violations).toEqual([]);
    });
  }

  test('eine offene Eingabe bleibt stehen; erst danach kommt die Fassung, genau einmal', async ({
    page,
  }) => {
    await page.clock.install();
    await signIn(page);
    await controlledAfterReload(page);
    await acknowledgeAll(page);
    await markDocument(page);
    let loads = 0;
    page.on('load', () => {
      loads += 1;
    });

    await openPickupWithPhone(page);
    await versionWaits(page);
    await expect(page.getByText(WAITING_NOTE)).toBeVisible();

    // Beliebig viel Zeit ändert nichts: nie erzwingen, kein Zeitlimit.
    await jumpClockOnce(page, 60 * 60_000);
    await expect.poll(() => hasWaitingWorker(page)).toBe(true);
    expect(await stillSameDocument(page)).toBe(true);
    await expect(page.getByRole('textbox', { name: /^Rufnummer/ })).toHaveValue(PHONE);

    // Eingabe leer, zurück in die Übersicht: jetzt ist nichts mehr offen.
    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('');
    await page
      .getByRole('navigation', { name: 'Ansichten' })
      .getByRole('link', { name: 'Bestellungen' })
      .click();
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    await expect(page.getByText(WAITING_NOTE)).toHaveCount(0);
    await expect(page.locator('.nav__version').getByText(RELOAD_NOTE)).toBeVisible();
    await expect(page.locator('.shell__sr')).toHaveText(RELOAD_NOTE);

    await reloadAfterQuiet(page);

    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    await expect(versionNote(page)).toBeVisible();
    await expect(page.getByText(RELOAD_NOTE)).toHaveCount(0);
    expect(await stillSameDocument(page)).toBe(false);
    expect(await hasWaitingWorker(page)).toBe(false);

    // Kein zweites Neuladen, auch nicht nach dem nächsten Takt (Schleifenschutz).
    await advanceClock(page, CHECK_INTERVAL);
    await advanceClock(page, QUIET_PERIOD);
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    expect(loads).toBe(1);
  });

  test('im allerersten Lauf eines Tablets, ohne Controller, kommt die Fassung genauso an', async ({
    page,
  }) => {
    await page.clock.install();
    await signIn(page);
    await workerActive(page);
    await acknowledgeAll(page);
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
    await markDocument(page);

    // Auch am längst ruhenden Tablet kündigt sich die Fassung erst an.
    deployNewVersion();
    await advanceClock(page, CHECK_INTERVAL);
    await expect(page.locator('.nav__version').getByText(RELOAD_NOTE)).toBeVisible();
    expect(await stillSameDocument(page)).toBe(true);

    await reloadAfterQuiet(page);

    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    expect(await stillSameDocument(page)).toBe(false);
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);
  });

  test('scheitern die Prüfungen wiederholt, steht es neben der Kennung; die nächste gelungene nimmt es zurück', async ({
    page,
  }) => {
    await page.clock.install();
    await signIn(page);
    await controlledAfterReload(page);

    await failChecks(page, 2);
    await expect(page.getByText(STUCK_NOTE)).toHaveCount(0);

    await failChecks(page, 1);
    const nav = page.getByRole('navigation', { name: 'Ansichten' });
    await expect(nav.getByText(STUCK_NOTE)).toBeVisible();
    await expect(versionNote(page)).toBeVisible();

    writeFileSync(SW_FILE, builtWorker);
    await advanceClock(page, CHECK_INTERVAL);
    await expect(page.getByText(STUCK_NOTE)).toHaveCount(0);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`vor der Anmeldung kündigt sich das Neuladen genauso an, Tipps gehen durch (${colorScheme})`, async ({
      page,
    }) => {
      await page.clock.install();
      await page.emulateMedia({ colorScheme });
      await page.goto('/');
      await page.getByRole('textbox').fill(seed.deviceCode);
      await page.getByRole('button', { name: /einrichten/i }).click();
      await page.getByRole('button', { name: /^Annahme/ }).click();
      await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
      await workerActive(page);
      await markDocument(page);

      // Hier ist die Seite noch unkontrolliert: der Browser aktiviert die neue Fassung ohne Warten, weil kein
      // Client die Registrierung benutzt. Das Neuladen kündigt sich trotzdem an.
      deployNewVersion();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      const note = page.locator('.nav__version--alone').getByText(RELOAD_NOTE);
      await expect(note).toBeVisible();
      await expect(page.locator('p[aria-live="polite"].visually-hidden')).toHaveText(RELOAD_NOTE);
      expect(await note.evaluate((element) => getComputedStyle(element).pointerEvents)).toBe(
        'none',
      );

      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(results.violations).toEqual([]);

      await reloadAfterQuiet(page);
      await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
      expect(await stillSameDocument(page)).toBe(false);
    });
  }

  // Ein Neuladen risse das Klingeln ab, und der Browser könnte den Ton danach sperren.
  test('solange eine Bestellung klingelt, lädt die App nicht neu; quittiert, lädt sie', async ({
    page,
  }) => {
    await page.clock.install();
    await signIn(page);
    await controlledAfterReload(page);
    await acknowledgeAll(page);
    await markDocument(page);
    const injected = inject('order');
    expect(injected.ok, injected.error).toBe(true);
    await expect(ackButton(page)).toBeVisible();
    await expect(page.getByRole('button', { name: '1 Minute stumm' })).toBeVisible();

    await versionWaits(page);
    await expect(page.getByText(WAITING_NOTE)).toBeVisible();
    await advanceClock(page, QUIET_PERIOD);
    await expect(page.getByText(RELOAD_NOTE)).toHaveCount(0);
    expect(await stillSameDocument(page)).toBe(true);

    await acknowledgeAll(page);
    await expect(page.getByText(WAITING_NOTE)).toHaveCount(0);
    await expect(page.locator('.nav__version').getByText(RELOAD_NOTE)).toBeVisible();
    await reloadAfterQuiet(page);
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    expect(await stillSameDocument(page)).toBe(false);
  });

  test('eine Berührung schiebt die Übernahme hinaus', async ({ page }) => {
    await page.clock.install();
    await signIn(page);
    await controlledAfterReload(page);
    await acknowledgeAll(page);
    await markDocument(page);

    await startFreshQuiet(page);
    await expect(page.locator('.shell__sr')).toHaveText(RELOAD_NOTE);
    // Jeder neue Textknoten in der Region würde vorgelesen; die Marke zeigt, dass es derselbe bleibt.
    await page.evaluate(() => {
      document.querySelector('.shell__sr span')?.setAttribute('data-same-node', '');
    });

    for (let round = 0; round < 3; round += 1) {
      await advanceClock(page, 20_000);
      await page.getByRole('heading', { name: 'Lieferungen' }).click();
    }
    await advanceClock(page, 20_000);
    expect(await stillSameDocument(page)).toBe(true);
    expect(await hasWaitingWorker(page)).toBe(true);
    await expect(page.locator('.shell__sr span[data-same-node]')).toHaveText(RELOAD_NOTE);

    await reloadAfterQuiet(page);
    expect(await stillSameDocument(page)).toBe(false);
  });
});
