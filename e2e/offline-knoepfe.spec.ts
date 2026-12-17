import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type BrowserContext,
  type Cookie,
  type Locator,
  type Page,
} from '@playwright/test';

// Ende-zu-Ende: Befehle der Übersicht bei Ausfall im echten Browser gegen den echten Server (ADR 0013,
// ADR 0045). Offline und gestört sind Statuswechsel, Quittieren, Stornieren und das Ende ohne Übergabe
// gesperrt: `aria-disabled` statt `disabled`, der Grund steht da und hängt am Knopf, ein Tipp sagt ihn an
// und sendet nichts. Lesen bleibt erlaubt. Eine offene Rückfrage bleibt offen; nach der Rückkehr sendet
// erst der neue Tipp. axe hell und dunkel in jedem Zustand. Netz weg per `context.setOffline`, gestört per
// `page.route`. Keine festen Wartezeiten. Der Service Worker ist gesperrt: er soll `page.route` nicht
// umgehen.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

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

// Sitzung des ersten Anmeldens dieser Datei. Jedes neue Anmelden liefe in die Anmelde-Drossel des Servers
// (ADR 0036), um die es hier nicht geht.
let sessionCookies: Cookie[] | undefined;

async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    return;
  }
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
  for (const digit of data.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  sessionCookies = await page.context().cookies();
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

const SEED_ACK = 'Familie Muster (erfunden)';
const SEED_PICKUP = 'Abholung Beispiel (erfunden)';
const SEED_TAKEAWAY = 'Gast ohne Namen';

const OFFLINE_REASON = 'Offline: auf Papier festhalten und nach der Rückkehr hier nachtragen.';
const DEGRADED_REASON =
  'Server gestört: auf Papier festhalten und nach der Rückkehr hier nachtragen.';
const LIST_STEP =
  'Statuswechsel gehen gerade nicht: auf Papier festhalten und nach der Rückkehr hier nachtragen.';

// Was der Vorleser je Knopf hört; der volle Satz bleibt in der Meldung.
const LIST_DESCRIPTION = 'Statuswechsel gehen gerade nicht';

const SERVICE_UNAVAILABLE = {
  status: 503,
  contentType: 'application/json',
  body: '{"ok":false}',
};

function isOpenList(url: URL): boolean {
  return url.pathname === '/api/orders' && url.searchParams.get('view') === 'open';
}

function overview(page: Page): Locator {
  return page.locator('main.overview');
}

function lane(page: Page, title: string): Locator {
  return overview(page).getByRole('region', { name: new RegExp(`^${title}\\b`) });
}

function row(page: Page, laneTitle: string, text: string): Locator {
  return lane(page, laneTitle).getByRole('listitem').filter({ hasText: text });
}

function toast(page: Page): Locator {
  return page.locator('.toast-region');
}

// Die eine Ansage-Region eines offenen Dialogs, die gerade spricht (leer stehen dort auch die für klingelnde
// Bestellungen); der sichtbare Grund (`.blocked`) spricht nicht selbst.
function saidIn(dialog: Locator): Locator {
  return dialog.locator('.visually-hidden[role="status"]').filter({ hasText: /\S/ });
}

function visibleReason(dialog: Locator): Locator {
  return dialog.locator('.blocked');
}

function offlineStatus(page: Page): Locator {
  return page.getByRole('banner').getByText(/^Offline$/);
}

function degradedStatus(page: Page): Locator {
  return page.getByRole('banner').getByText(/^Störung$/);
}

// Zählt, was die Seite an Befehlen hinausschickt (auch abgebrochene Anfragen).
function countCommands(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/api\/orders\/[^/]+\//.test(request.url())) count += 1;
  });
  return () => count;
}

async function expectLocked(button: Locator, description: string): Promise<void> {
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).not.toHaveAttribute('disabled');
  await expect(button).toHaveAccessibleDescription(description);
}

async function expectUsable(button: Locator): Promise<void> {
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  await expect(button).not.toHaveAttribute('aria-describedby');
}

async function goOffline(context: BrowserContext, page: Page): Promise<void> {
  await context.setOffline(true);
  await expect(offlineStatus(page)).toBeVisible();
}

async function comeBack(context: BrowserContext, page: Page): Promise<void> {
  await context.setOffline(false);
  await expect(offlineStatus(page)).toHaveCount(0);
}

async function goDegraded(page: Page): Promise<void> {
  await page.route(isOpenList, (route) => route.fulfill(SERVICE_UNAVAILABLE));
  await page.route('**/api/health', (route) => route.fulfill(SERVICE_UNAVAILABLE));
  await overview(page).getByRole('button', { name: 'Neu laden' }).click();
  await expect(degradedStatus(page)).toBeVisible();
}

async function recoverFromDegraded(page: Page): Promise<void> {
  await page.unroute(isOpenList);
  await page.unroute('**/api/health');
  // Rückkehr in den Tab macht eine Prüfung fällig, statt auf den Takt zu warten.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(degradedStatus(page)).toHaveCount(0);
}

async function openSheet(page: Page, laneTitle: string, text: string): Promise<Locator> {
  await row(page, laneTitle, text)
    .getByRole('button', { name: /öffnen$/ })
    .click();
  const sheet = page.getByRole('dialog', { name: /^Bestellung / });
  await expect(sheet.getByRole('list', { name: 'Positionen' })).toBeVisible();
  return sheet;
}

let seed: SeedData;

test.describe('Annahme · Übersicht: Befehle bei Ausfall', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`ohne Netz: Knöpfe der Liste gesperrt, der Tipp sagt den Grund, nach der Rückkehr bedienbar, axe ohne Verstöße (${colorScheme})`, async ({
      page,
      context,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      const commands = countCommands(page);

      const deliver = row(page, 'Abholung und Mitnehmen', SEED_PICKUP).getByRole('button', {
        name: /^Abgeholt/,
      });
      const handOver = row(page, 'Abholung und Mitnehmen', SEED_TAKEAWAY).getByRole('button', {
        name: /^Übergeben/,
      });
      const rowAck = row(page, 'Quittieren', SEED_ACK).getByRole('button', {
        name: /^Quittieren/,
      });
      const barAck = overview(page)
        .getByRole('region', { name: 'Jetzt' })
        .getByRole('button', { name: /^Quittieren/ });
      await expectUsable(deliver);

      await goOffline(context, page);

      await expect(overview(page).getByText(LIST_STEP)).toHaveCount(1);
      await expect(overview(page).getByText(LIST_STEP)).toBeVisible();
      for (const button of [deliver, handOver, rowAck, barAck]) {
        await expectLocked(button, LIST_DESCRIPTION);
      }
      // Gesperrt sieht man es auch: Haupt-Aktionen verlieren ihre Farbfläche, wie ein einfacher Knopf.
      const plainButton = await overview(page)
        .getByRole('button', { name: 'Neu laden' })
        .evaluate((element) => getComputedStyle(element).backgroundColor);
      for (const button of [deliver, handOver, rowAck, barAck]) {
        await expect(button).toHaveCSS('background-color', plainButton);
      }
      await expectNoAxeViolations(page);

      await deliver.click({ force: true });
      await expect(toast(page)).toHaveText(OFFLINE_REASON);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await rowAck.click({ force: true });
      await barAck.click({ force: true });
      await expect(toast(page)).toHaveText(OFFLINE_REASON);
      await expectNoAxeViolations(page);
      expect(commands()).toBe(0);

      await comeBack(context, page);

      for (const button of [deliver, handOver, rowAck, barAck]) {
        await expectUsable(button);
      }
      await expect(overview(page).getByText(LIST_STEP)).toHaveCount(0);
      expect(commands()).toBe(0);
    });

    test(`gestörter Server: eigener Grund, Sperre bis zur Rückkehr, axe ohne Verstöße (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      const commands = countCommands(page);
      const deliver = row(page, 'Abholung und Mitnehmen', SEED_PICKUP).getByRole('button', {
        name: /^Abgeholt/,
      });

      await goDegraded(page);

      await expectLocked(deliver, LIST_DESCRIPTION);
      await expect(
        overview(page).getByRole('group', { name: 'Server gestört.' }).getByText(LIST_STEP),
      ).toBeVisible();
      await deliver.click({ force: true });
      await expect(toast(page)).toHaveText(DEGRADED_REASON);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expectNoAxeViolations(page);
      expect(commands()).toBe(0);

      await recoverFromDegraded(page);

      await expectUsable(deliver);
    });

    test(`Blatt: sichtbarer Grund, alle Befehle gesperrt, Schließen geht, axe ohne Verstöße (${colorScheme})`, async ({
      page,
      context,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      const commands = countCommands(page);
      const sheet = await openSheet(page, 'Quittieren', SEED_ACK);

      await goOffline(context, page);

      await expect(visibleReason(sheet).getByText(OFFLINE_REASON)).toBeVisible();
      for (const name of ['Quittieren', 'Nicht zugestellt', 'Stornieren']) {
        const button = sheet.getByRole('button', { name, exact: true });
        await expectLocked(button, OFFLINE_REASON);
        await button.click({ force: true });
      }
      await expect(saidIn(sheet)).toHaveText(OFFLINE_REASON);
      await expect(toast(page)).toHaveText('');
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expectNoAxeViolations(page);
      expect(commands()).toBe(0);

      await sheet.getByRole('button', { name: 'Schließen' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });

    test(`Rückfrage und Grund-Blatt bleiben offen, der bestätigende Knopf ist gesperrt, axe ohne Verstöße (${colorScheme})`, async ({
      page,
      context,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      const commands = countCommands(page);

      await row(page, 'Abholung und Mitnehmen', SEED_PICKUP)
        .getByRole('button', { name: /^Abgeholt/ })
        .click();
      const confirm = page.getByRole('alertdialog');
      await goOffline(context, page);
      await expect(visibleReason(confirm).getByText(OFFLINE_REASON)).toBeVisible();
      const yes = confirm.getByRole('button', { name: 'Ja, abgeholt' });
      await expectLocked(yes, OFFLINE_REASON);
      await expect(saidIn(confirm)).toHaveText(OFFLINE_REASON);
      await yes.click({ force: true });
      await expect(saidIn(confirm)).toHaveText(OFFLINE_REASON);
      await expect(toast(page)).toHaveText('');
      await expect(confirm).toBeVisible();
      await expectNoAxeViolations(page);
      await confirm.getByRole('button', { name: 'Abbrechen' }).click();
      await expect(confirm).toHaveCount(0);
      await comeBack(context, page);

      const sheet = await openSheet(page, 'Abholung und Mitnehmen', SEED_PICKUP);
      await sheet.getByRole('button', { name: 'Stornieren' }).click();
      const end = page.getByRole('dialog', { name: /stornieren$/ });
      await end.getByRole('group', { name: 'Grund' }).getByRole('button').first().click();
      await goOffline(context, page);
      const endConfirm = end.getByRole('button', { name: 'Stornieren', exact: true });
      await expectLocked(endConfirm, OFFLINE_REASON);
      await expect(visibleReason(end).getByText(OFFLINE_REASON)).toBeVisible();
      await expect(saidIn(end)).toHaveText(OFFLINE_REASON);
      await endConfirm.click({ force: true });
      await expect(toast(page)).toHaveText('');
      await expectNoAxeViolations(page);
      await end.getByRole('button', { name: 'Zurück' }).click();
      await expect(end).toHaveCount(0);
      expect(commands()).toBe(0);
    });
  }

  test('offline: Zeile öffnen, Schließen und „Heute“ bleiben; ohne Netz nennt das Blatt die fehlende Verbindung', async ({
    page,
    context,
  }) => {
    await signIn(page, seed);
    await goOffline(context, page);

    await row(page, 'Abholung und Mitnehmen', SEED_PICKUP)
      .getByRole('button', { name: /öffnen$/ })
      .click();
    const sheet = page.getByRole('dialog', { name: /^Bestellung / });
    await expect(sheet.getByRole('heading', { name: 'Keine Verbindung.' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Schließen' }).click();
    await expect(sheet).toHaveCount(0);

    await page
      .getByRole('navigation', { name: 'Ansichten' })
      .getByRole('link', { name: 'Heute' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeVisible();
  });

  test('Blatt ohne Netz geöffnet: nach der Rückkehr lädt „Erneut versuchen“ das Detail', async ({
    page,
    context,
  }) => {
    await signIn(page, seed);
    await goOffline(context, page);
    await row(page, 'Abholung und Mitnehmen', SEED_PICKUP)
      .getByRole('button', { name: /öffnen$/ })
      .click();
    const sheet = page.getByRole('dialog', { name: /^Bestellung / });
    await expect(sheet.getByRole('heading', { name: 'Keine Verbindung.' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0);

    await comeBack(context, page);

    await sheet.getByRole('button', { name: 'Erneut versuchen' }).click();
    await expect(sheet.getByRole('list', { name: 'Positionen' })).toBeVisible();
  });

  test('Toast mit dem Grund verschwindet mit der Rückkehr, nicht erst nach seiner Zeit', async ({
    page,
    context,
  }) => {
    await signIn(page, seed);
    await goOffline(context, page);
    await overview(page)
      .getByRole('region', { name: 'Jetzt' })
      .getByRole('button', { name: /^Quittieren/ })
      .click({ force: true });
    await expect(toast(page)).toHaveText(OFFLINE_REASON);

    await comeBack(context, page);

    await expect(toast(page)).toHaveText('', { timeout: 2000 });
  });

  test('Tastatur: der gesperrte Knopf bleibt fokussierbar, Enter sagt den Grund', async ({
    page,
    context,
  }) => {
    await signIn(page, seed);
    const commands = countCommands(page);
    const deliver = row(page, 'Abholung und Mitnehmen', SEED_PICKUP).getByRole('button', {
      name: /^Abgeholt/,
    });
    await deliver.focus();

    await goOffline(context, page);

    await expect(deliver).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(toast(page)).toHaveText(OFFLINE_REASON);
    await expect(deliver).toBeFocused();
    expect(commands()).toBe(0);
  });

  test('Kontrastdesign: gesperrte Knöpfe in der Systemfarbe für Gesperrtes', async ({
    page,
    context,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    const sheet = await openSheet(page, 'Abholung und Mitnehmen', SEED_PICKUP);
    await goOffline(context, page);

    const gray = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'GrayText';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    for (const name of ['Abgeholt', 'Nie abgeholt', 'Stornieren']) {
      await expect(sheet.getByRole('button', { name, exact: true })).toHaveCSS('color', gray);
    }
  });

  test('Befehl schon unterwegs: die bestehende Fehlermeldung bleibt, daneben der Grund', async ({
    page,
    context,
  }) => {
    await signIn(page, seed);
    let releaseAdvance: () => void = () => undefined;
    const advanceReleased = new Promise<void>((resolve) => {
      releaseAdvance = resolve;
    });
    await page.route('**/api/orders/*/advance', async (route) => {
      await advanceReleased;
      await route.abort('internetdisconnected');
    });

    await row(page, 'Abholung und Mitnehmen', SEED_PICKUP)
      .getByRole('button', { name: /^Abgeholt/ })
      .click();
    const confirm = page.getByRole('alertdialog');
    const advanceSent = page.waitForRequest('**/api/orders/*/advance');
    await confirm.getByRole('button', { name: 'Ja, abgeholt' }).click();
    await advanceSent;

    await goOffline(context, page);
    releaseAdvance();

    await expect(confirm.getByRole('alert')).toContainText('Keine Verbindung. Unklar, ob');
    await expect(visibleReason(confirm).getByText(OFFLINE_REASON)).toBeVisible();
    await page.unroute('**/api/orders/*/advance');
  });

  // Ändert den Seed; steht deshalb zuletzt.
  test('Rückfrage über die Rückkehr hinweg: erst der neue Tipp sendet, und zwar genau einmal', async ({
    page,
    context,
  }) => {
    await signIn(page, seed);
    const commands = countCommands(page);
    await row(page, 'Abholung und Mitnehmen', SEED_PICKUP)
      .getByRole('button', { name: /^Abgeholt/ })
      .click();
    const confirm = page.getByRole('alertdialog');
    const yes = confirm.getByRole('button', { name: 'Ja, abgeholt' });

    await goOffline(context, page);
    await expectLocked(yes, OFFLINE_REASON);
    await yes.click({ force: true });
    await comeBack(context, page);

    await expect(confirm).toBeVisible();
    await expectUsable(yes);
    await expect(visibleReason(confirm).getByText(OFFLINE_REASON)).toHaveCount(0);
    expect(commands()).toBe(0);

    await yes.click();

    await expect(confirm).toHaveCount(0);
    await expect(row(page, 'Abholung und Mitnehmen', SEED_PICKUP)).toHaveCount(0);
    expect(commands()).toBe(1);
  });
});
