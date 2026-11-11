import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Zutaten und Ausgleich im echten Browser gegen den echten Server (ADR 0049 Punkt 8, ADR 0050): Der Inhaber legt
// bei der Pizza eine Zutat an und setzt den Ausgleich, die Annahme wählt „ohne …, dafür …“, und die Summe vom
// Server zeigt keinen Aufschlag. Eine Aushilfe kommt nicht hinein, auch nicht direkt über die Route. Testdaten aus
// `pnpm seed`: Pizza Funghi klein 8,50 €, Zwiebeln klein 0,50 €, bei groß 0,80 €. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const DISH = 'Pizza Funghi (erfunden)';
const FUNGHI_SMALL_CENTS = 850;
const ONION = 'Zwiebeln';
const VIEWPORTS = {
  schmal: { width: 320, height: 640 },
  handy: { width: 390, height: 844 },
  tablet: { width: 1280, height: 800 },
} as const;

interface Seed {
  readonly link: string;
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
  return { link, counter: person('annahme'), owner: person('owner') };
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function tapDigits(page: Page, pin: string): Promise<void> {
  const keys = page.getByRole('group', { name: 'Ziffernfeld' });
  for (const digit of pin) await keys.getByRole('button', { name: digit, exact: true }).click();
}

function escapeForRegExp(text: string): string {
  return text.replace(/[()]/g, '\\$&');
}

// Link einlösen, PIN wählen: Danach steht das Gerät auf der Bereichswahl.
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

async function signInAs(page: Page, person: string, pin: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(escapeForRegExp(person)) }).click();
  await tapDigits(page, pin);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

async function enterOwnerArea(page: Page, seed: Seed): Promise<void> {
  await page.getByRole('button', { name: /^Inhaber/ }).click();
  await expect(page.getByRole('heading', { name: 'Inhaber anmelden' })).toBeVisible();
  await signInAs(page, seed.owner.name, NEW_PIN);
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Speisekarte/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Speisekarte', level: 1 })).toBeVisible();
}

// Der Browser setzt vor den nur vorgelesenen Zusatz ein Leerzeichen in den Namen des Knopfs.
function actionOn(verb: string, name: string): RegExp {
  return new RegExp(`^${verb}\\s*: ${escapeForRegExp(name)}`);
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

// Das Blatt öffnet mit zugeklappten Zutaten wie im Prototyp; die Pflege beginnt mit dem Aufklappen.
async function openDish(page: Page): Promise<void> {
  await page.getByRole('button', { name: actionOn('Bearbeiten', DISH) }).click();
  await expect(sheet(page).getByRole('heading', { name: DISH })).toBeVisible();
  await sheet(page)
    .locator('summary')
    .filter({ hasText: /^Zutaten \(\d+\)$/ })
    .click();
  await expect(sheet(page).getByRole('button', { name: /^Zutat anlegen/ })).toBeVisible();
}

async function addIngredient(page: Page, name: string, euro: string): Promise<void> {
  await sheet(page).getByRole('button', { name: 'Zutat anlegen' }).click();
  await sheet(page).getByLabel('Name', { exact: true }).fill(name);
  await sheet(page).getByLabel('Ausgleich in €').fill(euro);
  await sheet(page).getByRole('button', { name: 'Zutat speichern', exact: true }).click();
  await expect(sheet(page).getByRole('listitem').filter({ hasText: name })).toContainText(
    'Gespeichert',
  );
}

async function leaveOwnerArea(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Zur Bereichswahl/ }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

test.describe('Inhaberbereich: Zutaten und Ausgleich', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('angelegter Ausgleich wirkt in der Annahme: „ohne …, dafür …“ kostet keinen Aufschlag', async ({
    page,
  }) => {
    await page.setViewportSize(VIEWPORTS.tablet);
    const ingredient = `Oliven ${randomUUID().slice(0, 6)}`;
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);
    await openDish(page);
    await addIngredient(page, ingredient, '0,50');
    await sheet(page).getByRole('button', { name: 'Zurück' }).click();
    await leaveOwnerArea(page);

    await page.getByRole('button', { name: /^Annahme/ }).click();
    await signInAs(page, seed.counter.name, seed.counter.pin);
    const newOrder = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
    await newOrder.getByRole('button', { name: /Abholung/ }).click();
    await page
      .getByRole('tabpanel')
      .getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), klein / })
      .click();
    const ticket = page.getByRole('complementary', { name: 'Bestellzettel' });
    await expect(ticket.getByText('Summe', { exact: true })).toBeVisible();
    await ticket.getByRole('button', { name: /: Extras und Notiz$/ }).click();

    const extras = sheet(page).getByRole('combobox', { name: 'Extras' });
    const extra = await extras
      .locator('option', { hasText: new RegExp(`^${ONION} · `) })
      .getAttribute('value');
    if (extra === null) throw new Error(`Extra ${ONION} nicht angeboten`);
    await extras.selectOption(extra);
    const without = sheet(page).getByRole('combobox', { name: 'Ohne' });
    const removal = await without
      .locator('option', { hasText: new RegExp(`^− ${ingredient}`) })
      .getAttribute('value');
    if (removal === null) throw new Error('Die neue Zutat wird in der Annahme nicht angeboten');

    const preview = page.waitForResponse((response) => {
      const request = response.request();
      if (new URL(request.url()).pathname !== '/api/orders/preview') return false;
      const body: unknown = request.postDataJSON();
      return JSON.stringify(body).includes(removal);
    });
    await without.selectOption(removal);
    const answer: unknown = await (await preview).json();
    expect(JSON.stringify(answer)).toContain(`"total_cents":${FUNGHI_SMALL_CENTS}`);
    await expect(sheet(page).getByRole('list', { name: 'Weggelassen' })).toContainText(ingredient);
  });

  test('ändern und entfernen: Die Karte der Annahme zeigt sofort den neuen Stand', async ({
    page,
  }) => {
    await page.setViewportSize(VIEWPORTS.tablet);
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);
    await openDish(page);

    const before = `Rucola ${randomUUID().slice(0, 6)}`;
    const after = `Basilikum ${randomUUID().slice(0, 6)}`;
    await addIngredient(page, before, '0,30');
    await sheet(page)
      .getByRole('button', { name: actionOn('Ändern', before) })
      .click();
    await sheet(page).getByLabel('Name', { exact: true }).fill(after);
    await sheet(page).getByLabel('Ausgleich in €').fill('0,40');
    await sheet(page).getByRole('button', { name: 'Zutat speichern', exact: true }).click();
    const row = sheet(page).getByRole('listitem').filter({ hasText: after });
    await expect(row).toContainText(/Ausgleich 0,40\s*€/);

    await row.getByRole('button', { name: actionOn('Ändern', after) }).click();
    await sheet(page).getByRole('button', { name: 'Entfernen' }).click();
    await expect(sheet(page).getByText(`${after} entfernen?`)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Entfernen' }).click();
    await expect(sheet(page).getByRole('listitem').filter({ hasText: after })).toHaveCount(0);

    const menu = await page.evaluate(async () => (await fetch('/api/menu')).text());
    expect(menu).not.toContain(after);
    expect(menu).not.toContain(before);
  });

  test('sagt am Feld, wenn es den Namen bei diesem Gericht schon gibt', async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.tablet);
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);
    await openDish(page);

    await sheet(page).getByRole('button', { name: 'Zutat anlegen' }).click();
    await sheet(page).getByLabel('Name', { exact: true }).fill('CHAMPIGNONS');
    await sheet(page).getByRole('button', { name: 'Zutat speichern', exact: true }).click();

    await expect(sheet(page).getByRole('alert')).toHaveText(
      'CHAMPIGNONS gibt es bei diesem Gericht schon.',
    );
    await expect(sheet(page).getByLabel('Name', { exact: true })).toBeFocused();
  });

  test('ohne Verbindung ehrlich gesperrt, danach geht es weiter', async ({ page, context }) => {
    await page.setViewportSize(VIEWPORTS.tablet);
    await setUpDevice(page, seed);
    await enterOwnerArea(page, seed);
    await openDish(page);

    await context.setOffline(true);
    await expect(page.getByText('Keine Verbindung', { exact: true })).toBeVisible();
    const add = sheet(page).getByRole('button', { name: /^Zutat anlegen/ });
    await expect(add).toHaveAttribute('aria-disabled', 'true');
    await expect(add).not.toHaveAttribute('disabled');
    await expect(sheet(page).locator('.blocked')).toHaveText(
      'Keine Verbindung: Ändern geht erst wieder mit Verbindung.',
    );

    await context.setOffline(false);
    await expect(sheet(page).getByRole('button', { name: 'Zutat anlegen' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('eine Aushilfe kommt nicht hinein, und die Routen antworten ihr 403', async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.tablet);
    await setUpDevice(page, seed);

    await page.getByRole('button', { name: /^Inhaber/ }).click();
    await expect(page.getByRole('heading', { name: 'Inhaber anmelden' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: new RegExp(escapeForRegExp(seed.counter.name)) }),
    ).toHaveCount(0);
    await page.goBack();

    await page.goto('/');
    await page.getByRole('button', { name: /^Annahme/ }).click();
    await signInAs(page, seed.counter.name, seed.counter.pin);
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();

    await page.goto('/inhaber');
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toHaveCount(0);

    const statuses = await page.evaluate(async () => {
      const menu = (await (await fetch('/api/menu')).json()) as {
        categories: { items: { id: string; ingredients: { id: string }[] }[] }[];
      };
      const items = menu.categories.flatMap((c) => c.items);
      const dish = items.find((item) => item.ingredients.length > 0);
      if (dish === undefined) throw new Error('Testdaten: kein Gericht mit Zutaten');
      const ingredient = dish.ingredients[0];
      if (ingredient === undefined) throw new Error('Testdaten: keine Zutat');
      const post = async (path: string, body: unknown) =>
        (
          await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
        ).status;
      return [
        await post(`/api/menu/items/${dish.id}/ingredients`, { name: 'Fremd', credit_cents: 0 }),
        await post(`/api/menu/ingredients/${ingredient.id}`, { credit_cents: 1 }),
        await post(`/api/menu/ingredients/${ingredient.id}/archive`, {}),
      ];
    });
    expect(statuses).toEqual([403, 403, 403]);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    for (const [device, viewport] of Object.entries(VIEWPORTS)) {
      test(`bedienbar und ohne axe-Befund (${device}, ${colorScheme})`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme });
        await setUpDevice(page, seed);
        await enterOwnerArea(page, seed);
        await expect(
          page.getByRole('button', { name: actionOn('Bearbeiten', DISH) }),
        ).toBeVisible();
        await expectNoAxeViolations(page);

        const overflow = () =>
          page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
        expect(await overflow()).toBeLessThanOrEqual(0);

        await openDish(page);
        await expect(sheet(page).getByText(/^Zutaten \(\d+\)$/)).toBeVisible();
        await expectNoAxeViolations(page);

        // Der Pfeil steht im Kopf des Zutaten-Abschnitts, vor dem Wort, wie im Prototyp. Das Blatt hat
        // mehrere aufklappbare Abschnitte; geprüft wird der, um den es hier geht.
        const ingredientsHead = sheet(page)
          .locator('summary')
          .filter({ hasText: /^Zutaten \(\d+\)$/ });
        const summary = await ingredientsHead.boundingBox();
        const chevron = await ingredientsHead.locator('svg').boundingBox();
        expect(chevron?.y ?? 0).toBeGreaterThanOrEqual(summary?.y ?? 1);
        expect((chevron?.y ?? 0) + (chevron?.height ?? 0)).toBeLessThanOrEqual(
          (summary?.y ?? 0) + (summary?.height ?? 0),
        );
        expect(chevron?.x ?? 1000).toBeLessThan((summary?.x ?? 0) + 40);

        const add = sheet(page).getByRole('button', { name: 'Zutat anlegen' });
        await add.scrollIntoViewIfNeeded();
        const addBox = await add.boundingBox();
        expect(addBox?.height ?? 0).toBeGreaterThanOrEqual(44);

        await add.click();
        await sheet(page).getByRole('button', { name: 'Zutat speichern', exact: true }).click();
        await expect(sheet(page).getByRole('alert').first()).toHaveText(
          'Bitte einen Namen eingeben.',
        );
        await expectNoAxeViolations(page);

        const saveBox = await sheet(page)
          .getByRole('button', { name: 'Zutat speichern', exact: true })
          .boundingBox();
        expect(saveBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(await overflow()).toBeLessThanOrEqual(0);
      });
    }
  }
});
