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

// Heute und Übersicht auf einen Blick, im echten Browser gegen den echten Server: Die Zeile über der
// Tabelle wird nicht geschnitten, Filter und Bestellart tragen Symbole, das Blatt auf „Heute“ zeigt den
// Verlauf oben und bei Ausfall keinen folgenlosen Knopf, die Spalten stehen wie im Prototyp (auch für die
// Tastatur), der Leerzustand erscheint nur, wenn nichts da ist, das Grund-Blatt nennt die Bestellung.
//
// „Nicht geschnitten“ wird am Bild geprüft: Dieselbe Zeile wird einmal normal und einmal ohne jedes
// Abschneiden im Dokument fotografiert; beide Bilder müssen gleich sein. Das erkennt auch runde Ecken eines
// Vorfahren, die `getBoundingClientRect` nicht sieht.
//
// Diese Datei ändert keine Bestellung. Keine festen Wartezeiten. Der Service Worker ist gesperrt: er soll
// `page.route` nicht umgehen. Namen und Rufnummern erfunden.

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
  if (codeLine === undefined) throw new Error('Geräte-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');
  return { deviceCode: codeLine.trim(), ...person };
}

// Sitzung des ersten Anmeldens dieser Datei. Jedes neue Anmelden liefe in die Anmelde-Drossel des Servers
// (ADR 0036), um die es hier nicht geht.
let sessionCookies: Cookie[] | undefined;

async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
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

async function openOverview(page: Page, data: SeedData): Promise<void> {
  await signIn(page, data);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

async function openToday(page: Page, data: SeedData): Promise<void> {
  await signIn(page, data);
  await page.goto('/heute');
  await expect(page.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

const SIZES = [
  { width: 1280, height: 800 },
  { width: 800, height: 1100 },
  { width: 360, height: 740 },
] as const;
const COLOR_SCHEMES = ['light', 'dark'] as const;

// --target-min aus tokens.css.
const TARGET_MIN = 52;

const OPEN_VOICE_DELIVERY = 'Familie Muster (erfunden)';
const OPEN_PICKUP = 'Abholung Beispiel (erfunden)';
const DELIVERED = 'Büro Testfirma (erfunden)';

// Die Zeile ohne Bewegung und mit dem Lesebereich im Bild fotografieren.
async function photo(locator: Locator): Promise<Buffer> {
  await locator.scrollIntoViewIfNeeded();
  return locator.screenshot({ animations: 'disabled', caret: 'hide' });
}

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Heute und Übersicht auf einen Blick', () => {
  let seed: SeedData;

  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test.describe('Heute: die Zeile über der Tabelle', () => {
    for (const size of SIZES) {
      for (const colorScheme of COLOR_SCHEMES) {
        test(`${size.width} px, ${colorScheme}: vollständig lesbar, kein Zeichen geschnitten`, async ({
          page,
        }) => {
          await page.setViewportSize(size);
          await page.emulateMedia({ colorScheme });
          await openToday(page, seed);

          const caption = page.getByRole('table').locator('caption');
          await expect(caption).toHaveText(/^\d+ Bestellungen, neueste zuerst$/);

          // Nicht außerhalb der Fläche.
          const box = await caption.boundingBox();
          expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
          expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(size.width);
          const fits = await caption.evaluate((el) => el.scrollWidth <= el.clientWidth);
          expect(fits, 'die Zeile ragt nicht aus ihrem Kasten').toBe(true);

          // Nicht geschnitten: gleiches Bild mit und ohne jedes Abschneiden im Dokument.
          const shown = await photo(caption);
          // Über das Stil-Objekt: die Inhaltsrichtlinie der App sperrt eingefügtes CSS.
          await caption.evaluate((el) => {
            for (let node: Element | null = el; node !== null; node = node.parentElement) {
              if (!(node instanceof HTMLElement)) continue;
              node.style.setProperty('overflow', 'visible', 'important');
              node.style.setProperty('clip-path', 'none', 'important');
            }
          });
          const unclipped = await photo(caption);
          expect(shown.equals(unclipped), 'die Zeile sieht ohne Abschneiden anders aus').toBe(true);
        });
      }
    }
  });

  test.describe('Heute: Symbole an Filtern und Bestellart', () => {
    for (const size of SIZES) {
      for (const colorScheme of COLOR_SCHEMES) {
        test(`${size.width} px, ${colorScheme}: Symbol und Wort, Tippziele, kein Überlauf, axe`, async ({
          page,
        }) => {
          await page.setViewportSize(size);
          await page.emulateMedia({ colorScheme });
          await openToday(page, seed);

          const buttons = page.locator('.day__filters .btn, .day__types .btn');
          const count = await buttons.count();
          expect(count).toBe(9);
          for (let index = 0; index < count; index += 1) {
            const button = buttons.nth(index);
            await expect(button.locator('svg')).toHaveCount(1);
            await expect(button.locator('svg')).toBeVisible();
            const box = await button.boundingBox();
            expect(box?.height ?? 0).toBeGreaterThanOrEqual(TARGET_MIN);
            const wordFits = await button.evaluate((el) => el.scrollWidth <= el.clientWidth);
            expect(wordFits, 'das Wort passt in den Knopf').toBe(true);
          }
          expect(await noHScroll(page)).toBe(true);
          await expectNoAxeViolations(page);
        });
      }
    }

    test('360 px: der Hinweis im Suchfeld passt ganz hinein', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      await openToday(page, seed);

      const field = page.getByRole('searchbox', { name: 'Suchen' });
      await expect(field).toHaveAttribute('placeholder', 'Nummer, Name, Straße, Rufnummer');
      const fits = await field.evaluate((el) => {
        if (!(el instanceof HTMLInputElement)) return false;
        const style = getComputedStyle(el);
        const shown = getComputedStyle(el, '::placeholder');
        const context = document.createElement('canvas').getContext('2d');
        if (context === null) return false;
        context.font = `${shown.fontWeight} ${shown.fontSize} ${shown.fontFamily}`;
        // Vom Außenmaß aus gerechnet: Was `clientWidth` bei einem Eingabefeld einschließt, ändert sich zwischen
        // Chromium-Fassungen (mal mit, mal ohne Innenabstand).
        const room =
          el.getBoundingClientRect().width -
          parseFloat(style.borderLeftWidth) -
          parseFloat(style.borderRightWidth) -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight);
        return context.measureText(el.placeholder).width <= room;
      });
      expect(fits).toBe(true);
    });

    for (const colorScheme of COLOR_SCHEMES) {
      test(`Kontrastmodus, ${colorScheme}: die Symbole folgen der Schriftfarbe des Knopfs`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme, forcedColors: 'active' });
        await openToday(page, seed);

        const buttons = page.locator('.day__filters .btn, .day__types .btn');
        const count = await buttons.count();
        for (let index = 0; index < count; index += 1) {
          const same = await buttons.nth(index).evaluate((button) => {
            const icon = button.querySelector('svg');
            if (icon === null) return false;
            return getComputedStyle(icon).stroke === getComputedStyle(button).color;
          });
          expect(same).toBe(true);
        }
      });
    }
  });

  test.describe('Heute: Blatt', () => {
    for (const colorScheme of COLOR_SCHEMES) {
      test(`Verlauf oben, Tastatur und Vorleser in dieser Reihenfolge; axe (${colorScheme})`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.emulateMedia({ colorScheme });
        await openToday(page, seed);

        await page.getByRole('row').filter({ hasText: DELIVERED }).click();
        const dialog = page.getByRole('dialog');
        const history = dialog.getByRole('region', { name: 'Verlauf' });
        await expect(history.getByRole('listitem').first()).toBeVisible();
        const positions = dialog.getByRole('list', { name: 'Positionen' });

        const historyBox = await history.boundingBox();
        const positionsBox = await positions.boundingBox();
        expect(historyBox?.y ?? 0).toBeLessThan(positionsBox?.y ?? 0);
        await expectNoAxeViolations(page);
      });
    }

    async function openedDuringOutage(page: Page, context: BrowserContext): Promise<Locator> {
      await context.setOffline(true);
      await page.getByRole('row').filter({ hasText: DELIVERED }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: 'Keine Verbindung.' })).toBeVisible();
      return dialog;
    }

    for (const colorScheme of COLOR_SCHEMES) {
      test(`offline kein „Erneut versuchen“, zurück online wieder; axe (${colorScheme})`, async ({
        page,
        context,
      }) => {
        await page.emulateMedia({ colorScheme });
        await openToday(page, seed);

        const dialog = await openedDuringOutage(page, context);
        await expect(dialog.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0);
        await expect(dialog).toContainText('Sobald wieder Internet da ist');
        await expectNoAxeViolations(page);

        await context.setOffline(false);
        await expect(dialog.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
        await dialog.getByRole('button', { name: 'Erneut versuchen' }).click();
        await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
      });
    }

    test('nur der Verlauf scheitert bei gestörtem Server: kein Knopf, das Detail bleibt', async ({
      page,
    }) => {
      await openToday(page, seed);
      await page.route('**/api/orders/*/history', (route) =>
        route.fulfill({ status: 503, body: '' }),
      );
      await page.route('**/api/health', (route) => route.fulfill({ status: 503, body: '' }));

      await page.getByRole('row').filter({ hasText: DELIVERED }).click();
      const dialog = page.getByRole('dialog');
      const history = dialog.getByRole('region', { name: 'Verlauf' });
      await expect(history).toContainText('Sobald der Server wieder antwortet');
      await expect(history.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0);
      await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
    });
  });

  test.describe('Übersicht: Spalten', () => {
    const titleOf = (lane: Locator) => lane.locator('h2').innerText();

    test('1280 px: nebeneinander in der Reihenfolge des Prototyps', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openOverview(page, seed);

      const lanes = page.locator('.lanes > .lane');
      await expect(lanes).toHaveCount(3);
      expect(await titleOf(lanes.nth(0))).toBe('Quittieren');
      expect(await titleOf(lanes.nth(1))).toBe('Abholung und Mitnehmen');
      expect(await titleOf(lanes.nth(2))).toBe('Lieferungen');
      const boxes = await Promise.all([0, 1, 2].map((index) => lanes.nth(index).boundingBox()));
      expect(boxes[0]?.x ?? 0).toBeLessThan(boxes[1]?.x ?? 0);
      expect(boxes[1]?.x ?? 0).toBeLessThan(boxes[2]?.x ?? 0);
    });

    test('800 px: zwei Spalten oben, die Lieferungen über die ganze Breite darunter', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 800, height: 1100 });
      await openOverview(page, seed);

      const [ack, counter, deliver] = await Promise.all(
        ['.lane--ack', '.lane--counter', '.lane--deliver'].map((lane) =>
          page.locator(lane).boundingBox(),
        ),
      );
      expect(ack?.y).toBe(counter?.y);
      expect(ack?.x ?? 0).toBeLessThan(counter?.x ?? 0);
      expect(deliver?.y ?? 0).toBeGreaterThan(ack?.y ?? 0);
      expect(deliver?.width ?? 0).toBeGreaterThan((ack?.width ?? 0) + (counter?.width ?? 0));
      expect(await noHScroll(page)).toBe(true);
    });

    test('Tastatur: Tab läuft durch Quittieren, dann Abholung und Mitnehmen, dann Lieferungen', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, seed);
      await openOverview(page, seed);
      // Die letzte Spalte hat Zeilen: Der Seed legt eine quittierte Lieferung ohne Straße an.
      await expect(page.locator('.lane--deliver .row').first()).toBeVisible();

      await page.locator('.lane--ack h2').focus();
      const visited: string[] = [];
      // Jede Zeile hat zwei Knöpfe; der Seed hat weniger als 20 offene Bestellungen.
      for (let step = 0; step < 40; step += 1) {
        await page.keyboard.press('Tab');
        const lane = await page.evaluate(
          () => document.activeElement?.closest('.lane')?.querySelector('h2')?.textContent ?? null,
        );
        if (lane === null) break;
        if (visited.at(-1) !== lane) visited.push(lane);
      }
      expect(visited).toEqual(['Quittieren', 'Abholung und Mitnehmen', 'Lieferungen']);
    });

    test('Zeilen tragen weniger Text; „KI“ nur in „Quittieren“', async ({ page }) => {
      await openOverview(page, seed);

      const lanes = page.locator('.lanes');
      await expect(lanes).not.toContainText('Von Hand');
      await expect(lanes).not.toContainText('Noch nicht quittiert');

      const ack = page.locator('.lane--ack .row').filter({ hasText: OPEN_VOICE_DELIVERY });
      await expect(ack.locator('.row__sub .is-ack')).toHaveText(/KI/);
      await expect(ack.locator('.row__sub')).toContainText(/Eingang \d{2}:\d{2}/);

      const counter = page.locator('.lane--counter .row').filter({ hasText: OPEN_PICKUP });
      await expect(counter.locator('.row__sub')).toContainText(/^Abholung · Eingang \d{2}:\d{2}/);

      await expect(page.locator('.lane--deliver .row__sub')).not.toContainText(['Lieferung']);
    });

    for (const size of SIZES) {
      for (const colorScheme of COLOR_SCHEMES) {
        test(`${size.width} px, ${colorScheme}: kein Überlauf, Symbole im Kopf, axe`, async ({
          page,
        }) => {
          await page.setViewportSize(size);
          await page.emulateMedia({ colorScheme });
          await openOverview(page, seed);

          await expect(page.locator('.lane__head svg')).toHaveCount(3);
          expect(await noHScroll(page)).toBe(true);
          await expectNoAxeViolations(page);
        });
      }
    }
  });

  test.describe('Übersicht: Leerzustand', () => {
    async function emptyDay(page: Page): Promise<void> {
      await page.route(/\/api\/orders\?(.*&)?view=(open|done)/, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            orders: [],
            incomplete: [],
            truncated: false,
            // Nur die offene Liste nennt die Uhr des Servers.
            ...(route.request().url().includes('view=open')
              ? { server_time: new Date().toISOString(), preorder_highlight_minutes: 30 }
              : {}),
          }),
        }),
      );
    }

    for (const size of SIZES) {
      for (const colorScheme of COLOR_SCHEMES) {
        test(`${size.width} px, ${colorScheme}: „Alles im Fluss“ statt leerer Spalten, axe`, async ({
          page,
        }) => {
          await page.setViewportSize(size);
          await page.emulateMedia({ colorScheme });
          await signIn(page, seed);
          await emptyDay(page);
          await page.goto('/');

          await expect(
            page.getByRole('heading', { name: 'Alles im Fluss. Noch keine Bestellung heute.' }),
          ).toBeVisible();
          await expect(page.getByText('Eine Bestellung von Hand beginnt oben.')).toBeVisible();
          await expect(page.getByRole('heading', { name: 'Lieferungen' })).toHaveCount(0);
          await expect(page.getByRole('group', { name: 'Neue Bestellung' })).toBeVisible();
          expect(await noHScroll(page)).toBe(true);
          await expectNoAxeViolations(page);
        });
      }
    }
  });

  test.describe('Übersicht: Grund-Blatt', () => {
    async function openCancel(page: Page, name: string): Promise<Locator> {
      await openOverview(page, seed);
      await page
        .locator('.row')
        .filter({ hasText: name })
        .getByRole('button', { name: /öffnen$/ })
        .click();
      await page.getByRole('dialog').getByRole('button', { name: 'Stornieren' }).click();
      return page.getByRole('dialog', { name: /stornieren$/i });
    }

    for (const colorScheme of COLOR_SCHEMES) {
      test(`Lieferung: Adresse und Summe, kein Name; axe (${colorScheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        const sheet = await openCancel(page, OPEN_VOICE_DELIVERY);

        const line = sheet.locator('.cancel__what');
        await expect(line).toContainText('Lindenweg (erfunden) 7');
        await expect(line).toContainText(/\d+,\d{2}\s€/);
        await expect(line).not.toContainText(OPEN_VOICE_DELIVERY);
        await expectNoAxeViolations(page);
      });
    }

    test('Abholung: Name und Summe', async ({ page }) => {
      const sheet = await openCancel(page, OPEN_PICKUP);

      const line = sheet.locator('.cancel__what');
      await expect(line).toContainText(OPEN_PICKUP);
      await expect(line).toContainText(/\d+,\d{2}\s€/);
    });

    test('360 px: die Zeile bricht um, kein Überlauf', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      const sheet = await openCancel(page, OPEN_VOICE_DELIVERY);

      await expect(sheet.locator('.cancel__what')).toBeVisible();
      expect(await noHScroll(page)).toBe(true);
    });
  });
});
