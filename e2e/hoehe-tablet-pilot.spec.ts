import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import { acknowledgeAll } from './live-aufbau.js';

// Feste Höhe von „Neue Bestellung“ oberhalb der Schwelle (über 1100 × 520), vor allem am Pilotgerät: Galaxy
// Tab S4 quer (Bildschirm 1280 × 800, Pixeldichte 1,5), installierte App ≈ 1280 × 755 CSS-Pixel (Chrome 1280 × 659). Dort muss die feste Höhe wirklich greifen: Karte bzw.
// Treffer scrollen in einem eigenen Bereich, die Seite selbst scrollt nicht, die Karte zeigt mindestens
// zwei Zeilen, „Weiter“ steht im Bild. Dazu Belastungsfälle oberhalb der Schwelle (acht Positionen,
// Offline-Hinweis, drei offene Eingaben, 1280 × 560), die Untergrenze des Kunden-Schritts,
// Straßenvorschläge bei fester Höhe, Hinweise im Scrollbereich, Meldungen der Hülle und der
// Offline-Hinweis ohne Verschieben, der Fokus-Umriss in den Scrollbereichen und axe hell und dunkel
// bei 1280 × 800 und am Pilotgerät.
// Reicht die Höhe nicht, darf die Seite als Ganzes scrollen; dann gilt „erreichbar“ und die Listen
// zeigen trotzdem mindestens zwei Zeilen. Geräte-Code und PIN kommen aus der Seed-Ausgabe. Keine festen
// Wartezeiten. Namen und Rufnummern erfunden.

// Auf Dateiebene: das Gerät bringt `defaultBrowserType` mit, das nur hier oder in der Konfiguration
// gesetzt werden darf.
test.use({
  ...devices['Galaxy Tab S4'],
  viewport: { width: 1280, height: 755 },
  deviceScaleFactor: 1.5,
});

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Pilotgerät im Querformat, installierte App: sichtbare Fläche in CSS-Pixeln (gemessen 2026-11-02: Bildschirm
// 1280 × 800 bei Pixeldichte 1,5; Chrome mit Adressleiste 1280 × 659, installierte App ≈ 1280 × 755).
const PILOT = { width: 1280, height: 755 } as const;

// --row-min aus tokens.css: Höhe einer Bestellzeile.
const ROW_MIN = 64;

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

type OrderTypeLabel = 'Lieferung' | 'Abholung' | 'Mitnehmen';

// Öffnet „Neue Bestellung“ über den Kopfknopf der Bestellart und wartet auf die geladene Karte.
async function openNewOrder(page: Page, typeLabel: OrderTypeLabel): Promise<void> {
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

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function positions(page: Page): Locator {
  return ticket(page).getByRole('list', { name: 'Positionen' });
}

function positionItems(page: Page): Locator {
  return positions(page).getByRole('listitem');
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

function placeField(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Zone' });
}

function streetBox(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Straße', exact: true });
}

function streetSuggestions(page: Page): Locator {
  return page.getByRole('listbox', { name: 'Straßenvorschläge' });
}

function draftsGroup(page: Page): Locator {
  return page.getByRole('banner').getByRole('group', { name: 'Offene Eingaben' });
}

function newDraftButton(page: Page): Locator {
  return page.getByRole('banner').getByRole('button', { name: 'Neue Bestellung', exact: true });
}

function customerPanel(page: Page): Locator {
  return page.locator('.panel--customer');
}

function offlineHint(page: Page): Locator {
  return page.getByText(/Diese Bestellung auf Papier aufnehmen; die Eingabe bleibt/);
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

// Der Artikel der Seed-Karte, der „aus“ ist.
const DAILY_SPECIAL_SMALL: Variant = {
  number: '24',
  item: 'Pizza Tagesangebot (erfunden)',
  size: 'klein',
};

function variantButton(page: Page, variant: Variant): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  const name = new RegExp(
    `^${variant.number} ${variant.item.replace(/[()]/g, '\\$&')}, ${variant.size} `,
  );
  // Nur in der Karte bzw. den Treffern: eine Position mit Notiz auf dem Zettel beginnt genauso.
  return page.getByRole('tabpanel').getByRole('button', { name });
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

// Drei offene Eingaben mit je einem Artikel; die dritte ist die aktuelle und wird zur Lieferung.
async function threeDraftsLastDelivery(page: Page): Promise<void> {
  await openNewOrder(page, 'Abholung');
  await variantButton(page, FUNGHI_LARGE).click();
  await expect(positionItems(page)).toHaveCount(1);
  for (let more = 0; more < 2; more += 1) {
    await newDraftButton(page).click();
    await expect(categories(page)).toBeVisible();
    await expect(positionItems(page)).toHaveCount(0);
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
  }
  await expect(draftsGroup(page).getByRole('button')).toHaveCount(3);
  const delivery = page
    .getByRole('main')
    .getByRole('group', { name: 'Bestellart' })
    .getByRole('button', { name: 'Lieferung' });
  await delivery.click();
  await expect(delivery).toHaveAttribute('aria-pressed', 'true');
}

// Lieferung mit Funghi groß im Schritt „Kunde und Adresse“.
async function deliveryAtAddressStep(page: Page): Promise<void> {
  await openNewOrder(page, 'Lieferung');
  await variantButton(page, FUNGHI_LARGE).click();
  await expect(positionItems(page)).toHaveCount(1);
  await nextButton(page).click();
  await expect(placeField(page)).toBeAttached();
}

async function goOffline(page: Page): Promise<void> {
  await page.context().setOffline(true);
  await expect(offlineHint(page)).toBeVisible();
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

// Die Seite trägt die Klasse der festen Höhe, und deren Media-Abfrage greift: der Hauptbereich ist
// dann eine Flex-Spalte, und die Hülle ist so hoch wie der Viewport, solange die Seite nicht als Ganzes
// scrollt (Rückfall bei zu wenig Höhe).
function hasFixedHeight(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const shell = document.querySelector('.app-shell--fixed-height');
    const main = document.querySelector('main.new-order');
    if (shell === null || main === null) return false;
    if (getComputedStyle(main).display !== 'flex') return false;
    const doc = document.scrollingElement ?? document.documentElement;
    const pageScrolls = doc.scrollHeight > doc.clientHeight + 1;
    return pageScrolls || Math.abs(parseFloat(getComputedStyle(shell).height) - innerHeight) <= 1;
  });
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

// Hat die Liste einen eigenen Scrollbereich? Läuft er über, findet `scrollerOf` ihn; passen alle Zeilen
// hinein, genügt ein Vorfahr mit `overflow-y: auto`, solange die Seite selbst nicht scrollt.
async function expectOwnScrollArea(page: Page, list: Locator, label: string): Promise<void> {
  if ((await scrollerOf(list)).found) return;
  const declared = await list.evaluate((element) => {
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
  expect(declared, `„${label}“ hat einen eigenen Scrollbereich`).toBe(true);
  expect(await hasFixedHeight(page), 'feste Höhe auf der Seite').toBe(true);
  expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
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

interface Visible {
  readonly top: number;
  readonly bottom: number;
  readonly elementTop: number;
  readonly elementBottom: number;
}

// Senkrechter sichtbarer Teil eines Elements: sein Rahmen, beschnitten von jedem Vorfahren, der nicht
// `overflow: visible` ist, und vom Viewport.
function visiblePart(locator: Locator): Promise<Visible> {
  return locator.evaluate((element): Visible => {
    const rect = element.getBoundingClientRect();
    let top = Math.max(rect.top, 0);
    let bottom = Math.min(rect.bottom, window.innerHeight);
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      if (node === document.body || node === document.documentElement) break;
      if (getComputedStyle(node).overflowY === 'visible') continue;
      const clip = node.getBoundingClientRect();
      top = Math.max(top, clip.top + node.clientTop);
      bottom = Math.min(bottom, clip.top + node.clientTop + node.clientHeight);
    }
    return { top, bottom, elementTop: rect.top, elementBottom: rect.bottom };
  });
}

// Das Element ist ganz zu sehen: weder von einem Scrollbereich noch vom Viewport noch von der Leiste
// unten abgeschnitten.
async function expectFullyVisible(page: Page, locator: Locator, label: string): Promise<void> {
  const part = await visiblePart(locator);
  const bottomLimit = await navTop(page);
  expect(part.top, `„${label}“ oben nicht abgeschnitten`).toBeLessThanOrEqual(part.elementTop + 1);
  expect(part.bottom, `„${label}“ unten nicht abgeschnitten`).toBeGreaterThanOrEqual(
    part.elementBottom - 1,
  );
  expect(part.elementBottom, `„${label}“ über der Leiste`).toBeLessThanOrEqual(bottomLimit + 1);
}

// Mindestens ein Streifen des Elements ist zu sehen (über der Leiste).
async function expectPartlyVisible(page: Page, locator: Locator, label: string): Promise<void> {
  const part = await visiblePart(locator);
  const bottom = Math.min(part.bottom, await navTop(page));
  expect(bottom - part.top, `„${label}“ mindestens teilweise zu sehen`).toBeGreaterThan(1);
}

// Ausschnitt, in dem die Liste in sich scrollt (ohne eigenen Bereich: die ganze Liste, die Seite
// scrollt dann als Ganzes). Gemessen bei `scrollTop = 0`: Höhe des sichtbaren Ausschnitts samt
// Innenabstand und die Unterkanten der ersten und zweiten Zeile, gezählt ab seiner Oberkante — so zählt
// der Innenabstand über der ersten Zeile mit.
interface ListClip {
  readonly clipHeight: number;
  readonly firstBottom: number;
  // Ohne zweite Zeile: 0.
  readonly secondBottom: number;
  // Klasse des beschneidenden Bereichs, für die Meldung.
  readonly area: string;
}

function listClip(list: Locator): Promise<ListClip> {
  return list.evaluate((element): ListClip => {
    const items = element.querySelectorAll(':scope > li');
    const first = items[0];
    if (first === undefined) throw new Error('keine Zeile');
    const second = items[1];
    for (
      let node: Element | null = element;
      node !== null && node !== document.body && node !== document.documentElement;
      node = node.parentElement
    ) {
      const overflowY = getComputedStyle(node).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'hidden') {
        node.scrollTop = 0;
        const clipTop = node.getBoundingClientRect().top + node.clientTop;
        return {
          clipHeight: node.clientHeight,
          firstBottom: first.getBoundingClientRect().bottom - clipTop,
          secondBottom: second === undefined ? 0 : second.getBoundingClientRect().bottom - clipTop,
          area: node.className,
        };
      }
    }
    const listTop = element.getBoundingClientRect().top;
    return {
      clipHeight: element.getBoundingClientRect().height,
      firstBottom: first.getBoundingClientRect().bottom - listTop,
      secondBottom: second === undefined ? 0 : second.getBoundingClientRect().bottom - listTop,
      area: '',
    };
  });
}

async function expectAtLeastTwoRows(list: Locator, label: string): Promise<void> {
  await expect(list.getByRole('listitem').nth(1)).toBeAttached();
  const { clipHeight, secondBottom, area } = await listClip(list);
  expect(secondBottom, `zwei Zeilen von „${label}“ gemessen`).toBeGreaterThan(0);
  expect(
    secondBottom,
    `„${label}“ zeigt die zweite Zeile ganz (Bereich „${area}“)`,
  ).toBeLessThanOrEqual(clipHeight + 1);
}

async function expectAtLeastOneRow(list: Locator, label: string): Promise<void> {
  await expect(list.getByRole('listitem').first()).toBeAttached();
  const { clipHeight, firstBottom, area } = await listClip(list);
  expect(firstBottom, `eine Zeile von „${label}“ gemessen`).toBeGreaterThan(0);
  expect(
    firstBottom,
    `„${label}“ zeigt die erste Zeile ganz (Bereich „${area}“)`,
  ).toBeLessThanOrEqual(clipHeight + 1);
}

// Das Element ist im Bild, oder es kommt durch Scrollen der Seite ganz ins Bild.
async function expectReachable(page: Page, locator: Locator, label: string): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  await expectFullyVisible(page, locator, label);
}

// Tippt auf die Mitte eines sichtbaren Knopfs, ohne dass Playwright vorher etwas ins Bild scrollt.
async function tapWhereVisible(page: Page, locator: Locator, label: string): Promise<void> {
  await expectFullyVisible(page, locator, label);
  const box = await boxOf(locator, label);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

// Scrollt den Bereich, in dem die Zeile liegt, so weit, dass sie unten bündig die letzte sichtbare
// Zeile ist.
async function scrollRowToBottomOfArea(row: Locator): Promise<void> {
  await row.evaluate((element) => {
    for (
      let node: Element | null = element.parentElement;
      node !== null && node !== document.body && node !== document.documentElement;
      node = node.parentElement
    ) {
      const overflowY = getComputedStyle(node).overflowY;
      if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
      const clip = node.getBoundingClientRect();
      const clipBottom = clip.top + node.clientTop + node.clientHeight;
      node.scrollTop += element.getBoundingClientRect().bottom - clipBottom;
      return;
    }
    throw new Error('die Zeile liegt in keinem Scrollbereich');
  });
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Neue Bestellung am Pilotgerät (1280 × 755) und oberhalb der Schwelle', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const typeLabel of ['Abholung', 'Lieferung'] as const) {
    test(`1280 × 755, ${typeLabel}: die feste Höhe greift — Karte und Treffer scrollen in sich, die Seite steht, „Weiter“ im Bild`, async ({
      page,
    }) => {
      await page.setViewportSize(PILOT);
      await signIn(page, seed);
      await openNewOrder(page, typeLabel);
      await variantButton(page, FUNGHI_LARGE).click();
      await expect(positionItems(page)).toHaveCount(1);

      expect(await hasFixedHeight(page), 'feste Höhe auf der Seite').toBe(true);
      await expectOwnScrollArea(page, pizzaList(page), 'Karte');
      expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
      expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
      await expectAtLeastTwoRows(pizzaList(page), 'Karte');
      await expectFullyVisible(page, nextButton(page), 'Weiter');

      await searchBox(page).fill('Pizza');
      await expect(hits(page).getByRole('listitem')).toHaveCount(4);
      await expectOwnScrollArea(page, hits(page), 'Treffer');
      expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
      await expectAtLeastTwoRows(hits(page), 'Treffer');
      await expectFullyVisible(page, searchBox(page), 'Suchfeld');
      await expectFullyVisible(page, nextButton(page), 'Weiter');
      expect(await pageScrollY(page), 'die Seite selbst hat nicht gescrollt').toBe(0);
    });
  }

  test('1280 × 755: eine Meldung der Hülle (Ausgang einer anderen Eingabe) verschiebt weder die Artikelzeilen noch „Weiter“ und bleibt für Vorleser eine Status-Meldung', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);

    // Eingabe A anlegen, die Antwort des Servers zurückhalten; währenddessen Eingabe B aufmachen.
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await ticket(page)
      .getByRole('textbox', { name: /^Rufnummer/ })
      .fill('+49 30 23125 713');
    await nextButton(page).click();
    await page.getByRole('textbox', { name: /^Name/ }).fill('Meldung Probe (erfunden)');
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => url.pathname === '/api/orders',
      async (route) => {
        if (route.request().method() !== 'POST') {
          await route.continue();
          return;
        }
        const response = await route.fetch();
        await released;
        await route.fulfill({ response });
      },
    );
    await page.getByRole('button', { name: 'Bestellung anlegen' }).click();
    await newDraftButton(page).click();
    await expect(categories(page)).toBeVisible();
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    expect(await hasFixedHeight(page), 'feste Höhe auf der Seite').toBe(true);

    const firstRow = pizzaList(page).getByRole('listitem').first();
    const rowBefore = await boxOf(firstRow, 'erste Artikelzeile');
    const nextBefore = await boxOf(nextButton(page), 'Weiter');

    release();
    const said = page
      .getByRole('region', { name: 'Hinweise zur Annahme' })
      .getByRole('status')
      .filter({ hasText: /^Bestellung .+ angelegt \(Abholung · …713\)\.$/ });
    await expect(said).toBeVisible();
    await expect(said.locator('.note')).toBeVisible();

    const rowAfter = await boxOf(firstRow, 'erste Artikelzeile');
    const nextAfter = await boxOf(nextButton(page), 'Weiter');
    expect(rowAfter.y, 'die erste Artikelzeile bleibt stehen').toBeCloseTo(rowBefore.y, 0);
    expect(nextAfter.y, '„Weiter“ bleibt stehen').toBeCloseTo(nextBefore.y, 0);
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
  });

  test('1280 × 755: der Offline-Hinweis verschiebt weder die Artikelzeilen noch „Weiter“', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    // Der Hinweis über klingelnde Bestellungen weicht offline dem Papier-Hinweis; geprüft wird dieser allein.
    await acknowledgeAll(page);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);

    const firstRow = pizzaList(page).getByRole('listitem').first();
    const rowBefore = await boxOf(firstRow, 'erste Artikelzeile');
    const nextBefore = await boxOf(nextButton(page), 'Weiter');

    await goOffline(page);
    const rowAfter = await boxOf(firstRow, 'erste Artikelzeile');
    const nextAfter = await boxOf(nextButton(page), 'Weiter');
    await page.context().setOffline(false);
    expect(rowAfter.y, 'die erste Artikelzeile bleibt stehen').toBeCloseTo(rowBefore.y, 0);
    expect(nextAfter.y, '„Weiter“ bleibt stehen').toBeCloseTo(nextBefore.y, 0);
  });

  test('1280 × 755, Lieferung mit acht Positionen und offline: Karte mindestens zwei Zeilen im eigenen Bereich, Positionen mindestens eine Zeile, „Weiter“ erreichbar', async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Lieferung');
    await addEightLines(page);
    await goOffline(page);

    expect(
      (await scrollerOf(pizzaList(page))).found,
      'die Karte scrollt in einem eigenen Bereich',
    ).toBe(true);
    await expectAtLeastTwoRows(pizzaList(page), 'Karte');
    expect(
      (await scrollerOf(positions(page))).found,
      'die Positionen scrollen in einem eigenen Bereich',
    ).toBe(true);
    await expectAtLeastOneRow(positions(page), 'Positionen');
    // Offline wird nichts angelegt (Papier, ADR 0013); neben dem Papier-Hinweis darf die Seite bei
    // Lieferung scrollbar werden — „Weiter“ muss nach dem Scrollen ganz im Bild stehen.
    await expectReachable(page, nextButton(page), 'Weiter');
    await page.context().setOffline(false);
  });

  // Rückfall: reicht die Höhe nicht, scrollt die Seite als Ganzes, und die Karte zeigt in ihrem eigenen
  // Bereich trotzdem mindestens zwei Zeilen.
  test('1280 × 560, Lieferung offline mit drei offenen Eingaben: Scrollbereiche vorhanden, Karte mindestens zwei Zeilen, „Weiter“ erreichbar', async ({
    page,
  }) => {
    // Die Eingaben bei ausreichender Höhe anlegen („+ Neue Bestellung“ legt den Fokus ins Suchfeld);
    // geprüft wird ohne fokussiertes Feld bei der kleinen Größe.
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await threeDraftsLastDelivery(page);
    await goOffline(page);
    await leaveField(page);
    await page.setViewportSize({ width: 1280, height: 560 });

    expect(await hasFixedHeight(page), 'feste Höhe auf der Seite').toBe(true);
    expect(
      (await scrollerOf(pizzaList(page))).found,
      'die Karte scrollt in einem eigenen Bereich',
    ).toBe(true);
    await expectAtLeastTwoRows(pizzaList(page), 'Karte');
    await expectReachable(page, nextButton(page), 'Weiter');
    await page.context().setOffline(false);
  });

  test('1280 × 755, Lieferung, Kunden-Schritt: der Bereich ist mindestens zwei Zeilen hoch', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    const panel = customerPanel(page);
    await expect(panel).toBeAttached();
    const measured = await panel.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        minHeight: style.minHeight,
        clipHeight: element.clientHeight,
        padding: parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
      };
    });
    expect(measured.minHeight, 'Untergrenze des Kunden-Schritts wirkt').not.toBe('0px');
    expect(
      measured.clipHeight,
      'der Kunden-Schritt zeigt mindestens zwei Zeilen samt Innenabstand',
    ).toBeGreaterThanOrEqual(2 * ROW_MIN + measured.padding - 1);
  });

  const AXE_SIZES = [
    { label: '1280 × 800', viewport: { width: 1280, height: 800 } },
    { label: '1280 × 755', viewport: PILOT },
  ] as const;

  for (const colorScheme of ['light', 'dark'] as const) {
    for (const size of AXE_SIZES) {
      // axe bei fester Höhe: Artikel-Schritt voll und Kunden-Schritt bei Lieferung.
      test(`axe ohne Verstöße bei ${size.label} mit acht Positionen und Treffern (${colorScheme})`, async ({
        page,
      }) => {
        test.slow();
        await page.setViewportSize(size.viewport);
        await signIn(page, seed);
        await page.emulateMedia({ colorScheme });
        await openNewOrder(page, 'Abholung');
        await addEightLines(page);
        await searchBox(page).fill('Pizza');
        await expect(hits(page).getByRole('listitem')).toHaveCount(4);

        await expectNoAxeViolations(page);
      });

      test(`axe ohne Verstöße bei ${size.label}, Lieferung im Kunden-Schritt (${colorScheme})`, async ({
        page,
      }) => {
        await page.setViewportSize(size.viewport);
        await signIn(page, seed);
        await page.emulateMedia({ colorScheme });
        await deliveryAtAddressStep(page);

        await expectNoAxeViolations(page);
      });
    }
  }

  test('1280 × 755 mit acht Positionen: per Tab fokussierte Artikel und Positionen zeigen den Fokus-Umriss ganz in ihrem Scrollbereich', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addEightLines(page);
    expect(await hasFixedHeight(page), 'feste Höhe auf der Seite').toBe(true);

    // Je vier Artikel und vier Positionen reichen als Nachweis; danach ist die Prüfung fertig. Die Runde
    // endet spätestens am Knopf „Weiter“ hinter den Positionen — ein beobachtbarer Endpunkt statt einer
    // festen Zahl von Tabs. Die Obergrenze zählt die fokussierbaren Stellen der Seite und ist nur eine
    // Sicherung gegen eine endlose Tabfolge, keine Annahme über den nötigen Weg.
    const WANT = 4;
    const focusStops = await page
      .locator('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')
      .count();
    await searchBox(page).focus();
    const focused = page.locator(':focus');
    const checked = { items: 0, ticket: 0 };
    for (let step = 0; step <= focusStops; step += 1) {
      await page.keyboard.press('Tab');
      const area = await focused.evaluate((element) => {
        const owner = element.closest('.items, .ticket__rest');
        if (owner === null) return null;
        const rect = owner.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return {
          kind: owner.classList.contains('items') ? ('items' as const) : ('ticket' as const),
          clipTop: rect.top + owner.clientTop,
          clipBottom: rect.top + owner.clientTop + owner.clientHeight,
          clipLeft: rect.left + owner.clientLeft,
          clipRight: rect.left + owner.clientLeft + owner.clientWidth,
          top: box.top,
          bottom: box.bottom,
          left: box.left,
          right: box.right,
          name: element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '',
        };
      });
      if (area === null) {
        // Außerhalb beider Scrollbereiche: Sind Artikel und Positionen durchlaufen, ist „Weiter“ dran.
        if (await nextButton(page).evaluate((el) => el === document.activeElement)) break;
        continue;
      }
      const label = `${area.kind}: ${area.name}`;
      expect(
        area.top - FOCUS_RING,
        `Fokus-Umriss von „${label}“ oben sichtbar`,
      ).toBeGreaterThanOrEqual(area.clipTop - 0.5);
      expect(
        area.bottom + FOCUS_RING,
        `Fokus-Umriss von „${label}“ unten sichtbar`,
      ).toBeLessThanOrEqual(area.clipBottom + 0.5);
      expect(
        area.left - FOCUS_RING,
        `Fokus-Umriss von „${label}“ links sichtbar`,
      ).toBeGreaterThanOrEqual(area.clipLeft - 0.5);
      expect(
        area.right + FOCUS_RING,
        `Fokus-Umriss von „${label}“ rechts sichtbar`,
      ).toBeLessThanOrEqual(area.clipRight + 0.5);
      checked[area.kind] += 1;
      if (checked.items >= WANT && checked.ticket >= WANT) break;
    }
    expect(checked.items, 'Artikel per Tab geprüft').toBeGreaterThanOrEqual(WANT);
    expect(checked.ticket, 'Positionen per Tab geprüft').toBeGreaterThanOrEqual(WANT);
    expect(await pageScrollY(page), 'die Seite selbst hat nicht gescrollt').toBe(0);
  });

  test('1280 × 600, Lieferung: Straßenvorschläge bei fester Höhe — Feld, erster und aktiver Vorschlag im Bild, die Seite steht', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await streetBox(page).fill('Lin');
    const options = streetSuggestions(page).getByRole('option');
    await expect(options.first()).toBeAttached();
    await expect(options.nth(1)).toBeAttached();

    await expectFullyVisible(page, streetBox(page), 'Straße');
    await expectFullyVisible(page, options.first(), 'erster Straßenvorschlag');

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(streetBox(page)).toHaveAttribute('aria-activedescendant', /.+/);
    const activeId = await streetBox(page).getAttribute('aria-activedescendant');
    if (activeId === null) throw new Error('kein aktiver Vorschlag');
    const active = page.locator(`[id="${activeId}"]`);

    await expectPartlyVisible(page, streetBox(page), 'Straße');
    await expectFullyVisible(page, active, 'aktiver Straßenvorschlag');
    expect(await pageScrollY(page), 'die Seite selbst hat nicht gescrollt').toBe(0);
  });

  test('1280 × 800 mit 16 Positionen: der Bedienhinweis „Position antippen für Extras und Notiz“ ist ohne Scrollen im Bild', async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addLinesWithNotes(page, 16);

    const hint = ticket(page).locator('.cart__hint');
    await expect(hint).toHaveText('Position antippen für Extras und Notiz.');
    await expectFullyVisible(page, hint, 'Bedienhinweis');
    expect(await pageScrollY(page), 'die Seite selbst hat nicht gescrollt').toBe(0);
  });

  test('1280 × 800: der Hinweis „momentan aus“ an der letzten sichtbaren Zeile der Karte ist ganz im Bild', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');

    const button = variantButton(page, DAILY_SPECIAL_SMALL);
    const row = pizzaList(page).getByRole('listitem').filter({ hasText: DAILY_SPECIAL_SMALL.item });
    await expect(row).toHaveCount(1);
    await scrollRowToBottomOfArea(row);
    await expectFullyVisible(page, row, 'Zeile Tagesangebot');

    await tapWhereVisible(page, button, 'Tagesangebot klein');
    const notice = row.locator('.item__blocked');
    await expect(notice).toContainText('Eine Alternative anbieten.');
    await expectFullyVisible(page, notice, 'Hinweis „momentan aus“');
    expect(await pageScrollY(page), 'die Seite selbst hat nicht gescrollt').toBe(0);
  });
});
