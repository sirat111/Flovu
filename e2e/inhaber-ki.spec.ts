import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Schalter der KI-Annahme im echten Browser gegen den echten Server (FA-13, Prototyp inhaber-ki, nur An/Aus): Der
// Inhaber schaltet auf der Seite „KI und Annahmestopp“ ein, der Eintrag steht im Protokoll; die Annahme sieht den
// Zustand im Kopf und schaltet ihn dort aus. Ohne Einstellung ist die KI aus. Ob „KI an“ oder „KI an, aber
// geschlossen“ erscheint, hängt an der Uhrzeit und den Öffnungszeiten der Testdaten; geprüft wird deshalb nur der
// Anfang. Dazu axe hell und dunkel und kein waagerechter Überlauf, auf der Inhaber-Seite und in der Annahme mit offener
// Wahl; für den längsten Kopf („KI an · geschlossen“ und „Offline“) liefert der Test den Stand selbst. Testdaten aus
// `pnpm seed`. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const PILOT_TABLET = { width: 1138, height: 712 };

interface Person {
  readonly name: string;
  readonly pin: string;
}

interface Seed {
  readonly link: string;
  readonly owner: Person;
  readonly counter: Person;
}

function seedAndRead(): Seed {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trim());
  const link = lines.find((line) => line.startsWith('/einladung#t='));
  if (link === undefined) throw new Error('Einrichtungs-Link nicht in der Seed-Ausgabe gefunden');
  const person = (role: 'owner' | 'annahme'): Person => {
    for (const line of lines) {
      const match = new RegExp(`^(.*\\S)\\s{2,}${role}\\s+PIN\\s+(\\d{4,6})$`).exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined) {
        return { name: match[1], pin: match[2] };
      }
    }
    throw new Error(`keine Person mit Rolle ${role} in der Seed-Ausgabe`);
  };
  return { link, owner: person('owner'), counter: person('annahme') };
}

function personTile(page: Page, name: string): Locator {
  return page.getByRole('button', { name: new RegExp(name.replace(/[()+]/g, '\\$&')) });
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const transitions = document.getAnimations().filter((item) => item instanceof CSSTransition);
    await Promise.allSettled(transitions.map((item) => item.finished));
  });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

async function tapDigits(page: Page, pin: string): Promise<void> {
  const keys = page.getByRole('group', { name: 'Ziffernfeld' });
  for (const digit of pin) await keys.getByRole('button', { name: digit, exact: true }).click();
}

async function setUpDevice(page: Page, seed: Seed): Promise<void> {
  await page.goto(seed.link);
  await expect(page.getByRole('heading', { name: 'Wähle deine PIN' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByRole('heading', { name: 'PIN noch einmal' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

async function signIn(page: Page, area: 'Inhaber' | 'Annahme', person: Person): Promise<void> {
  await page.getByRole('button', { name: new RegExp(`^${area}`) }).click();
  await personTile(page, person.name).click();
  await tapDigits(page, person.pin);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

async function openAiPage(page: Page, seed: Seed): Promise<void> {
  await signIn(page, 'Inhaber', { name: seed.owner.name, pin: NEW_PIN });
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^KI und Annahmestopp/ })
    .click();
  await expect(page.getByRole('heading', { name: 'KI und Annahmestopp', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/inhaber\/ki$/);
}

function headerFits(page: Page): Promise<boolean> {
  return page.getByRole('banner').evaluate((header) => header.scrollWidth <= header.clientWidth);
}

async function expectTapTarget(target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  expect(box?.height ?? 0, `Höhe ${label}`).toBeGreaterThanOrEqual(52);
  expect(box?.width ?? 0, `Breite ${label}`).toBeGreaterThanOrEqual(52);
}

function aiChoice(page: Page, name: 'An' | 'Aus'): Locator {
  return page
    .getByRole('group', { name: 'KI-Annahme' })
    .getByRole('button', { name: new RegExp(`^${name} `) });
}

test.describe('KI-Annahme an und aus', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('Inhaber schaltet ein, das Protokoll nennt es, die Annahme sieht es und schaltet aus', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT_TABLET);
    await setUpDevice(page, seed);
    await openAiPage(page, seed);

    await expect(page.getByRole('region', { name: 'KI aus' })).toBeVisible();
    await expect(aiChoice(page, 'Aus')).toHaveAttribute('aria-pressed', 'true');

    await aiChoice(page, 'An').click();
    await expect(page.getByRole('region', { name: /^KI an/ })).toBeVisible();
    await expect(aiChoice(page, 'An')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'KI-Annahme' }).getByRole('status')).toHaveText(
      /^Umgeschaltet: KI an/,
    );

    await page.getByRole('link', { name: 'Übersicht' }).first().click();
    await page
      .getByRole('region', { name: 'Einstellen' })
      .getByRole('link', { name: /^Protokoll/ })
      .click();
    await expect(page.getByText('KI-Annahme eingeschaltet')).toBeVisible();

    await page.getByRole('button', { name: /Zur Bereichswahl/ }).click();
    await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
    await signIn(page, 'Annahme', seed.counter);
    const chip = page.getByRole('banner').getByRole('button', { name: /^KI-Annahme: KI an/ });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('aria-expanded', 'false');

    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await expectNoAxeViolations(page);
    await aiChoice(page, 'Aus').click();
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'KI-Annahme: KI aus' }),
    ).toBeVisible();
    await expect(aiChoice(page, 'Aus')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('region', { name: 'KI-Annahme' })).toHaveCount(0);
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'KI-Annahme: KI aus' }),
    ).toBeFocused();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Seite „KI und Annahmestopp“: axe ohne Verstöße, kein Überlauf, Tippziele (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      await setUpDevice(page, seed);
      await openAiPage(page, seed);
      await expect(page.getByRole('region', { name: 'KI aus' })).toBeVisible();
      await expectNoAxeViolations(page);
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(() => noHScroll(page), { message: `KI ${width} px` }).toBe(true);
      }

      await page.setViewportSize({ width: 360, height: 740 });
      for (const name of ['An', 'Aus'] as const) {
        const box = await aiChoice(page, name).boundingBox();
        expect(box?.height ?? 0, `Höhe „${name}“`).toBeGreaterThanOrEqual(52);
      }
    });
  }

  test('Annahme: Wahl offen mit längstem Kopf, axe hell und dunkel, kein Überlauf, Tippziele', async ({
    page,
  }) => {
    // Eingeschaltet, aber geschlossen bis morgen: der längste Status im Kopf.
    const closed = {
      decision: 'closed',
      switched_on: true,
      opening: {
        outcome: 'closed',
        next_step: 'inform_closed',
        reopens_at: new Date(Date.now() + 86_400_000).toISOString(),
        timezone: 'Europe/Berlin',
      },
    };
    await page.route('**/api/ai-intake', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { state: closed, server_time: new Date().toISOString() } })
        : route.continue(),
    );
    await page.setViewportSize(PILOT_TABLET);
    await setUpDevice(page, seed);
    await signIn(page, 'Annahme', seed.counter);
    const chip = page
      .getByRole('banner')
      .getByRole('button', { name: 'KI-Annahme: KI an · geschlossen' });
    await expect(chip).toBeVisible();
    await page.context().setOffline(true);
    await expect(page.getByRole('banner').getByText('Offline', { exact: true })).toBeVisible();

    await chip.click();
    await expect(page.getByRole('region', { name: 'KI-Annahme' })).toBeVisible();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectNoAxeViolations(page);
    }

    for (const width of [1138, 800, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => noHScroll(page), { message: `Seite ${width} px` }).toBe(true);
      await expect.poll(() => headerFits(page), { message: `Kopf ${width} px` }).toBe(true);
      await expectTapTarget(chip, `Status ${width} px`);
      await expectTapTarget(
        page.getByRole('region', { name: 'KI-Annahme' }).getByRole('button', { name: 'Schließen' }),
        `„Schließen“ ${width} px`,
      );
    }
    await page.context().setOffline(false);
  });
});
