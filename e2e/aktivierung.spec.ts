import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// ADR 0050: Einstieg eines neuen Geräts im echten Browser gegen den echten Server. Link aus der Seed-Ausgabe,
// PIN setzen, Bereichswahl, beide Bereiche, Logo-Weg. axe je Zustand hell und dunkel; der Token steht in keiner
// Adresse und keiner Konsole. Keine festen Wartezeiten. Alle Daten erfunden.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const LOGO = /Zur Bereichswahl/;

interface Seed {
  readonly link: string;
  readonly token: string;
  readonly counter: { readonly name: string; readonly pin: string };
  readonly owner: { readonly name: string };
}

function seedAndRead(): Seed {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trim());
  const link = lines.find((line) => line.startsWith('/einladung#t='));
  if (link === undefined) throw new Error('Einrichtungs-Link nicht in der Seed-Ausgabe gefunden');
  const person = (role: 'owner' | 'annahme') => {
    for (const line of lines) {
      const match = new RegExp(`^(.*\\S)\\s{2,}${role}\\s+PIN\\s+(\\d{4,6})$`).exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined) {
        return { name: match[1], pin: match[2] };
      }
    }
    throw new Error(`keine Person mit Rolle ${role} in der Seed-Ausgabe`);
  };
  return {
    link,
    token: link.slice('/einladung#t='.length),
    counter: person('annahme'),
    owner: person('owner'),
  };
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function tapDigits(page: Page, pin: string): Promise<void> {
  const keys = page.getByRole('group', { name: 'Ziffernfeld' });
  for (const digit of pin) await keys.getByRole('button', { name: digit, exact: true }).click();
}

function tile(page: Page, person: string) {
  return page.getByRole('button', { name: new RegExp(person.replace(/[()]/g, '\\$&')) });
}

async function setNewPin(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Wähle deine PIN' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByRole('heading', { name: 'PIN noch einmal' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Einrichten' }).click();
}

async function expectChoice(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

async function signInAs(page: Page, name: string, pin: string): Promise<void> {
  await tile(page, name).click();
  await expect(page.getByRole('heading', { name: /PIN für/ })).toBeVisible();
  await tapDigits(page, pin);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
  expect(fits, 'kein waagerechtes Scrollen').toBe(true);
}

let seed: Seed;

test.describe.configure({ mode: 'serial' });

test.describe('Restaurant einrichten', () => {
  test.beforeEach(() => {
    seed = seedAndRead();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Link, PIN, Wahl, Annahme, Logo zurück (axe, ${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const urls: string[] = [];
      const consoleTexts: string[] = [];
      page.on('request', (request) => urls.push(request.url()));
      page.on('console', (message) => consoleTexts.push(message.text()));

      await page.goto(seed.link);
      await expect(page.getByRole('heading', { name: 'Dein Restaurant einrichten' })).toBeVisible();
      await expect.poll(() => new URL(page.url()).hash).toBe('');
      expect(page.url()).not.toContain(seed.token);
      await expectNoAxeViolations(page); // Schritt 1

      await tapDigits(page, NEW_PIN);
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expect(page.getByRole('heading', { name: 'PIN noch einmal' })).toBeVisible();
      await expectNoAxeViolations(page); // Schritt 2
      await tapDigits(page, '1111');
      await page.getByRole('button', { name: 'Einrichten' }).click();
      await expect(page.getByText('Die PINs stimmen nicht überein.').first()).toBeVisible();
      await expectNoAxeViolations(page); // ungleich

      await setNewPin(page);
      await expectChoice(page);
      await expect(page.getByText('Dein Restaurant ist eingerichtet.')).toBeVisible();
      expect(new URL(page.url()).pathname).toBe('/');
      await expectNoAxeViolations(page); // Wahl

      await page.getByRole('button', { name: /^Annahme/ }).click();
      await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/ })).toBeVisible();
      await signInAs(page, seed.counter.name, seed.counter.pin);
      await expect(page.getByRole('group', { name: 'Neue Bestellung' })).toBeVisible();

      await page.getByRole('button', { name: LOGO }).click();
      await expectChoice(page);
      await expect(page.getByRole('button', { name: /^Annahme/ })).toContainText(
        `${seed.counter.name} ist angemeldet`,
      );
      await expectNoAxeViolations(page); // Wahl mit Sitzung
      await page.getByRole('button', { name: /^Annahme/ }).click();
      await expect(page.getByRole('group', { name: 'Neue Bestellung' })).toBeVisible();

      for (const url of urls) {
        expect(url).not.toContain(seed.token);
        expect(url).not.toContain(NEW_PIN);
      }
      expect(consoleTexts.join('\n')).not.toContain(seed.token);
    });
  }

  test('ohne Link: nur der Hinweis, kein Eingabefeld (axe hell und dunkel)', async ({ page }) => {
    await page.goto('/einladung');
    await expect(page.getByRole('heading', { name: 'Du brauchst einen Link.' })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Zur Bereichswahl' })).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectNoAxeViolations(page);
  });

  test('Link schon benutzt: generisch; ein eingerichtetes Gerät kommt zur Wahl (axe)', async ({
    page,
    browser,
  }) => {
    await page.goto(seed.link);
    await setNewPin(page);
    await expectChoice(page);
    const origin = new URL(page.url()).origin;

    await page.goto('about:blank');
    await page.goto(seed.link);
    await setNewPin(page);
    await expect(page.getByRole('heading', { name: 'Dieser Link geht nicht.' })).toBeVisible();
    await expect(page.getByText('Bitte flovu um einen neuen Link.')).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole('button', { name: 'Zur Bereichswahl' }).click();
    await expectChoice(page);

    // Ein anderes, nicht eingerichtetes Gerät hat keinen Weg weiter und erfährt keinen Grund.
    const other = await browser.newContext({ baseURL: origin });
    const otherPage = await other.newPage();
    await otherPage.goto(seed.link);
    await setNewPin(otherPage);
    await expect(otherPage.getByRole('heading', { name: 'Dieser Link geht nicht.' })).toBeVisible();
    await expect(otherPage.getByRole('button', { name: 'Zur Bereichswahl' })).toHaveCount(0);
    await other.close();
  });

  test('passt bei 1280, 800, 390, 360 und 320 px, Kacheln mit großen Tippzielen', async ({
    page,
  }) => {
    await page.goto(seed.link);
    for (const width of [1280, 800, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await expect(page.getByRole('heading', { name: 'Wähle deine PIN' })).toBeVisible();
      await expectNoSidewaysScroll(page);
    }
    await setNewPin(page);
    await expectChoice(page);
    for (const width of [1280, 800, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await expectNoSidewaysScroll(page);
      const box = await page.getByRole('button', { name: /^Inhaber/ }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(64);
    }
  });
});

test.describe('Bereichswahl im Kontrastmodus', () => {
  test.beforeEach(() => {
    seed = seedAndRead();
  });

  // Dort fallen Flächen weg: Ohne eigenen Rand wäre die Kachel nur noch Text ohne erkennbare Schaltfläche.
  test('Kacheln behalten ihren Rand, gesperrte stehen in der Systemfarbe für Gesperrtes', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto(seed.link);
    await setNewPin(page);
    await expectChoice(page);

    const tile = page.getByRole('button', { name: /^Inhaber/ });
    const borderWidth = () =>
      tile.evaluate((element) => Number.parseFloat(getComputedStyle(element).borderTopWidth));
    expect(await borderWidth()).toBeGreaterThan(0);

    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(tile).toHaveAttribute('aria-disabled', 'true');

    const colors = await tile.evaluate((element) => {
      const probe = document.createElement('span');
      probe.style.color = 'GrayText';
      document.body.append(probe);
      const gray = getComputedStyle(probe).color;
      probe.remove();
      const detail = element.querySelector('.choice__text span');
      return {
        gray,
        tile: getComputedStyle(element).color,
        detail: detail === null ? '' : getComputedStyle(detail).color,
      };
    });
    expect(colors.tile).toBe(colors.gray);
    expect(colors.detail).toBe(colors.gray);
    expect(await borderWidth()).toBeGreaterThan(0);
    await page.context().setOffline(false);
  });
});

test.describe('Inhaberbereich', () => {
  test.beforeEach(() => {
    seed = seedAndRead();
  });

  async function deviceSetUp(page: Page): Promise<void> {
    await page.goto(seed.link);
    await setNewPin(page);
    await expectChoice(page);
  }

  async function sessionStatus(page: Page): Promise<number> {
    return page.evaluate(async () => (await fetch('/api/session')).status);
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`nur Inhaber-Personen, PIN, Bereich, Logo meldet ab (axe, ${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await deviceSetUp(page);
      await page.getByRole('button', { name: /^Inhaber/ }).click();
      await expect(page.getByRole('heading', { name: 'Inhaber anmelden' })).toBeVisible();
      await expect(tile(page, seed.owner.name)).toBeVisible();
      await expect(tile(page, seed.counter.name)).toHaveCount(0);
      await expect(page.getByText(/flovu schickt dir einen neuen Link/)).toBeVisible();
      await expectNoAxeViolations(page);

      await signInAs(page, seed.owner.name, NEW_PIN);
      await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
      expect(new URL(page.url()).pathname).toBe('/inhaber');
      await expectNoAxeViolations(page);

      await page.reload();
      await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();

      await page.getByRole('button', { name: LOGO }).click();
      await expectChoice(page);
      await expect(page.getByText(`${seed.owner.name} abgemeldet.`)).toBeVisible();
      expect(new URL(page.url()).pathname).toBe('/');
      expect(await sessionStatus(page)).toBe(401);
      await expectNoAxeViolations(page);
    });
  }

  test('eine offene Eingabe übersteht Annahme, Logo, Inhaber, Logo, Wahl, Annahme', async ({
    page,
  }) => {
    await deviceSetUp(page);
    await page.getByRole('button', { name: /^Annahme/ }).click();
    await signInAs(page, seed.counter.name, seed.counter.pin);
    const group = page.getByRole('group', { name: 'Neue Bestellung' });
    await group.getByRole('button', { name: /Abholung/ }).click();
    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 777');

    await page.getByRole('button', { name: LOGO }).click();
    await expectChoice(page);
    await expect(page.getByText('1 offene Eingabe bleibt erhalten.')).toBeVisible();

    await page.getByRole('button', { name: /^Inhaber/ }).click();
    await expect(page.getByText(`${seed.counter.name} ist angemeldet seit`)).toBeVisible();
    await signInAs(page, seed.owner.name, NEW_PIN);
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();

    await page.getByRole('button', { name: LOGO }).click();
    await expectChoice(page);
    await expect(page.getByText('1 offene Eingabe bleibt erhalten.')).toBeVisible();

    await page.getByRole('button', { name: /^Annahme/ }).click();
    await signInAs(page, seed.counter.name, seed.counter.pin);
    await page.getByRole('button', { name: 'Offene Eingabe' }).click();
    await expect(page.getByRole('textbox', { name: /^Rufnummer/ })).toHaveValue('+49 30 23125 777');
  });

  test('Zurück-Geste wirkt wie das Logo: abgemeldet, Wahl, Adresse stimmt, auch nach dem Neuladen', async ({
    page,
  }) => {
    await deviceSetUp(page);
    await page.getByRole('button', { name: /^Inhaber/ }).click();
    await signInAs(page, seed.owner.name, NEW_PIN);
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();

    await page.goBack();

    await expectChoice(page);
    await expect(page.getByText(`${seed.owner.name} abgemeldet.`)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');
    expect(await sessionStatus(page)).toBe(401);
  });

  test('die Adresse allein öffnet den Bereich nicht: Inhaber an der Annahme bleibt dort', async ({
    page,
  }) => {
    await deviceSetUp(page);
    await page.getByRole('button', { name: /^Annahme/ }).click();
    await signInAs(page, seed.owner.name, NEW_PIN);
    await expect(page.getByRole('group', { name: 'Neue Bestellung' })).toBeVisible();

    await page.goto('/inhaber');

    await expect(page.getByRole('group', { name: 'Neue Bestellung' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('der Server sagt nein: Zugang verweigert, keine Sitzung bleibt (axe)', async ({ page }) => {
    await deviceSetUp(page);
    // Veraltete Liste: im Client steht die Aushilfe als Inhaber, die Rolle kommt aber vom Server.
    await page.route('**/api/auth/people', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        people: { display_name: string; role: string }[];
      };
      await route.fulfill({
        response,
        json: {
          people: body.people.map((person) =>
            person.display_name === seed.counter.name ? { ...person, role: 'owner' } : person,
          ),
        },
      });
    });
    await page.getByRole('button', { name: /^Inhaber/ }).click();
    await signInAs(page, seed.counter.name, seed.counter.pin);

    await expectChoice(page);
    await expect(page.getByText('Zugang verweigert.')).toBeVisible();
    expect(await sessionStatus(page)).toBe(401);
    await expectNoAxeViolations(page);
  });

  test('nachgeladener Inhalt fehlt: Fehler mit „Erneut versuchen“, Logo bleibt', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ baseURL: baseURL ?? '', serviceWorkers: 'block' });
    const page = await context.newPage();
    await deviceSetUp(page);
    await page.route('**/assets/OwnerPages*', (route) => route.abort());
    await page.getByRole('button', { name: /^Inhaber/ }).click();
    await signInAs(page, seed.owner.name, NEW_PIN);

    await expect(
      page.getByRole('heading', { name: 'Der Inhaberbereich lädt gerade nicht.' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: LOGO })).toBeVisible();
    await expectNoAxeViolations(page);

    await page.unroute('**/assets/OwnerPages*');
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
    await context.close();
  });
});

test.describe('Logo auf „Neue Bestellung“', () => {
  test.beforeEach(() => {
    seed = seedAndRead();
  });

  for (const width of [1280, 390, 360, 320]) {
    test(`führt bei ${width} px zur Wahl und zurück zur Eingabe, Tippziel mindestens 44 px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(seed.link);
      await setNewPin(page);
      await expectChoice(page);
      await page.getByRole('button', { name: /^Annahme/ }).click();
      await signInAs(page, seed.counter.name, seed.counter.pin);
      const group = page.getByRole('group', { name: 'Neue Bestellung' });
      await group.getByRole('button', { name: /Abholung/ }).click();
      await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 778');
      await page.keyboard.press('Tab');
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });

      const logo = page.getByRole('button', { name: LOGO });
      await expect(logo).toBeVisible();
      const box = await logo.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      await expectNoSidewaysScroll(page);

      await logo.click();
      await expectChoice(page);
      await page.getByRole('button', { name: /^Annahme/ }).click();
      await expect(page.getByRole('textbox', { name: /^Rufnummer/ })).toHaveValue(
        '+49 30 23125 778',
      );
    });
  }
});
