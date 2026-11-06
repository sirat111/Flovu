import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// Ende-zu-Ende: laufende Bestellungen bleiben bei Internetausfall lesbar, auch nach einem Neustart der App
// (ADR 0013, Q10, Q75), mit dem echten Service Worker, echtem IndexedDB und dem echten Server. Geprüft wird: der
// Stand liegt auf dem Gerät, ohne Name und Rufnummer; ohne Netz zeigt ein Neustart Bestellungen und Gerichte zum
// Lesen, Aktionen sind gesperrt; ohne Stand bleibt es bei der Meldung vor der Anmeldung; Abmelden, ein neuer
// Geschäftstag und Neu-Einrichten löschen ihn; bei der Rückkehr entscheidet die echte Sitzung. Gewartet wird auf
// den aktiven Service Worker und auf den Datensatz selbst, nie auf eine feste Zeit. Erfundene Testdaten.

test.use({ serviceWorkers: 'allow' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Namen und Rufnummern aus den offenen Testdaten: sie dürfen weder im Speicher noch im Bild auftauchen.
const SEED_NAMES = ['Familie Muster', 'Telefon-Abholung', 'Abholung Beispiel'];
const SEED_PHONE_PREFIX = '23125';
const SEED_NOTE = 'gut durchgebacken';
const SEED_FLOOR = '2. OG';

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

test.beforeAll(() => {
  seed = seedAndRead();
});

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

// Ohne dem Service Worker gehörende Seite lädt ein Neustart ohne Netz gar nicht.
async function workerControlsPage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

// Liest den Datensatz wie die App, aber ohne die Datenbank anzulegen: Gäbe es sie noch nicht, entstünde sie sonst
// hier ohne Objektspeicher.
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

async function snapshotStored(page: Page): Promise<string> {
  await expect.poll(() => storedSnapshot(page)).not.toBeNull();
  const stored = await storedSnapshot(page);
  if (stored === null) throw new Error('Stand verschwunden');
  return stored;
}

async function snapshotGone(page: Page): Promise<void> {
  await expect.poll(() => storedSnapshot(page)).toBeNull();
}

function readOnlyHeading(page: Page) {
  return page.getByRole('heading', { name: /nur zum Lesen/ });
}

function pickupLane(page: Page) {
  return page.getByRole('region', { name: /^Abholung und Mitnehmen\b/ });
}

async function restartWithoutNetwork(context: BrowserContext, page: Page): Promise<Page> {
  await context.setOffline(true);
  // Die App wird ganz geschlossen und neu geöffnet, nicht nur neu geladen.
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto('/');
  return reopened;
}

test.describe('Annahme · Neustart ohne Netz', () => {
  test('der Stand liegt auf dem Gerät, mit Gerichten und Notizen, ohne Name, Rufnummer, PLZ und Stockwerk', async ({
    page,
  }) => {
    await signIn(page);

    const stored = await snapshotStored(page);

    expect(stored).toContain('Spaghetti Bolognese (erfunden)');
    expect(stored).toContain('Lindenweg (erfunden)');
    // Die Notiz gehört dazu: fluvo druckt noch keine Bons, ohne Netz hätte die Küche sie sonst nirgends.
    expect(stored).toContain(SEED_NOTE);
    for (const secret of [...SEED_NAMES, SEED_PHONE_PREFIX, SEED_FLOOR]) {
      expect(stored).not.toContain(secret);
    }
    expect(stored).not.toContain('contact_');
    expect(stored).not.toContain('postal_code');
    expect(stored).not.toContain(seed.deviceCode);
    expect(stored).not.toContain(seed.displayName);
  });

  test('nach dem Neustart ohne Netz: Bestellungen und Gerichte zum Lesen, Stand, Aktionen gesperrt, kein Name; zurück online die normale Ansicht', async ({
    page,
    context,
  }) => {
    await signIn(page);
    await workerControlsPage(page);
    await snapshotStored(page);

    const reopened = await restartWithoutNetwork(context, page);

    await expect(readOnlyHeading(reopened)).toBeAttached();
    const main = reopened.getByRole('main');
    await expect(main.getByRole('group', { name: 'Keine Verbindung.' })).toBeVisible();
    await expect(
      main.getByRole('group', { name: 'Keine Verbindung.' }),
    ).toHaveAccessibleDescription(
      /Nur zum Lesen: Stand von \d{2}:\d{2}\..*Neue Bestellungen auf Papier aufnehmen.*Statuswechsel gehen gerade nicht/,
    );
    await expect(reopened.getByRole('banner').getByText(/Stand von \d{2}:\d{2}/)).toBeVisible();
    await expect(reopened.getByRole('banner').getByText(/^Offline$/)).toBeVisible();

    // Mit Gerichten: Stückzahl, Nummer, Name, Größe und Notiz.
    await expect(pickupLane(reopened).getByText(`Notiz: ${SEED_NOTE}`)).toBeVisible();
    const dishes = pickupLane(reopened).getByRole('list', { name: 'Gerichte' });
    await expect(dishes.filter({ hasText: '2 Pizza Salami (erfunden), klein' })).toHaveCount(1);
    await expect(main.getByText(/Lindenweg \(erfunden\) 7/)).toBeVisible();
    await expect(
      main.getByText('1 Pizza Margherita (erfunden), groß', { exact: true }),
    ).toBeVisible();
    await expect(main.getByText('2×')).not.toHaveCount(0);

    // Aktionen sind gesperrt und nennen den Grund.
    const handedOver = main.getByRole('button', { name: /^Abgeholt\b.*Bestellung / }).first();
    await expect(handedOver).toHaveAttribute('aria-disabled', 'true');
    await expect(handedOver).toHaveAccessibleDescription(/Statuswechsel gehen gerade nicht/);
    await handedOver.click({ force: true });
    await expect(reopened.getByRole('status', { name: 'Grund' })).toHaveText(
      /Statuswechsel gehen gerade nicht/,
    );
    await expect(reopened.getByRole('dialog')).toHaveCount(0);

    // Niemand ist angemeldet, und im Bild steht kein Name.
    const html = await reopened.content();
    for (const secret of [...SEED_NAMES, SEED_FLOOR, seed.displayName]) {
      expect(html).not.toContain(secret);
    }
    await expect(reopened.getByRole('navigation', { name: 'Ansichten' })).toHaveCount(0);

    // Netz zurück: die echte Sitzung gilt noch, ohne PIN in die normale Ansicht.
    await context.setOffline(false);
    await expect(reopened.getByRole('navigation', { name: 'Ansichten' })).toBeVisible();
    await expect(readOnlyHeading(reopened)).toHaveCount(0);
    await expect(reopened.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    await expect(reopened.getByRole('button', { name: 'Neu laden' })).toBeVisible();
  });

  test('Neustart ohne Netz und ohne Stand: die Meldung vor der Anmeldung, keine Bestellung', async ({
    page,
    context,
  }) => {
    await signIn(page);
    await workerControlsPage(page);
    await snapshotStored(page);
    await page.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.deleteDatabase('fluvo-outage');
        open.onerror = () => reject(new Error('delete failed'));
        open.onblocked = () => reject(new Error('delete blocked'));
        open.onsuccess = () => resolve();
      });
    });

    const reopened = await restartWithoutNetwork(context, page);

    await expect(reopened.getByRole('heading', { name: 'Keine Verbindung.' })).toBeVisible();
    await expect(
      reopened.getByText(/Anmelden geht erst wieder mit Internet\./).first(),
    ).toBeVisible();
    await expect(readOnlyHeading(reopened)).toHaveCount(0);
    await expect(reopened.getByText('Lindenweg (erfunden)')).toHaveCount(0);
    await context.setOffline(false);
  });

  test('Abmelden löscht den Stand: ein Neustart ohne Netz zeigt nichts mehr', async ({
    page,
    context,
  }) => {
    await signIn(page);
    await workerControlsPage(page);
    await snapshotStored(page);

    await page.getByRole('button', { name: /Person wechseln oder abmelden/ }).click();
    await page.getByRole('button', { name: `${seed.displayName} abmelden` }).click();
    await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
    await snapshotGone(page);

    const reopened = await restartWithoutNetwork(context, page);

    await expect(reopened.getByRole('heading', { name: 'Keine Verbindung.' })).toBeVisible();
    await expect(readOnlyHeading(reopened)).toHaveCount(0);
    await context.setOffline(false);
  });

  test('ein neuer Geschäftstag löscht den Stand', async ({ page }) => {
    await signIn(page);
    await snapshotStored(page);

    // Der Server meldet den nächsten Tag; ein neuer Stand kommt in diesem Test nicht durch.
    await page.route('**/api/orders/outage-snapshot', (route) =>
      route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"x"}' }),
    );
    await page.route('**/api/session', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...body, business_day: '2099-01-01' } });
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    await snapshotGone(page);
  });

  test('Neu-Einrichten löscht den Stand', async ({ page }) => {
    await signIn(page);
    await snapshotStored(page);

    await page.evaluate(() => {
      window.location.hash = '#token=anderer-code-erfunden';
    });
    await page.reload();

    await expect(
      page.getByRole('heading', { name: 'Neuen Geräte-Code übernehmen?' }),
    ).toBeVisible();
    await snapshotGone(page);
  });

  test('der Inhaberbereich zeigt den Stand nicht', async ({ page, context }) => {
    await signIn(page);
    await workerControlsPage(page);
    await snapshotStored(page);
    await context.setOffline(true);
    await page.goto('/inhaber');

    await expect(page.getByRole('heading', { name: 'Keine Verbindung.' })).toBeVisible();
    await expect(readOnlyHeading(page)).toHaveCount(0);
    await context.setOffline(false);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße auf dem Stand ohne Netz, breit und schmal, ohne seitlichen Überlauf (${colorScheme})`, async ({
      page,
      context,
    }) => {
      await signIn(page);
      await workerControlsPage(page);
      await snapshotStored(page);

      const reopened = await restartWithoutNetwork(context, page);
      await reopened.emulateMedia({ colorScheme });
      await expect(readOnlyHeading(reopened)).toBeAttached();
      await expect(
        reopened.getByRole('main').getByText('Lindenweg', { exact: false }),
      ).toBeVisible();

      const results = await new AxeBuilder({ page: reopened }).withTags(WCAG_TAGS).analyze();
      expect(results.violations).toEqual([]);

      for (const width of [1280, 800, 390, 360]) {
        await reopened.setViewportSize({ width, height: 800 });
        const overflow = await reopened.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      }
      await reopened.setViewportSize({ width: 390, height: 800 });
      const narrow = await new AxeBuilder({ page: reopened }).withTags(WCAG_TAGS).analyze();
      expect(narrow.violations).toEqual([]);

      await context.setOffline(false);
    });

    test(`axe ohne Verstöße, wenn sich der Stand nicht sichern lässt (${colorScheme})`, async ({
      page,
    }) => {
      await page.route('**/api/orders/outage-snapshot', (route) =>
        route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"x"}' }),
      );
      await page.emulateMedia({ colorScheme });
      await signIn(page);

      const note = page.getByRole('group', { name: 'Stand für den Ausfall nicht gesichert.' });
      await expect(note).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();

      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(results.violations).toEqual([]);
    });
  }
});
