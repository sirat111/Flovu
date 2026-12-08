import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Locator, type Page } from '@playwright/test';

// Feste Höhe von „Neue Bestellung“ auf dem Tablet im Querformat (Galaxy Tab S4, Chromium): Breiter als
// 1100 px und höher als 520 px füllt die Seite genau die sichtbare Höhe. Kopf, Suchfeld, Kategorien und die Leiste unten
// stehen; nur Karte bzw. Treffer, die Positionen des Zettels und der Kunden-Schritt scrollen in sich, und
// „Weiter“ bleibt immer im Bild. Darunter scrollt die Seite ohne Tastatur als Ganzes (kleines Fenster,
// etwa 200 % Zoom; ohne fokussiertes Feld). Die offene Bildschirmtastatur ist als niedrigerer Viewport
// mit Fokus in einem Feld nachgestellt (1280 × 470); im echten Chrome sorgt
// `interactive-widget=resizes-content` dafür, dass der Viewport so schrumpft. Dann gilt der Modus
// „Tastatur offen“ (ausführlich in tastatur-offen.spec.ts): Kopf weg, die Seite steht, Treffer in sich.
// Hochkant (760 und 360 px) scrollt die Seite ebenso als Ganzes, und nichts ist unerreichbar. axe hell
// und dunkel bei 470 px Höhe ohne und mit Tastatur.
// Geräte-Code und PIN kommen aus der Seed-Ausgabe. Keine festen Wartezeiten. Daten erfunden.

// Auf Dateiebene: das Gerät bringt `defaultBrowserType` mit, das nur hier oder in der Konfiguration
// gesetzt werden darf.
test.use({ ...devices['Galaxy Tab S4'] });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Fokus-Umriss aus bausteine.css: 3 px Linie mit 3 px Abstand.
const FOCUS_RING = 6;

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geräte-Code und eine Annahme-Person aus der Ausgabe.
function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());

  let person: SeedPerson | undefined;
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

  return { deviceCode: codeLine.trim(), person };
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Richtet das Gerät ein, meldet die Annahme-Person an und wartet auf die geladene Übersicht.
async function signIn(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();

  await page
    .getByRole('button', {
      name: new RegExp(data.person.displayName.replace(/[()]/g, '\\$&'), 'i'),
    })
    .click();
  await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
  await enterPin(page, data.person.pin);

  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

// Öffnet „Neue Bestellung“ über den Kopfknopf der Bestellart und wartet auf die geladene Karte.
async function openNewOrder(
  page: Page,
  typeLabel: 'Lieferung' | 'Abholung' | 'Mitnehmen',
): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: new RegExp(typeLabel) }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Neue Bestellung' })).toBeAttached();
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

// Ohne fokussiertes Feld gilt die Seite als ohne Tastatur: Der Modus „Tastatur offen“ (unter 600 px Höhe
// mit Fokus in einem Feld, geprüft in tastatur-offen.spec.ts) schaltet dann nicht ein, und es gilt die
// Seite bei wenig Höhe ohne Tastatur (kleines Fenster, starker Zoom). Der Fokus geht auf die
// Seitenüberschrift; danach steht der Kopf wieder da.
async function leaveField(page: Page): Promise<void> {
  const heading = page.getByRole('heading', { level: 1, name: 'Neue Bestellung' });
  await heading.focus();
  await expect(heading).toBeFocused();
  await expect(page.getByRole('banner')).toBeVisible();
}

// Wie `openNewOrder`, aber ohne Tastatur: Der Kopfknopf legt den Fokus ins Suchfeld, der Helfer nimmt
// ihn gleich wieder heraus.
async function openNewOrderWithoutKeyboard(
  page: Page,
  typeLabel: 'Lieferung' | 'Abholung' | 'Mitnehmen',
): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: new RegExp(typeLabel) }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Neue Bestellung' })).toBeAttached();
  await leaveField(page);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function positions(page: Page): Locator {
  return ticket(page).getByRole('list', { name: 'Positionen' });
}

function nextButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: /^Weiter/ });
}

function searchBox(page: Page): Locator {
  return page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
}

function hits(page: Page): Locator {
  return page.getByRole('list', { name: 'Treffer' });
}

function categories(page: Page): Locator {
  return page.getByRole('group', { name: 'Kategorie' });
}

function pizzaList(page: Page): Locator {
  return page.getByRole('list', { name: 'Pizza' });
}

function navBar(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Ansichten' });
}

interface Variant {
  readonly number: string;
  readonly item: string;
  readonly size: string;
}

// Wählbare Größen der Seed-Karte, Kategorie „Pizza“ (24 ist „aus“).
const PIZZA_VARIANTS: readonly Variant[] = [
  { number: '1', item: 'Pizza Margherita (erfunden)', size: 'klein' },
  { number: '1', item: 'Pizza Margherita (erfunden)', size: 'groß' },
  { number: '2', item: 'Pizza Salami (erfunden)', size: 'klein' },
  { number: '2', item: 'Pizza Salami (erfunden)', size: 'groß' },
  { number: '23', item: 'Pizza Funghi (erfunden)', size: 'klein' },
  { number: '23', item: 'Pizza Funghi (erfunden)', size: 'groß' },
];

const FUNGHI_LARGE: Variant = { number: '23', item: 'Pizza Funghi (erfunden)', size: 'groß' };

function variantButton(page: Page, variant: Variant): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  const name = new RegExp(
    `^${variant.number} ${variant.item.replace(/[()]/g, '\\$&')}, ${variant.size} `,
  );
  // Nur in der Karte bzw. den Treffern: eine Position mit Notiz auf dem Zettel beginnt genauso.
  return page.getByRole('tabpanel').getByRole('button', { name });
}

function positionItems(page: Page): Locator {
  return positions(page).getByRole('listitem');
}

// Acht verschiedene Positionen: alle Pizza-Größen, dazu Spaghetti und Cola.
async function addEightLines(page: Page): Promise<void> {
  let count = 0;
  for (const variant of PIZZA_VARIANTS) {
    await variantButton(page, variant).click();
    count += 1;
    await expect(positionItems(page)).toHaveCount(count);
  }
  await categories(page).getByRole('button', { name: 'Pasta' }).click();
  await variantButton(page, {
    number: '20',
    item: 'Spaghetti Bolognese (erfunden)',
    size: 'normal',
  }).click();
  await expect(positionItems(page)).toHaveCount(count + 1);
  await categories(page).getByRole('button', { name: 'Getränke' }).click();
  await variantButton(page, {
    number: '40',
    item: 'Cola 0,33 l (erfunden)',
    size: '0,33 l',
  }).click();
  await expect(positionItems(page)).toHaveCount(count + 2);
  await categories(page).getByRole('button', { name: 'Pizza' }).click();
}

// Viele Positionen: jede bekommt eine Notiz, damit die nächste gleiche Größe eine neue Zeile wird statt
// die Menge zu erhöhen.
async function addLinesWithNotes(page: Page, total: number): Promise<void> {
  for (let index = 0; index < total; index += 1) {
    const variant = PIZZA_VARIANTS[index % PIZZA_VARIANTS.length];
    if (variant === undefined) throw new Error('keine Größe');
    await variantButton(page, variant).click();
    await expect(positionItems(page)).toHaveCount(index + 1);
    await ticket(page)
      .getByRole('button', { name: /: Extras und Notiz$/ })
      .last()
      .click();
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('textbox', { name: /^Notiz/ }).fill(`Testnotiz ${index + 1}`);
    await sheet.getByRole('button', { name: 'Fertig' }).click();
    await expect(sheet).toBeHidden();
  }
}

// Scrollt das Dokument selbst (die ganze Seite)?
function pageScrolls(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement;
    return doc.scrollHeight > doc.clientHeight + 1;
  });
}

// Läuft der Rahmen der Seite (`.new-order__page`) über? Dann scrollen dort Zettel und Eingabe
// gemeinsam, und der Fuß des Zettels steht nicht mehr fest.
function pageFrameOverflows(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const frame = document.querySelector('.new-order__page');
    if (frame === null) throw new Error('kein .new-order__page');
    return frame.scrollHeight > frame.clientHeight + 1;
  });
}

function pageScrollY(page: Page): Promise<number> {
  return page.evaluate(() => window.scrollY);
}

interface Scroller {
  // Ein eigener Scrollbereich unterhalb der Seite, der wirklich überläuft.
  readonly found: boolean;
  readonly scrollTop: number;
  // Sichtbarer Ausschnitt des Bereichs (ohne Bereich: der Viewport).
  readonly clipTop: number;
  readonly clipBottom: number;
}

// Der nächste Vorfahr (oder das Element selbst), der in sich scrollt und überläuft — nicht die Seite.
function scrollerOf(locator: Locator): Promise<Scroller> {
  return locator.evaluate((element): Scroller => {
    let node: Element | null = element;
    while (node !== null && node !== document.body && node !== document.documentElement) {
      const overflowY = getComputedStyle(node).overflowY;
      const scrollable = overflowY === 'auto' || overflowY === 'scroll';
      if (scrollable && node.scrollHeight > node.clientHeight + 1) {
        const rect = node.getBoundingClientRect();
        return {
          found: true,
          scrollTop: node.scrollTop,
          clipTop: rect.top + node.clientTop,
          clipBottom: rect.top + node.clientTop + node.clientHeight,
        };
      }
      node = node.parentElement;
    }
    return { found: false, scrollTop: 0, clipTop: 0, clipBottom: window.innerHeight };
  });
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function boxOf(locator: Locator, label: string): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`„${label}“ hat keine Fläche`);
  return box;
}

// Oberkante der festen Leiste unten; was darunter liegt, ist verdeckt.
async function navTop(page: Page): Promise<number> {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('kein Viewport');
  // Nicht im Baum (Modus „Tastatur offen“): `boundingBox()` würde auf sie warten statt `null` zu liefern.
  if ((await navBar(page).count()) === 0) return viewport.height;
  const nav = await navBar(page).boundingBox();
  return nav === null ? viewport.height : Math.min(nav.y, viewport.height);
}

// Das Element liegt (um `margin` erweitert) vollständig im sichtbaren Bild: im Viewport und über der
// Leiste.
async function expectFullyInView(
  page: Page,
  locator: Locator,
  label: string,
  margin = 0,
): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('kein Viewport');
  const box = await boxOf(locator, label);
  const bottomLimit = await navTop(page);
  expect(box.y - margin, `„${label}“ oben im Bild`).toBeGreaterThanOrEqual(0);
  expect(
    box.y + box.height + margin,
    `„${label}“ unten im Bild, über der Leiste`,
  ).toBeLessThanOrEqual(bottomLimit);
  expect(box.x - margin, `„${label}“ links im Bild`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width + margin, `„${label}“ rechts im Bild`).toBeLessThanOrEqual(
    viewport.width,
  );
}

// Mausrad über dem sichtbaren Teil eines Elements.
async function wheelOver(page: Page, locator: Locator, deltaY: number): Promise<void> {
  const box = await boxOf(locator, 'Scrollbereich');
  const top = Math.max(box.y, 0);
  const bottom = Math.min(box.y + box.height, await navTop(page));
  await page.mouse.move(box.x + box.width / 2, (top + bottom) / 2);
  await page.mouse.wheel(0, deltaY);
}

// Die Liste scrollt in sich: ein eigener Bereich läuft über und bewegt sich unter dem Mausrad, die Seite
// bleibt stehen, und `fixed` (Suchfeld oder Kategorien) behält seine Lage.
async function expectScrollsInItself(
  page: Page,
  list: Locator,
  label: string,
  fixed: Locator,
): Promise<void> {
  const before = await scrollerOf(list);
  expect(before.found, `„${label}“ scrollt in einem eigenen Bereich`).toBe(true);
  const fixedBefore = await boxOf(fixed, 'feststehendes Element');

  await wheelOver(page, list, 400);

  await expect
    .poll(async () => (await scrollerOf(list)).scrollTop, {
      message: `„${label}“ bewegt sich unter dem Mausrad`,
    })
    .toBeGreaterThan(before.scrollTop);
  expect(await pageScrollY(page), 'die Seite selbst bleibt stehen').toBe(0);
  const fixedAfter = await boxOf(fixed, 'feststehendes Element');
  expect(fixedAfter.y).toBe(fixedBefore.y);
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Neue Bestellung füllt die Höhe des Tablets (Querformat)', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('1280 × 800: die Seite scrollt nicht als Ganzes, Suchfeld, Kategorien, „Weiter“ und Leiste im Bild', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
    const searchBefore = await boxOf(searchBox(page), 'Suchfeld');
    await wheelOver(page, pizzaList(page), 400);
    expect(await pageScrollY(page)).toBe(0);
    expect((await boxOf(searchBox(page), 'Suchfeld')).y).toBe(searchBefore.y);

    await expectFullyInView(page, searchBox(page), 'Suchfeld');
    await expectFullyInView(page, categories(page), 'Kategorie');
    await expectFullyInView(page, nextButton(page), 'Weiter');
    await expect(navBar(page)).toBeInViewport({ ratio: 1 });
  });

  test('1280 × 800 mit vielen Positionen: die Positionen scrollen im Zettel, „Weiter“ bleibt im Bild, die Seite steht', async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addLinesWithNotes(page, 16);

    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
    await expectFullyInView(page, nextButton(page), 'Weiter');
    await expectScrollsInItself(page, positions(page), 'Positionen', searchBox(page));
    await expectFullyInView(page, nextButton(page), 'Weiter');

    // Auch die letzte Position ist erreichbar, ohne dass „Weiter“ aus dem Bild rutscht.
    const last = positionItems(page).last();
    await last.scrollIntoViewIfNeeded();
    expect(await pageScrollY(page)).toBe(0);
    const lastBox = await boxOf(last, 'letzte Position');
    const clip = await scrollerOf(positions(page));
    expect(lastBox.y).toBeGreaterThanOrEqual(clip.clipTop - 1);
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(clip.clipBottom + 1);
    await expectFullyInView(page, nextButton(page), 'Weiter');
  });

  test('1280 × 800 mit Treffern: Suchfeld und „Weiter“ im Bild, die Treffer scrollen in sich, die Seite steht', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);

    // Alle sieben Artikel der Seed-Karte als Treffer (Wortanfang „erfunden“): vier Treffer passen bei
    // 1280 × 800 ganz in den Bereich, dann ließe sich das Scrollen in sich nicht prüfen.
    await searchBox(page).fill('erfunden');
    await expect(hits(page).getByRole('listitem')).toHaveCount(7);

    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
    await expectFullyInView(page, searchBox(page), 'Suchfeld');
    await expectFullyInView(page, nextButton(page), 'Weiter');
    await expectScrollsInItself(page, hits(page), 'Treffer', searchBox(page));
    await expectFullyInView(page, searchBox(page), 'Suchfeld');
    await expectFullyInView(page, nextButton(page), 'Weiter');
  });

  // Am Pilotgerät: die Seed-Karte hat vier Pizzen, die bei 1280 × 800 ganz in den Bereich passen; dann
  // ließe sich das Scrollen in sich nicht prüfen.
  test('1138 × 712: die Karte scrollt unter den Kategorien, die stehen bleiben', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1138, height: 712 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
    await expectFullyInView(page, categories(page), 'Kategorie');
    await expectScrollsInItself(page, pizzaList(page), 'Karte', categories(page));
    await expectFullyInView(page, categories(page), 'Kategorie');
    await expectFullyInView(page, searchBox(page), 'Suchfeld');
  });

  // Erste Breite mit fester Höhe; bei genau 1100 px gilt das Hochkant-Layout (`max-width: 1100px`).
  test('1101 × 800: mit acht Positionen scrollt die Seite nicht, „Weiter“ im Bild', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1101, height: 800 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addEightLines(page);

    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
    await expectFullyInView(page, searchBox(page), 'Suchfeld');
    await expectFullyInView(page, nextButton(page), 'Weiter');
  });

  test('1280 × 800, Schritt „Kunde und Adresse“: jedes Feld per Tab erreichbar, Fokus-Umriss nie abgeschnitten', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, seed);
    await openNewOrder(page, 'Lieferung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await nextButton(page).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('combobox', { name: 'Zone' })).toBeAttached();
    // Die Zeit-Knöpfe kommen mit der verzögerten Vorschau des ersten Artikels. Erst danach steht der Schritt;
    // kämen sie während der Tab-Runde, schöben sie ein schon fokussiertes Feld nachträglich nach unten.
    await expect(panel.getByRole('button', { name: '15 Min' })).toBeVisible();

    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);

    await panel.getByRole('textbox', { name: /^Name/ }).focus();
    const focused = page.locator(':focus');
    let checked = 0;
    for (let step = 0; step < 20; step += 1) {
      const inPanel = await focused.evaluate(
        (element) => element.closest('[role="tabpanel"]') !== null,
      );
      if (!inPanel) break;
      const label =
        (await focused.getAttribute('aria-label')) ??
        (await focused.getAttribute('id')) ??
        `Feld ${checked + 1}`;
      await expectFullyInView(page, focused, label, FOCUS_RING);
      const clip = await scrollerOf(focused);
      const box = await boxOf(focused, label);
      expect(
        box.y - FOCUS_RING,
        `Fokus-Umriss von „${label}“ oben sichtbar`,
      ).toBeGreaterThanOrEqual(clip.clipTop);
      expect(
        box.y + box.height + FOCUS_RING,
        `Fokus-Umriss von „${label}“ unten sichtbar`,
      ).toBeLessThanOrEqual(clip.clipBottom);
      checked += 1;
      await page.keyboard.press('Tab');
    }
    // Name, Straße, Hausnummer, Etage, Ort und Hinweis mindestens.
    expect(checked).toBeGreaterThanOrEqual(6);
    expect(await pageScrollY(page), 'die Seite selbst bleibt stehen').toBe(0);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße bei 1280 × 470 ohne Tastatur, dann mit Positionen und Treffern bei offener Tastatur (${colorScheme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 470 });
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await openNewOrderWithoutKeyboard(page, 'Abholung');

      await expectNoAxeViolations(page);

      await addEightLines(page);
      await searchBox(page).fill('Pizza');
      await expect(hits(page).getByRole('listitem')).toHaveCount(4);
      await expect(page.getByRole('banner'), 'Modus „Tastatur offen“').toBeHidden();

      await expectNoAxeViolations(page);
    });
  }
});

test.describe('Annahme · Neue Bestellung hochkant und bei sehr kleiner Höhe: die Seite scrollt als Ganzes', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const { width, height } of [
    { width: 760, height: 1024 },
    { width: 360, height: 740 },
  ]) {
    test(`${width} × ${height}: die Seite scrollt als Ganzes, die Positionen ohne eigenen Scrollbereich, „Weiter“ erreichbar`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await addEightLines(page);

      expect(await pageScrolls(page), 'die Seite scrollt als Ganzes').toBe(true);
      expect(
        (await scrollerOf(positions(page))).found,
        'Positionen ohne eigenen Scrollbereich',
      ).toBe(false);
      await nextButton(page).scrollIntoViewIfNeeded();
      await expectFullyInView(page, nextButton(page), 'Weiter');
    });
  }

  test('1280 × 470 (Tastatur offen): Kopf ausgeblendet, die Seite steht, Treffer im eigenen Bereich; Suchfeld, Treffer, „Weiter“ und jedes Feld im Kunden-Schritt erreichbar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 470 });
    await signIn(page, seed);
    await openNewOrderWithoutKeyboard(page, 'Lieferung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);

    await searchBox(page).fill('Pizza');
    await expect(hits(page).getByRole('listitem')).toHaveCount(4);
    await expect(page.getByRole('banner'), 'Kopfzeile im Modus ausgeblendet').toBeHidden();
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    const hitsOwnArea = await hits(page).evaluate((element) => {
      for (
        let node: Element | null = element;
        node !== null && node !== document.body && node !== document.documentElement;
        node = node.parentElement
      ) {
        const overflowY = getComputedStyle(node).overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll') return true;
      }
      return false;
    });
    expect(hitsOwnArea, 'Treffer mit eigenem Scrollbereich').toBe(true);

    await searchBox(page).scrollIntoViewIfNeeded();
    await expectFullyInView(page, searchBox(page), 'Suchfeld');
    const secondHit = hits(page).getByRole('listitem').nth(1);
    await secondHit.scrollIntoViewIfNeeded();
    await expectFullyInView(page, secondHit, 'zweiter Treffer');
    await nextButton(page).scrollIntoViewIfNeeded();
    await expectFullyInView(page, nextButton(page), 'Weiter');

    // Den Schritt ohne Tastatur wechseln; den Tipp auf „Weiter“ bei offener Tastatur prüft
    // tastatur-offen.spec.ts. Im Kunden-Schritt geht die Tastatur mit dem Fokus im Feld „Name“ wieder auf.
    await leaveField(page);
    await nextButton(page).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('combobox', { name: 'Zone' })).toBeAttached();
    await panel.getByRole('textbox', { name: /^Name/ }).focus();
    const focused = page.locator(':focus');
    let checked = 0;
    for (let step = 0; step < 20; step += 1) {
      const inPanel = await focused.evaluate(
        (element) => element.closest('[role="tabpanel"]') !== null,
      );
      if (!inPanel) break;
      const label =
        (await focused.getAttribute('aria-label')) ??
        (await focused.getAttribute('id')) ??
        `Feld ${checked + 1}`;
      // Erst den Endzustand nach dem Fokuswechsel abwarten: mit Fokus in einem Feld gilt der Modus
      // „Tastatur offen“ (Kopf weg), auf einem Knopf steht der Kopf wieder.
      const typing = await focused.evaluate((element) =>
        element.matches(
          'input:not([type="button"], [type="checkbox"], [type="radio"], [type="submit"]), textarea, select',
        ),
      );
      if (typing) await expect(page.getByRole('banner')).toBeHidden();
      else await expect(page.getByRole('banner')).toBeVisible();
      // Nicht von der festen Leiste unten verdeckt, sobald es den Fokus hat (WCAG 2.4.11).
      await expectFullyInView(page, focused, label);
      checked += 1;
      await page.keyboard.press('Tab');
    }
    expect(checked).toBeGreaterThanOrEqual(6);
  });

  test('1280 × 380 (etwa 200 % Zoom): die Seite scrollt als Ganzes, nichts ist unerreichbar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 380 });
    await signIn(page, seed);
    // Zoom ohne Tastatur: kein Feld hat den Fokus.
    await openNewOrderWithoutKeyboard(page, 'Abholung');
    await addEightLines(page);

    expect(await pageScrolls(page), 'die Seite scrollt als Ganzes').toBe(true);

    await nextButton(page).scrollIntoViewIfNeeded();
    await expectFullyInView(page, nextButton(page), 'Weiter');

    const last = positionItems(page).last();
    await last.scrollIntoViewIfNeeded();
    await expectFullyInView(page, last, 'letzte Position');

    await searchBox(page).scrollIntoViewIfNeeded();
    await expectFullyInView(page, searchBox(page), 'Suchfeld');

    const lastItem = pizzaList(page).getByRole('listitem').last();
    await lastItem.scrollIntoViewIfNeeded();
    await expectFullyInView(page, lastItem, 'letzter Artikel der Karte');
  });
});
