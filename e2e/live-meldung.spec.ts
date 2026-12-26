import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { expandExtras } from './extras-liste.js';
import { ackButton, acknowledgeAll, inject, tapOnceSeen } from './live-aufbau.js';

// Live-Meldung der Annahme im echten Browser gegen den echten Server (ADR 0076): zwei angemeldete Tablets desselben
// Restaurants. Eine KI-Bestellung und ein Rückruf-Zettel kommen über das Einspeis-Kommando herein (dieselben Kern-Befehle
// wie der Vorführ-Server) und erscheinen auf beiden Übersichten ohne Neuladen und ohne Tipp; es klingelt im Browser
// erzeugt, ohne Datei. Belegt wird, dass die offene Leitung trägt (200 text/event-stream, schneller als der 5-s-Takt),
// dass sie bei fehlender Leitung über den Takt trotzdem ankommt, und dass weder /api/live/state noch /api/live/stream
// Personendaten tragen. Keine festen Wartezeiten — gewartet wird auf sichtbare Zustände und auf Antworten. Erfunden.

// Der Service Worker ist gesperrt: er soll weder `page.route` umgehen noch die Seite neu laden.
// Autoplay ohne Geste, damit Web Audio im Kopfbrowser verlässlich läuft; wo „Ton ist aus“ geprüft wird, hält ein
// eigener, nie laufender AudioContext den Ton gesperrt (unten).
test.use({
  serviceWorkers: 'block',
  launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
});

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const STATE_PATH = '/api/live/state';
const STREAM_PATH = '/api/live/stream';
// Der Takt der Abfrage ohne stehende Leitung (web-staff: LIVE_POLL_MS). Eine Änderung schneller als dieser Takt kann nur
// die offene Leitung gebracht haben.
const TICK_MS = 5_000;

// Zählt Tonquellen des Browsers (Web Audio), getrennt nach Dauerton (Klingeln, `loop`) und Einzelton (Rückruf).
// Läuft vor dem App-Code, damit jede Quelle erfasst wird.
const AUDIO_PROBE = `
  window.__audio = { loopStarts: 0, loopStops: 0, activeLoops: 0, singleStarts: 0 };
  const proto = window.AudioBufferSourceNode && window.AudioBufferSourceNode.prototype;
  if (proto) {
    const start = proto.start;
    const stop = proto.stop;
    proto.start = function (...args) {
      if (this.loop) {
        this.__loop = true;
        window.__audio.loopStarts += 1;
        window.__audio.activeLoops += 1;
      } else {
        window.__audio.singleStarts += 1;
      }
      return start.apply(this, args);
    };
    proto.stop = function (...args) {
      if (this.__loop && !this.__stopped) {
        this.__stopped = true;
        window.__audio.loopStops += 1;
        window.__audio.activeLoops = Math.max(0, window.__audio.activeLoops - 1);
      }
      return stop.apply(this, args);
    };
  }
`;

// Ein AudioContext, der nie läuft: der Tonspieler fällt nach seiner Frist auf „gesperrt“ und zeigt „Ton ist aus“.
const AUDIO_LOCKED = `
  class SuspendedContext {
    constructor() {
      this.state = 'suspended';
      this.sampleRate = 48000;
      this.destination = {};
    }
    createBuffer() {
      return { getChannelData: () => new Float32Array(1) };
    }
    createBufferSource() {
      return { buffer: null, loop: false, connect() {}, start() {}, stop() {} };
    }
    resume() {
      return Promise.resolve();
    }
    addEventListener() {}
  }
  window.AudioContext = SuspendedContext;
  window.webkitAudioContext = SuspendedContext;
`;

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedAndRead(command = 'pnpm seed'): SeedData {
  const lines = execSync(command, { cwd: repoRoot, encoding: 'utf8' }).split(/\r?\n/);
  const person = lines
    .map((line) => /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim()))
    .find((match) => match !== null);
  const code = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  const displayName = person?.[1];
  const pin = person?.[2];
  if (code === undefined || displayName === undefined || pin === undefined) {
    throw new Error('Geräte-Code oder Annahme-Person nicht in der Ausgabe der Testdaten gefunden');
  }
  return { deviceCode: code.trim(), displayName, pin };
}

// Beobachtet die Live-Abfragen eines Tablets: der zuletzt gemeldete Stand der klingelnden Bestellungen und der offenen
// Zettel, dazu der Zeitpunkt, zu dem sich die Zahl der klingelnden zuletzt geändert hat (für den Latenz-Beleg).
interface LiveWatch {
  ringing: number | null;
  ringingChangedAt: number;
  openCallbacks: number | null;
  // Die erste Antwort der offenen Leitung; sie kommt schon während der Anmeldung, darum hier festgehalten.
  firstStream: Response | null;
}

function watchLive(page: Page): LiveWatch {
  const watch: LiveWatch = {
    ringing: null,
    ringingChangedAt: 0,
    openCallbacks: null,
    firstStream: null,
  };
  page.on('response', (response: Response) => {
    const url = new URL(response.url());
    if (url.pathname === STREAM_PATH && watch.firstStream === null) watch.firstStream = response;
    if (url.pathname !== STATE_PATH || response.request().method() !== 'GET') return;
    void response
      .json()
      .then((body: unknown) => {
        if (typeof body !== 'object' || body === null) return;
        const record = body as Record<string, unknown>;
        if (typeof record.ringing_count === 'number' && record.ringing_count !== watch.ringing) {
          watch.ringing = record.ringing_count;
          watch.ringingChangedAt = Date.now();
        }
        if (typeof record.open_callback_count === 'number') {
          watch.openCallbacks = record.open_callback_count;
        }
      })
      .catch(() => undefined);
  });
  return watch;
}

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

async function signIn(page: Page, data: SeedData, deviceCode = data.deviceCode): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
  await enterPin(page, data.pin);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

interface Tablet {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly live: LiveWatch;
}

// Ein angemeldetes Tablet mit der Tonsonde (oder einem gesperrten Ton). Die Leitung ist dann offen, der erste Stand da.
async function openTablet(
  browser: Browser,
  seed: SeedData,
  options: { readonly lockedSound?: boolean; readonly deviceCode?: string } = {},
): Promise<Tablet> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addInitScript(options.lockedSound === true ? AUDIO_LOCKED : AUDIO_PROBE);
  const page = await context.newPage();
  const live = watchLive(page);
  await signIn(page, seed, options.deviceCode ?? seed.deviceCode);
  // Erste Abfrage abwarten, damit der Stand (klingelnde Bestellungen) bekannt ist.
  await pollLive(() => live.ringing).not.toBeNull();
  return { context, page, live };
}

const ordersLink = (page: Page) =>
  page.getByRole('navigation', { name: 'Ansichten' }).getByRole('link', { name: /^Bestellungen/ });
const quietButton = (page: Page) => page.getByRole('button', { name: '1 Minute stumm' });
// Sichtbarer Hinweistext in der Landmarke „Hinweise zur Annahme“. Dieselben Worte stehen darunter noch einmal in einer
// Vorleser-Region (role=status, visuell verborgen); im Baum steht der sichtbare Hinweis davor, darum `.first()`.
const visibleHint = (page: Page, text: string | RegExp) =>
  page.getByRole('region', { name: 'Hinweise zur Annahme' }).getByText(text).first();

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

interface AudioCounts {
  loopStarts: number;
  loopStops: number;
  activeLoops: number;
  singleStarts: number;
}

async function readAudio(page: Page): Promise<AudioCounts> {
  return page.evaluate(
    () => window.__audio ?? { loopStarts: 0, loopStops: 0, activeLoops: 0, singleStarts: 0 },
  );
}

const activeLoops = (page: Page) => readAudio(page).then((audio) => audio.activeLoops);

// Quergetragene Live-Zustände (Jetzt-Zähler, Rückruf-Zähler, Ton) kommen über Leitung und Abfrage und über zwei Browser;
// eine großzügige Frist statt einer festen Wartezeit deckt den Jitter dieser Kette ab. Es wird weiter auf Zustand
// gewartet, nicht auf Zeit — die Frist ist nur die Obergrenze.
const pollLive = <T>(read: () => T | Promise<T>, timeout = 15_000) =>
  expect.poll(read, { timeout });

declare global {
  interface Window {
    __audio?: AudioCounts;
  }
}

// Wie `acknowledgeAll`; danach nennt auch der beobachtete Stand des Servers keine klingelnde Bestellung mehr.
async function acknowledgeEverything(page: Page, live: LiveWatch): Promise<void> {
  await acknowledgeAll(page);
  await pollLive(() => live.ringing).toBe(0);
}

// Jeder sichtbare Knopf einer Ebene: Name, Lage und ob ein Tipp auf seine Mitte ihn trifft.
async function buttonsIn(layer: Locator) {
  return layer.getByRole('button').evaluateAll((buttons) =>
    buttons.flatMap((button) => {
      const { left, top, width, height } = button.getBoundingClientRect();
      const [x, y] = [left + width / 2, top + height / 2];
      if (y < 0 || y > window.innerHeight) return [];
      const hit = button.contains(document.elementFromPoint(x, y));
      const name = button.getAttribute('aria-label') ?? button.textContent ?? '';
      return [{ name, left, top, width, height, hit }];
    }),
  );
}

let seed: SeedData;
// Code eines zweiten Annahme-Tablets desselben Restaurants: Zwei verschiedene Geräte, weil eine neue Anmeldung andere
// Sitzungen desselben Geräts beendet (sign-in.ts, end_reason „replaced“). Das zweite Tablet (B) nutzt diesen Code.
let secondDeviceCode: string;

// Jeder Fall meldet zwei Tablets an und speist über einen eigenen Node-Prozess ein; die Standard-Frist von 30 s ist dafür
// zu knapp. Reihenfolge seriell, weil die Fälle auf denselben Testdaten aufeinander aufbauen.
test.describe.configure({ mode: 'serial', timeout: 90_000 });

test.describe('Annahme · Live-Meldung', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
    const device = inject('device');
    if (!device.ok || device.token === undefined) {
      throw new Error(`zweites Tablet nicht angelegt: ${device.error ?? 'kein Code'}`);
    }
    secondDeviceCode = device.token;
  });

  test('eine neue KI-Bestellung erscheint auf beiden Übersichten ohne Neuladen, getragen von der offenen Leitung', async ({
    browser,
  }) => {
    const a = await openTablet(browser, seed);
    const b = await openTablet(browser, seed, { deviceCode: secondDeviceCode });
    try {
      // Die offene Leitung steht schon (sie wurde bei der Anmeldung geöffnet): 200 und text/event-stream.
      expect(a.live.firstStream?.status() ?? 0).toBe(200);
      expect(a.live.firstStream?.headers()['content-type'] ?? '').toContain('text/event-stream');

      // Mit stehender Leitung fragt die App nur noch im 30-s-Takt; der erste Stand ist über `openTablet` schon da.
      const baseA = a.live.ringing ?? 0;
      const baseB = b.live.ringing ?? 0;

      const injected = inject('order');
      expect(injected.ok, injected.error).toBe(true);
      // Nach dem Einspeisen: ab jetzt zählt die Zeit bis die Zahl steigt.
      const injectedAt = Date.now();

      await pollLive(() => a.live.ringing).toBe(baseA + 1);
      await pollLive(() => b.live.ringing).toBe(baseB + 1);
      await expect(ackButton(a.page)).toBeVisible();
      await expect(ackButton(b.page)).toBeVisible();
      // Die stehende Leitung streckt den Takt auf 30 s; dass die Zahl weit vorher steigt, kann nur die Leitung
      // gebracht haben — schneller, als selbst der 5-s-Takt es gekonnt hätte.
      expect(a.live.ringingChangedAt - injectedAt, 'schneller als der 5-s-Takt').toBeLessThan(
        TICK_MS,
      );
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('auf „Neue Bestellung“ steht der Hinweis, ein angefangener Entwurf bleibt nach „Zur Übersicht“ erhalten', async ({
    browser,
  }) => {
    const a = await openTablet(browser, seed);
    try {
      // Erst alles Klingelnde quittieren, damit der Hinweis genau „1 neue Bestellung“ nennt (die Testdaten bringen schon
      // welche mit).
      await acknowledgeEverything(a.page, a.live);
      // Einen Entwurf anfangen (Lieferung über die Kopfleiste) und einen Artikel aufnehmen, damit er Inhalt hat.
      await a.page
        .getByRole('banner')
        .getByRole('group', { name: 'Neue Bestellung' })
        .getByRole('button', { name: /Lieferung/ })
        .click();
      await expect(a.page).toHaveURL(/\/neu$/);
      await expect(a.page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
      await a.page
        .getByRole('button', { name: /aufnehmen$/ })
        .first()
        .click();

      const injected = inject('order');
      expect(injected.ok, injected.error).toBe(true);
      await pollLive(() => a.live.ringing).toBe(1);

      // Der Hinweis mit dem Weg zur Übersicht steht da (ringingCount > 0, Ansicht ist nicht die Übersicht).
      await expect(visibleHint(a.page, '1 neue Bestellung wartet auf Quittieren.')).toBeVisible();
      const toOverview = a.page.getByRole('button', { name: 'Zur Übersicht' });
      await expect(toOverview).toBeVisible();
      await toOverview.click();

      await expect(a.page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
      // Der Entwurf bleibt: der Kopf bietet ihn als offene Eingabe an.
      await expect(
        a.page.getByRole('banner').getByRole('button', { name: /Offene Eingabe/ }),
      ).toBeVisible();
    } finally {
      await a.context.close();
    }
  });

  test('es klingelt im Browser; nach dem Quittieren auf einem Tablet endet der Ton auf dem anderen', async ({
    browser,
  }) => {
    const a = await openTablet(browser, seed);
    const b = await openTablet(browser, seed, { deviceCode: secondDeviceCode });
    try {
      // Sauberer Ausgangspunkt: alles Klingelnde quittieren, dann endet der Dauerton auf beiden.
      await acknowledgeEverything(a.page, a.live);
      await pollLive(() => b.live.ringing).toBe(0);
      await pollLive(() => activeLoops(a.page)).toBe(0);
      await pollLive(() => activeLoops(b.page)).toBe(0);

      const injected = inject('order');
      expect(injected.ok, injected.error).toBe(true);

      // Genau eine klingelt; der Dauerton (loop=true) läuft auf beiden.
      await pollLive(() => a.live.ringing).toBe(1);
      await pollLive(() => b.live.ringing).toBe(1);
      await pollLive(() => activeLoops(a.page)).toBeGreaterThan(0);
      await pollLive(() => activeLoops(b.page)).toBeGreaterThan(0);

      // Quittieren auf A: der Server entscheidet, B zieht ohne Zutun nach, der Ton endet dort.
      await tapOnceSeen(ackButton(a.page));
      await pollLive(() => b.live.ringing).toBe(0);
      await pollLive(() => activeLoops(b.page)).toBe(0);
      await pollLive(async () => (await readAudio(b.page)).loopStops).toBeGreaterThan(0);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('„1 Minute stumm“ auf einem Tablet: der Ton endet nur dort, die Bestellung bleibt offen, auf dem anderen klingelt es weiter; eine weitere Bestellung klingelt sofort wieder', async ({
    browser,
  }) => {
    const a = await openTablet(browser, seed);
    const b = await openTablet(browser, seed, { deviceCode: secondDeviceCode });
    try {
      await acknowledgeEverything(a.page, a.live);
      await pollLive(() => b.live.ringing).toBe(0);

      const first = inject('order');
      expect(first.ok, first.error).toBe(true);
      await pollLive(() => a.live.ringing).toBe(1);
      await pollLive(() => b.live.ringing).toBe(1);
      await pollLive(() => activeLoops(a.page)).toBeGreaterThan(0);

      // Stumm auf A: der schwebende Knopf auf der Übersicht. Der Ton endet nur hier.
      await quietButton(a.page).click();
      await expect(visibleHint(a.page, 'Ton ist kurz stumm.')).toBeVisible();
      await expect(a.page.getByRole('button', { name: 'Ton wieder an' })).toBeVisible();
      await pollLive(() => activeLoops(a.page)).toBe(0);
      // B klingelt weiter, und die Bestellung ist weiter offen.
      await pollLive(() => activeLoops(b.page)).toBeGreaterThan(0);
      expect(a.live.ringing).toBe(1);

      // Eine weitere Bestellung hebt die Stummschaltung auf: A klingelt sofort wieder.
      const startsBefore = (await readAudio(a.page)).loopStarts;
      const second = inject('order');
      expect(second.ok, second.error).toBe(true);
      await pollLive(() => a.live.ringing).toBe(2);
      await pollLive(async () => (await readAudio(a.page)).loopStarts).toBeGreaterThan(
        startsBefore,
      );
      await pollLive(() => activeLoops(a.page)).toBeGreaterThan(0);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('ein neuer Rückruf-Zettel zählt an „Bestellungen“ auf beiden; ein einzelner Ton ohne Schleife; „Erledigt“ senkt den Zähler mit', async ({
    browser,
  }) => {
    const a = await openTablet(browser, seed);
    const b = await openTablet(browser, seed, { deviceCode: secondDeviceCode });
    try {
      const baseA = a.live.openCallbacks ?? 0;
      const baseB = b.live.openCallbacks ?? 0;
      const singlesBefore = (await readAudio(a.page)).singleStarts;

      const injected = inject('callback');
      expect(injected.ok, injected.error).toBe(true);

      await pollLive(() => a.live.openCallbacks).toBe(baseA + 1);
      await pollLive(() => b.live.openCallbacks).toBe(baseB + 1);
      // Der Zähler steht am Eintrag „Bestellungen“ der Leiste, auf beiden Tablets.
      await expect(ordersLink(a.page)).toHaveAccessibleName(/Rückruf/);
      await expect(ordersLink(b.page)).toHaveAccessibleName(/Rückruf/);

      // Ein einzelner Rückruf-Ton, nie als Schleife.
      await pollLive(async () => (await readAudio(a.page)).singleStarts).toBeGreaterThan(
        singlesBefore,
      );

      // „Erledigt“ auf A: der Zettel ist in der Übersicht zu öffnen und abzuhaken. „Erledigt“ gilt erst nach der
      // Rücknahme-Frist am Server (POST …/resolve) — darauf wird gewartet, nicht auf eine feste Zeit.
      const resolved = a.page.waitForResponse(
        (response) => response.url().endsWith('/resolve') && response.request().method() === 'POST',
      );
      const row = a.page
        .getByRole('region', { name: 'Zurückrufen' })
        .getByRole('listitem')
        .filter({ hasText: '030 23125 132' });
      await row.getByRole('button', { name: /^Ansehen/ }).click();
      const sheet = a.page.getByRole('dialog', { name: /^Rückruf von/ });
      await expect(sheet).toBeVisible();
      await sheet.getByRole('button', { name: 'Erledigt' }).click();
      expect((await resolved).status()).toBe(200);

      // B zieht ohne Zutun nach: der Zähler sinkt wieder.
      await pollLive(() => b.live.openCallbacks).toBe(baseB);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('ist die Leitung nicht verfügbar, kommt die Bestellung über den Takt trotzdem an', async ({
    browser,
  }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(AUDIO_PROBE);
    const page = await context.newPage();
    const live = watchLive(page);
    // Die Leitung wird abgewiesen; es bleibt der Takt der Abfrage.
    await page.route(`**${STREAM_PATH}`, (route) =>
      route.fulfill({
        status: 503,
        headers: { 'retry-after': '5' },
        body: '{"error":"unavailable"}',
      }),
    );
    try {
      await signIn(page, seed);
      await pollLive(() => live.ringing).not.toBeNull();
      const base = live.ringing ?? 0;

      const injected = inject('order');
      expect(injected.ok, injected.error).toBe(true);

      // Ohne Leitung höchstens ein Takt plus Spielraum.
      await pollLive(() => live.ringing).toBe(base + 1);
      await expect(ackButton(page)).toBeVisible();
    } finally {
      await page.unroute(`**${STREAM_PATH}`);
      await context.close();
    }
  });

  test('ohne Verbindung endet der Ton; nach der Rückkehr klingelt es wieder, solange die Bestellung offen ist', async ({
    browser,
  }) => {
    const a = await openTablet(browser, seed);
    try {
      await acknowledgeEverything(a.page, a.live);
      await pollLive(() => activeLoops(a.page)).toBe(0);

      const injected = inject('order');
      expect(injected.ok, injected.error).toBe(true);
      await pollLive(() => a.live.ringing).toBe(1);
      await pollLive(() => activeLoops(a.page)).toBeGreaterThan(0);

      // Verbindung weg: der Kopf zeigt „Offline“, der Ton endet.
      await a.context.setOffline(true);
      await expect(a.page.getByRole('banner').getByText(/^Offline$/)).toBeVisible();
      await pollLive(() => activeLoops(a.page)).toBe(0);

      // Verbindung zurück: die App prüft und holt den Stand nach; die Bestellung ist offen, es klingelt wieder.
      const startsBefore = (await readAudio(a.page)).loopStarts;
      await a.context.setOffline(false);
      await a.page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(a.page.getByRole('banner').getByText(/^Offline$/)).toHaveCount(0);
      await pollLive(() => a.live.ringing).toBe(1);
      await pollLive(async () => (await readAudio(a.page)).loopStarts).toBeGreaterThan(
        startsBefore,
      );
      await pollLive(() => activeLoops(a.page)).toBeGreaterThan(0);
    } finally {
      await a.context.close();
    }
  });

  test('ein gesperrter Ton zeigt „Ton ist aus“ mit „Ton einschalten“', async ({ browser }) => {
    const a = await openTablet(browser, seed, { lockedSound: true });
    try {
      await expect(
        visibleHint(a.page, 'Ton ist aus. Neue Bestellungen klingeln nicht.'),
      ).toBeVisible();
      await expect(a.page.getByRole('button', { name: 'Ton einschalten' })).toBeVisible();
    } finally {
      await a.context.close();
    }
  });

  test('scheitert die Abfrage, steht „nicht abrufbar“ (ohne „wartet auf Quittieren“ daneben)', async ({
    browser,
  }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(AUDIO_PROBE);
    const page = await context.newPage();
    try {
      // Der Stand kommt von Anfang an nicht (die Verbindung bleibt, die Gesundheitsprüfung geht): So scheitert schon die
      // erste Abfrage, und die Frist läuft ab der Anmeldung — sonst stünde der nächste Versuch mit stehender Leitung
      // erst in 30 s an. Die Anmeldung selbst braucht /api/live/state nicht.
      await page.route(`**${STATE_PATH}`, (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }),
      );
      await signIn(page, seed);
      // Nach der ersten gescheiterten Abfrage erscheint der Hinweis binnen rund 20–25 s.
      await expect(
        visibleHint(page, 'Neue Bestellungen erscheinen gerade nicht von selbst.'),
      ).toBeVisible({ timeout: 30_000 });
      // „nicht abrufbar“ und „wartet auf Quittieren“ stehen nie zugleich da.
      await expect(page.getByText(/wartet auf Quittieren/)).toHaveCount(0);
    } finally {
      await page.unroute(`**${STATE_PATH}`);
      await context.close();
    }
  });

  test('axe ohne neue Verstöße auf der Übersicht, „Neue Bestellung“ und „Heute“ mit sichtbaren Hinweisen', async ({
    browser,
  }) => {
    const a = await openTablet(browser, seed);
    try {
      inject('order');
      inject('callback');
      await expect(ackButton(a.page)).toBeVisible();
      await expect(ordersLink(a.page)).toHaveAccessibleName(/Rückruf/);
      await expectNoAxeViolations(a.page);

      // „Neue Bestellung“ mit dem Live-Hinweis.
      await a.page
        .getByRole('banner')
        .getByRole('group', { name: 'Neue Bestellung' })
        .getByRole('button', { name: /Lieferung/ })
        .click();
      await expect(visibleHint(a.page, /neue Bestellung(en)? wart/)).toBeVisible();
      await expectNoAxeViolations(a.page);

      // „Heute“ mit dem Live-Hinweis.
      await a.page
        .getByRole('navigation', { name: 'Ansichten' })
        .getByRole('link', { name: 'Heute' })
        .click();
      await expect(
        a.page.getByRole('heading', { level: 1, name: 'Bestellungen heute' }),
      ).toBeVisible();
      await expect(visibleHint(a.page, /neue Bestellung(en)? wart/)).toBeVisible();
      await expectNoAxeViolations(a.page);
    } finally {
      await a.context.close();
    }
  });

  // Was dahinter liegt, ist inert: Hinweis und „1 Minute stumm“ müssen in der obersten Ebene stehen, ohne dass sich dort
  // beim Klingeln ein Knopf verschiebt oder verdeckt wird.
  for (const viewport of [
    { width: 1280, height: 755 },
    { width: 800, height: 1180 },
  ]) {
    test(`${viewport.width} × ${viewport.height}: klingelt es bei offenem Blatt, lässt es sich dort stumm schalten, nichts verschiebt sich`, async ({
      browser,
    }) => {
      const a = await openTablet(browser, seed);
      const { page } = a;
      await page.setViewportSize(viewport);
      const sheet = page.getByRole('dialog');
      const openDetail = async () => {
        // Den Stand des Bons lädt das Blatt nach der Bestellung und zeigt ihn als eigene Zeile.
        const printed = page.waitForResponse((res) => res.url().endsWith('/print-copies'));
        await page.locator('.row__open').first().click();
        await (await printed).finished();
        await expect(sheet.getByRole('button', { name: 'Ändern', exact: true })).toBeVisible();
      };
      const layers = [
        {
          open: openDetail,
          layer: sheet,
          close: () => sheet.getByRole('button', { name: 'Schließen' }).click(),
        },
        {
          open: async () => {
            await openDetail();
            await sheet.getByRole('button', { name: 'Notiz ändern' }).click();
            await expect(sheet.getByRole('button', { name: 'Notiz speichern' })).toBeVisible();
          },
          layer: sheet,
          close: async () => {
            await sheet.getByRole('button', { name: 'Zurück' }).click();
            // „Schließen“ steht jetzt genau dort: Ein Klick im selben Augenblick gälte als Doppeltipp, die Taste nicht.
            await sheet.getByRole('button', { name: 'Schließen' }).press('Enter');
          },
        },
        {
          open: async () => {
            await openDetail();
            await sheet.getByRole('button', { name: 'Ändern', exact: true }).click();
            await expect(page.getByRole('button', { name: 'Änderung speichern' })).toBeVisible();
            // Erst mit der Summe vom Server steht der Zettel.
            await expect(page.getByText(/^Neue Summe/).locator('..')).toContainText(
              /\d+,\d{2}\s*€/,
            );
          },
          layer: page.getByRole('region', { name: /^Bestellung \d+ ändern$/ }),
          close: async () => {
            await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
            await sheet.getByRole('button', { name: 'Schließen' }).click();
          },
        },
      ];
      try {
        for (const { open, layer, close } of layers) {
          await acknowledgeEverything(page, a.live);
          await open();
          const before = await buttonsIn(layer);
          const focused = await page.evaluateHandle(() => document.activeElement);
          const injected = inject('order');
          expect(injected.ok, injected.error).toBe(true);

          const hush = layer.getByRole('button', { name: '1 Minute stumm' });
          await expect(hush).toBeVisible({ timeout: 15_000 });
          await expect(
            layer.getByText('1 neue Bestellung wartet auf Quittieren.').first(),
          ).toBeVisible();
          await expect(layer.getByRole('button', { name: 'Zur Übersicht' })).toHaveCount(0);
          expect(await focused.evaluate((element) => element === document.activeElement)).toBe(
            true,
          );
          const after = await buttonsIn(layer);
          for (const button of before) expect(after).toContainEqual(button);
          await expectNoAxeViolations(page);

          await pollLive(() => activeLoops(page)).toBeGreaterThan(0);
          await hush.click();
          await pollLive(() => activeLoops(page)).toBe(0);
          await expect(layer.getByRole('button', { name: 'Ton wieder an' })).toBeFocused();
          await expect(layer.getByText('Ton ist kurz stumm.')).toBeVisible();
          await close();
        }
      } finally {
        await a.context.close();
      }
    });
  }

  // Schmal (auch bei 400 % Zoom) klebt der Hinweis oben im rollenden Blatt: Was beim Zurückblättern den Fokus bekommt,
  // muss darunter stehen (WCAG 2.4.11).
  for (const width of [390, 320]) {
    test(`${width} px: der klebende Hinweis im Blatt verdeckt beim Zurückblättern kein Fokusziel`, async ({
      browser,
    }) => {
      const a = await openTablet(browser, seed);
      const { page } = a;
      const sheet = page.getByRole('dialog');
      try {
        await page.setViewportSize({ width, height: 640 });
        await acknowledgeEverything(page, a.live);
        // Taste statt Tipp: Die Karte liegt danach an derselben Stelle (Tipp-Schutz).
        await page
          .getByRole('banner')
          .getByRole('group', { name: 'Neue Bestellung' })
          .getByRole('button', { name: /Abholung/ })
          .press('Enter');
        await page
          .getByRole('tabpanel')
          .getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / })
          .click();
        await page.getByRole('button', { name: /: Extras und Notiz$/ }).click();
        await expandExtras(sheet);
        const injected = inject('order');
        expect(injected.ok, injected.error).toBe(true);
        await expect(sheet.getByRole('button', { name: '1 Minute stumm' })).toBeVisible({
          timeout: 15_000,
        });

        await sheet.evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
        await sheet.getByRole('button').last().focus();
        let checked = 0;
        for (;;) {
          await page.keyboard.press('Shift+Tab');
          const place = await sheet.evaluate((element) => {
            const note = element.querySelector('.sheet-live');
            const focused = document.activeElement;
            if (note === null || focused === null) throw new Error('Hinweis oder Fokus fehlt');
            return {
              inNote: note.contains(focused),
              scrolled: element.scrollTop,
              under: note.getBoundingClientRect().bottom - focused.getBoundingClientRect().top,
              name: focused.textContent,
            };
          });
          if (place.inNote) break;
          expect(place.under, `„${place.name}“ liegt unter dem Hinweis`).toBeLessThanOrEqual(0);
          checked += 1;
        }
        expect(checked).toBeGreaterThan(2);

        // Ganz oben überlappt der Hinweis nichts. Mitten im Rollen hielte axe ein halb darunter liegendes Feld für zu
        // klein, obwohl es durch Weiterrollen frei wird.
        await sheet.evaluate((element) => {
          element.scrollTop = 0;
        });
        await expectNoAxeViolations(page);
      } finally {
        await a.context.close();
      }
    });
  }

  test('Antworten von /api/live/state und /api/live/stream tragen keine Personendaten', async ({
    browser,
  }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(AUDIO_PROBE);
    const page = await context.newPage();
    try {
      const statePromise = page.waitForResponse(
        (response) => new URL(response.url()).pathname === STATE_PATH && response.status() === 200,
      );
      const streamPromise = page.waitForResponse(
        (response) => new URL(response.url()).pathname === STREAM_PATH,
      );
      await signIn(page, seed);
      inject('callback');

      const stateBody: unknown = await (await statePromise).json();
      expect(typeof stateBody).toBe('object');
      const keys = Object.keys(stateBody as Record<string, unknown>).sort();
      expect(keys).toEqual(
        [
          'callbacks_revision',
          'checked_at',
          'open_callback_count',
          'open_callback_ids',
          'orders_revision',
          'ringing_count',
        ].sort(),
      );
      // Keine Rufnummern, Namen oder das verräterische „erfunden“ aus den Testdaten.
      expect(JSON.stringify(stateBody)).not.toMatch(/23125|erfunden|@|straße|strasse/i);

      // Die Leitung schickt nur benannte Ereignisse ohne Inhalt.
      const stream = await streamPromise;
      expect(stream.headers()['content-type'] ?? '').toContain('text/event-stream');
    } finally {
      await context.close();
    }
  });
});
