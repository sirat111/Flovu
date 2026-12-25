import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Seite „Angebote“ im echten Browser gegen den echten Server (Prototyp inhaber-angebote, ADR 0065 Punkt 2, ADR 0050):
// Der Inhaber legt einen Tagespreis „ganze Kategorie“ an (Pizza, klein, 6,00 €, jeden Tag); die Annahme rechnet für
// eine neue Abholung mit Pizza Funghi klein den Angebotspreis. Ausgeschaltet gilt wieder der Kartenpreis, ebenso an
// einem Tag, an dem das Angebot nicht gilt. Ein Angebot „einzelne Gerichte“ lässt sich anlegen und nach der Rückfrage
// wieder entfernen. Dazu axe (hell und dunkel) für Seite und offenes Blatt und kein waagerechter
// Überlauf bei 360 px. Testdaten aus `pnpm seed`: Pizza Funghi klein 8,50 €. Der Tag der Bestellung ist der heutige
// in der Zeitzone des Restaurants; ein Tag drei Tage weiter ist sicher ein anderer. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const FUNGHI_SMALL_CENTS = 850;
const OFFER_CENTS = 600;
const RESTAURANT_TIMEZONE = 'Europe/Berlin';
// Reihenfolge wie `Date.getDay()`: 0 = Sonntag.
const DAY_NAMES = [
  'Sonntag',
  'Montag',
  'Dienstag',
  'Mittwoch',
  'Donnerstag',
  'Freitag',
  'Samstag',
] as const;
const SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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

// Ein Wochentag, der heute in der Zeitzone des Restaurants sicher nicht ist (drei Tage weiter).
function otherDayName(): string {
  const short = new Intl.DateTimeFormat('en-US', {
    timeZone: RESTAURANT_TIMEZONE,
    weekday: 'short',
  }).format(new Date());
  const today = SHORT_EN.indexOf(short);
  if (today === -1) throw new Error('Wochentag nicht erkannt');
  return DAY_NAMES[(today + 3) % 7] ?? 'Montag';
}

async function expectNoAxeViolations(page: Page): Promise<void> {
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

function escapeForRegExp(text: string): string {
  return text.replace(/[()]/g, '\\$&');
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

async function signInAs(page: Page, person: string, pin: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(escapeForRegExp(person)) }).click();
  await tapDigits(page, pin);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Von der Bereichswahl in die Seite „Angebote“.
async function openOffers(page: Page, seed: Seed): Promise<void> {
  await page.getByRole('button', { name: /^Inhaber/ }).click();
  await expect(page.getByRole('heading', { name: 'Inhaber anmelden' })).toBeVisible();
  await signInAs(page, seed.owner.name, NEW_PIN);
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Angebote/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Angebote', level: 1 })).toBeVisible();
}

async function toAreaChoice(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Zur Bereichswahl/ }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

// In die Annahme; ist noch niemand angemeldet, meldet sich die Annahme-Person an.
async function enterCounter(page: Page, seed: Seed): Promise<void> {
  await page.getByRole('button', { name: /^Annahme/ }).click();
  const newOrder = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  const person = page.getByRole('button', { name: new RegExp(escapeForRegExp(seed.counter.name)) });
  await expect(newOrder.or(person)).toBeVisible();
  if (await person.isVisible()) await signInAs(page, seed.counter.name, seed.counter.pin);
  await expect(newOrder).toBeVisible();
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

function offerCard(page: Page, name: string): Locator {
  return page.getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3, name }) });
}

async function createWholeCategoryOffer(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Neues Angebot' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Neues Angebot' })).toBeVisible();
  await expect(sheet(page).getByLabel('Name', { exact: true })).toBeFocused();
  await sheet(page).getByLabel('Name', { exact: true }).fill(name);
  await sheet(page).getByLabel('Preis je Gericht in €').fill('6,00');
  await sheet(page)
    .getByRole('button', { name: /^Jeden Tag/ })
    .click();
  await sheet(page)
    .getByRole('radio', { name: /^Ganze Kategorie/ })
    .click();
  await sheet(page)
    .getByRole('radiogroup', { name: 'Kategorie' })
    .getByRole('radio', { name: 'Pizza' })
    .click();
  await sheet(page)
    .getByRole('radiogroup', { name: 'Größe' })
    .getByRole('radio', { name: 'klein' })
    .click();
  await sheet(page).getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(offerCard(page, name).locator('.ocard__state')).toHaveText('an');
}

function isPreview(path: string): boolean {
  return path === '/api/orders/preview';
}

// Neue Abholung mit Pizza Funghi klein: Was rechnet der Server? Gibt dazu den Körper der Vorschau zurück, damit
// spätere Prüfungen dieselbe Bestellung noch einmal rechnen lassen, ohne den Entwurf erneut aufzubauen.
async function funghiSmallPickup(page: Page): Promise<{ total: string; body: string }> {
  const newOrder = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await newOrder.getByRole('button', { name: /Abholung/ }).click();
  const preview = page.waitForResponse((response) => {
    const request = response.request();
    if (!isPreview(new URL(request.url()).pathname)) return false;
    return (request.postData() ?? '').includes('"items":[{');
  });
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), klein / })
    .click();
  const answer = await preview;
  return { total: await answer.text(), body: answer.request().postData() ?? '' };
}

// Dieselbe Vorschau noch einmal: Was rechnet der Server jetzt?
function previewAgain(page: Page, body: string): Promise<string> {
  return page.evaluate(async (sent) => {
    const res = await fetch('/api/orders/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: sent,
    });
    return res.text();
  }, body);
}

test.describe('Inhaberbereich: Angebote', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('Tagespreis „ganze Kategorie“ wirkt in der Annahme; ausgeschaltet oder an einem anderen Tag gilt die Karte', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const name = `Pizzatag ${randomUUID().slice(0, 6)} (erfunden)`;
    await setUpDevice(page, seed);
    await openOffers(page, seed);
    await createWholeCategoryOffer(page, name);

    await toAreaChoice(page);
    await enterCounter(page, seed);
    const first = await funghiSmallPickup(page);
    expect(first.total).toContain(`"total_cents":${OFFER_CENTS}`);
    const ticket = page.getByRole('complementary', { name: 'Bestellzettel' });
    await expect(ticket).toContainText(/6,00\s*€/);

    await toAreaChoice(page);
    await openOffers(page, seed);
    await offerCard(page, name)
      .getByRole('button', { name: new RegExp(`^Ausschalten\\s*: ${escapeForRegExp(name)}`) })
      .click();
    await expect(offerCard(page, name).locator('.ocard__state')).toHaveText('aus');
    await toAreaChoice(page);
    await enterCounter(page, seed);
    expect(await previewAgain(page, first.body)).toContain(`"total_cents":${FUNGHI_SMALL_CENTS}`);

    // Wieder an, aber nur an einem Tag, der heute nicht ist: Es gilt der Kartenpreis.
    await toAreaChoice(page);
    await openOffers(page, seed);
    const card = offerCard(page, name);
    await card
      .getByRole('button', { name: new RegExp(`^Einschalten\\s*: ${escapeForRegExp(name)}`) })
      .click();
    await expect(card.locator('.ocard__state')).toHaveText('an');
    await card
      .getByRole('button', { name: new RegExp(`^Bearbeiten\\s*: ${escapeForRegExp(name)}`) })
      .click();
    await expect(sheet(page).getByRole('heading', { name })).toBeVisible();
    await sheet(page)
      .getByRole('button', { name: /^Jeden Tag/ })
      .click();
    await sheet(page).getByRole('button', { name: otherDayName(), exact: true }).click();
    await sheet(page).getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Die Karte sagt zum Tag, ob das Angebot heute gilt; der gewählte Tag ist sicher nicht heute.
    await expect(
      card.getByText(`${otherDayName()} · Gilt heute nicht`, { exact: true }),
    ).toBeVisible();
    await toAreaChoice(page);
    await enterCounter(page, seed);
    expect(await previewAgain(page, first.body)).toContain(`"total_cents":${FUNGHI_SMALL_CENTS}`);
  });

  test('Tagespreis „Einzelne Gerichte“ anlegen und nach der Rückfrage wieder entfernen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const name = `Funghitag ${randomUUID().slice(0, 6)} (erfunden)`;
    await setUpDevice(page, seed);
    await openOffers(page, seed);

    await page.getByRole('button', { name: 'Neues Angebot' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'Neues Angebot' })).toBeVisible();
    await sheet(page).getByLabel('Name', { exact: true }).fill(name);
    await sheet(page).getByLabel('Preis je Gericht in €').fill('6,00');
    await sheet(page)
      .getByRole('button', { name: /^Jeden Tag/ })
      .click();
    await sheet(page)
      .getByRole('radio', { name: /^Einzelne Gerichte/ })
      .click();
    await sheet(page).getByRole('searchbox', { name: 'Gericht hinzufügen' }).fill('Funghi');
    await sheet(page)
      .getByRole('button', { name: /^Hinzufügen\s*: Nr\. 23 · Pizza Funghi/ })
      .click();
    await expect(sheet(page).getByRole('list', { name: 'Gewählte Gerichte · 1' })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Anlegen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const card = offerCard(page, name);
    await expect(card.locator('.ocard__state')).toHaveText('an');

    await card
      .getByRole('button', { name: new RegExp(`^Bearbeiten\\s*: ${escapeForRegExp(name)}`) })
      .click();
    await expect(sheet(page).getByRole('heading', { name, exact: true })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Angebot entfernen' }).click();
    await expect(sheet(page).getByRole('heading', { name: `${name} entfernen?` })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Angebot entfernen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 3, name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Neues Angebot' })).toBeFocused();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Seite und Blatt ohne axe-Befund, kein Überlauf bei 360 px (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      await setUpDevice(page, seed);
      await openOffers(page, seed);
      await expect(page.getByRole('button', { name: 'Neues Angebot' })).toBeVisible();
      await expectNoAxeViolations(page);
      await expect.poll(() => noHScroll(page), { message: 'Angebote 360 px' }).toBe(true);

      await page.getByRole('button', { name: 'Neues Angebot' }).click();
      await expect(sheet(page).getByRole('heading', { name: 'Neues Angebot' })).toBeVisible();
      await sheet(page)
        .getByRole('radio', { name: /^Einzelne Gerichte/ })
        .click();
      await sheet(page).getByRole('searchbox', { name: 'Gericht hinzufügen' }).fill('Pizza');
      await sheet(page)
        .getByRole('button', { name: /^Hinzufügen\s*: Nr\. 23 · Pizza Funghi/ })
        .click();
      await expectNoAxeViolations(page);
      await expect.poll(() => noHScroll(page), { message: 'Blatt 360 px' }).toBe(true);
      const save = sheet(page).getByRole('button', { name: 'Anlegen' });
      const box = await save.boundingBox();
      expect(box?.height ?? 0, 'Höhe „Anlegen“').toBeGreaterThanOrEqual(52);
      // Das angefangene Angebot geht nur nach der Rückfrage verloren.
      await sheet(page).getByRole('button', { name: 'Zurück' }).click();
      await page.getByRole('button', { name: 'Verwerfen', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }
});
