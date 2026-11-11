import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Locator, type Page, type Response } from '@playwright/test';

// Kalendertag der nächsten Öffnung laut Server (Europe/Berlin): An ihm gibt es immer ein Fenster. Heute kann im
// Testaufbau spät am Abend ein Feiertag sein; dann wäre der vorbelegte Tag zu Recht gesperrt.
async function openingDayOf(answer: Promise<Response>): Promise<string> {
  const body: unknown = await (await answer).json();
  let node: unknown = body;
  for (const key of ['time', 'now', 'reopens_at']) {
    if (typeof node !== 'object' || node === null || !(key in node)) {
      throw new Error('Vorschau ohne time.now.reopens_at');
    }
    node = Reflect.get(node, key);
  }
  if (typeof node !== 'string') throw new Error('reopens_at ist kein Text');
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(node));
}

// Modus „Tastatur offen“ auf „Neue Bestellung“ am Pilotgerät (Galaxy Tab S4 quer, Bildschirm 1280 × 800
// bei Pixeldichte 1,5; installierte App ohne Tastatur ≈ 1280 × 755, mit Tastatur ≈ 1280 × 400 CSS-Pixel).
// Hat ein Eingabefeld den Fokus und bleibt weniger als 600 px Höhe, zeigt die Seite nur, was beim Tippen
// zählt: Kopf, Bestellart, Schritte, Kategorien, Bedienhinweise und die Leiste „Ansichten“ sind weg, das
// Suchfeld steht oben, Treffer und Positionen rollen in sich, „Weiter“ und „Eingabe verwerfen“ bleiben im
// Bild, die Seite selbst scrollt nicht. Im Kunden-Schritt bleiben Felder, Straßenvorschläge und Zettel.
// Schließt die Tastatur (Höhe wieder groß oder Fokus weg), kommt alles zurück. Dazu, unabhängig vom
// Modus: der Schritt „1 Artikel“ bricht ab 1100 px Breite nicht um.
//
// Grenze dieser Tests: Playwright hat keine Bildschirmtastatur. Die offene Tastatur wird nachgestellt,
// indem der Viewport auf die gemessene Resthöhe verkleinert wird, während ein Feld den Fokus hat. Wie
// schnell die echte Tastatur aufgeht, ob der Wechsel flackert und wie TalkBack den Modus vorliest, lässt
// sich nur am Gerät prüfen. Geräte-Code und PIN kommen aus der Seed-Ausgabe. Keine festen Wartezeiten.
// Namen und Rufnummern erfunden.

// Auf Dateiebene: das Gerät bringt `defaultBrowserType` mit, das nur hier oder in der Konfiguration
// gesetzt werden darf.
test.use({
  ...devices['Galaxy Tab S4'],
  viewport: { width: 1280, height: 755 },
  deviceScaleFactor: 1.5,
});

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

interface Size {
  readonly width: number;
  readonly height: number;
}

// Installierte App ohne Tastatur.
const PILOT: Size = { width: 1280, height: 755 };

// Mit offener Tastatur: am Pilotgerät gemessen, und ein etwas schmaleres Tablet mit etwas mehr Rest.
const KEYBOARD_SIZES = [
  { label: '1280 × 400', size: { width: 1280, height: 400 } },
  { label: '1138 × 470', size: { width: 1138, height: 470 } },
] as const;

const KEYBOARD: Size = { width: 1280, height: 400 };

// --target-min aus tokens.css: das kleinste volle Tippziel. Die Leiste unten ist mindestens so hoch.
const TARGET_MIN = 52;

// Fokus-Umriss aus bausteine.css: 3 px Linie mit 3 px Abstand.
const FOCUS_RING = 6;

const PREVIEW_OFFLINE_TEXT = 'Summe ohne Verbindung nicht verfügbar. Keinen Betrag nennen.';

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geräte-Code und eine Annahme-Person aus der Ausgabe.
function seedAndRead(command = 'pnpm seed'): SeedData {
  const out = execSync(command, { cwd: repoRoot, encoding: 'utf8' });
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

// Öffnet „Neue Bestellung“ über den Kopfknopf der Bestellart und wartet auf die geladene Karte. Der
// Fokus steht danach im Suchfeld (am Gerät geht dabei die Tastatur auf).
async function openNewOrder(page: Page, typeLabel: OrderTypeLabel): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: new RegExp(typeLabel) }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Neue Bestellung' })).toBeAttached();
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
  await expect(searchBox(page)).toBeFocused();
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

function discardButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Eingabe verwerfen' });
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

function banner(page: Page): Locator {
  return page.getByRole('banner');
}

function orderTypeSwitch(page: Page): Locator {
  return page.getByRole('main').getByRole('group', { name: 'Bestellart' });
}

function steps(page: Page): Locator {
  return page.getByRole('tablist', { name: 'Schritte' });
}

function itemsStep(page: Page): Locator {
  return steps(page).getByRole('tab', { name: /Artikel/ });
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

function editHint(page: Page): Locator {
  return page.getByText('Position antippen für Extras und Notiz');
}

interface Variant {
  readonly number: string;
  readonly item: string;
  readonly size: string;
}

// Wählbare Größen der Seed-Karte, Kategorie „Pizza“.
const PIZZA_VARIANTS: readonly Variant[] = [
  { number: '1', item: 'Pizza Margherita (erfunden)', size: 'klein' },
  { number: '1', item: 'Pizza Margherita (erfunden)', size: 'groß' },
  { number: '2', item: 'Pizza Salami (erfunden)', size: 'klein' },
  { number: '2', item: 'Pizza Salami (erfunden)', size: 'groß' },
  { number: '23', item: 'Pizza Funghi (erfunden)', size: 'klein' },
  { number: '23', item: 'Pizza Funghi (erfunden)', size: 'groß' },
];

const FUNGHI_LARGE: Variant = { number: '23', item: 'Pizza Funghi (erfunden)', size: 'groß' };

// Liefer-Ort der Seed-Daten, dessen Mindestbestellwert über einer Pizza liegt.
const ALTDORF = 'Altdorf (erfunden)';
// Der Eintrag der Zonenauswahl: Name, PLZ dahinter (ADR 0053).
const ALTDORF_OPTION = `${ALTDORF} · 99911`;

function variantButton(page: Page, variant: Variant): Locator {
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  const name = new RegExp(
    `^${variant.number} ${variant.item.replace(/[()]/g, '\\$&')}, ${variant.size} `,
  );
  // Nur in der Karte bzw. den Treffern: eine Position mit Notiz auf dem Zettel beginnt genauso.
  return page.getByRole('tabpanel').getByRole('button', { name });
}

// Lieferung mit Funghi groß im Schritt „Kunde und Adresse“ (ohne Tastatur).
async function deliveryAtAddressStep(page: Page): Promise<void> {
  await openNewOrder(page, 'Lieferung');
  await variantButton(page, FUNGHI_LARGE).click();
  await expect(positionItems(page)).toHaveCount(1);
  await nextButton(page).click();
  await expect(placeField(page)).toBeAttached();
}

// Die Tastatur geht auf: das Feld hat den Fokus, die sichtbare Höhe schrumpft.
async function openKeyboard(page: Page, field: Locator, size: Size = KEYBOARD): Promise<void> {
  await field.focus();
  await expect(field).toBeFocused();
  await page.setViewportSize(size);
}

// Scrollt das Dokument selbst (die ganze Seite)?
function pageScrolls(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement;
    return doc.scrollHeight > doc.clientHeight + 1;
  });
}

function pageScrollY(page: Page): Promise<number> {
  return page.evaluate(() => window.scrollY);
}

// Die Liste hat einen eigenen Scrollbereich unterhalb der Seite (ein Vorfahr mit `overflow-y: auto`
// oder `scroll`), und die Seite selbst scrollt nicht.
async function expectOwnScrollArea(page: Page, list: Locator, label: string): Promise<void> {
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
  expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
}

interface Visible {
  readonly top: number;
  readonly bottom: number;
  readonly elementTop: number;
  readonly elementBottom: number;
}

// Senkrechter sichtbarer Teil eines Elements: sein Rahmen samt Rand `margin` rundum (der Fokus-Umriss),
// beschnitten von jedem Vorfahren, der nicht `overflow: visible` ist, und vom Viewport. `elementTop`
// und `elementBottom` schließen den Rand ein.
function visiblePart(locator: Locator, margin = 0): Promise<Visible> {
  return locator.evaluate((element, ring): Visible => {
    const rect = element.getBoundingClientRect();
    const elementTop = rect.top - ring;
    const elementBottom = rect.bottom + ring;
    let top = Math.max(elementTop, 0);
    let bottom = Math.min(elementBottom, window.innerHeight);
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      if (node === document.body || node === document.documentElement) break;
      if (getComputedStyle(node).overflowY === 'visible') continue;
      const clip = node.getBoundingClientRect();
      top = Math.max(top, clip.top + node.clientTop);
      bottom = Math.min(bottom, clip.top + node.clientTop + node.clientHeight);
    }
    return { top, bottom, elementTop, elementBottom };
  }, margin);
}

// Oberkante der festen Leiste unten; ohne sichtbare Leiste der untere Rand des Viewports.
async function navTop(page: Page): Promise<number> {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('kein Viewport');
  // Nicht im Baum (Modus „Tastatur offen“): `boundingBox()` würde auf sie warten statt `null` zu liefern.
  if ((await navBar(page).count()) === 0) return viewport.height;
  const nav = await navBar(page).boundingBox();
  return nav === null ? viewport.height : Math.min(nav.y, viewport.height);
}

// Das Element ist ganz zu sehen: weder von einem Scrollbereich noch vom Viewport noch von der Leiste
// unten abgeschnitten. Mit `margin` zählt ein Rand rundum mit (der Fokus-Umriss).
async function expectFullyVisible(
  page: Page,
  locator: Locator,
  label: string,
  margin = 0,
): Promise<void> {
  await expect(locator, `„${label}“ sichtbar`).toBeVisible();
  const part = await visiblePart(locator, margin);
  const bottomLimit = await navTop(page);
  expect(part.top, `„${label}“ oben nicht abgeschnitten`).toBeLessThanOrEqual(part.elementTop + 1);
  expect(part.bottom, `„${label}“ unten nicht abgeschnitten`).toBeGreaterThanOrEqual(
    part.elementBottom - 1,
  );
  expect(part.elementBottom, `„${label}“ über der Leiste`).toBeLessThanOrEqual(bottomLimit + 1);
}

// Ausschnitt, in dem die Liste in sich scrollt, gemessen bei `scrollTop = 0`: Höhe des sichtbaren
// Ausschnitts und Unterkante der zweiten Zeile, gezählt ab seiner Oberkante.
interface ListClip {
  readonly clipHeight: number;
  readonly secondBottom: number;
  readonly area: string;
}

function listClip(list: Locator): Promise<ListClip> {
  return list.evaluate((element): ListClip => {
    const second = element.querySelectorAll(':scope > li')[1];
    if (second === undefined) throw new Error('keine zweite Zeile');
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
          secondBottom: second.getBoundingClientRect().bottom - clipTop,
          area: node.className,
        };
      }
    }
    const listTop = element.getBoundingClientRect().top;
    return {
      clipHeight: Math.min(element.getBoundingClientRect().height, window.innerHeight - listTop),
      secondBottom: second.getBoundingClientRect().bottom - listTop,
      area: '',
    };
  });
}

async function expectAtLeastTwoRows(list: Locator, label: string): Promise<void> {
  await expect(list.getByRole('listitem').nth(1)).toBeAttached();
  const { clipHeight, secondBottom, area } = await listClip(list);
  expect(
    secondBottom,
    `„${label}“ zeigt die zweite Zeile ganz (Bereich „${area}“)`,
  ).toBeLessThanOrEqual(clipHeight + 1);
}

// Nichts außer Suchfeld, Treffern und Zettel: Kopf, Bestellart, Schritte, Kategorien, Bedienhinweise
// und die Leiste sind nicht zu sehen.
async function expectTypingOnly(page: Page): Promise<void> {
  await expect(banner(page), 'Kopfzeile').toBeHidden();
  await expect(orderTypeSwitch(page), 'Bestellart').toBeHidden();
  await expect(steps(page), 'Schritte').toBeHidden();
  await expect(categories(page), 'Kategorien').toBeHidden();
  await expect(navBar(page), 'Leiste „Ansichten“').toBeHidden();
  await expect(editHint(page), 'Bedienhinweis am Zettel').toBeHidden();
}

// Alles wieder da, wie ohne Tastatur.
async function expectEverythingBack(page: Page): Promise<void> {
  await expect(banner(page), 'Kopfzeile').toBeVisible();
  await expect(orderTypeSwitch(page), 'Bestellart').toBeVisible();
  await expect(steps(page), 'Schritte').toBeVisible();
  await expect(categories(page), 'Kategorien').toBeVisible();
  await expect(navBar(page), 'Leiste „Ansichten“').toBeVisible();
}

// Der Platz der Leiste unten ist frei: der Hauptbereich reicht bis an den unteren Rand, es bleibt
// weniger als ein Tippziel Abstand (die Leiste wäre mindestens so hoch).
async function expectNavSpaceGone(page: Page): Promise<void> {
  const gap = await page.evaluate(() => {
    const main = document.querySelector('main.new-order');
    if (main === null) throw new Error('kein main.new-order');
    return window.innerHeight - main.getBoundingClientRect().bottom;
  });
  expect(gap, 'kein Platz mehr für die Leiste unten reserviert').toBeLessThan(TARGET_MIN);
}

// Bricht der Text im Element in eine zweite Zeile um? Ja, wenn ein Stück Text erst unterhalb der
// Unterkante eines anderen beginnt.
function wraps(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
    if (rects.length === 0) throw new Error('kein Text gemessen');
    const lowestBottom = Math.min(...rects.map((rect) => rect.bottom));
    const highestTop = Math.max(...rects.map((rect) => rect.top));
    return highestTop >= lowestBottom - 1;
  });
}

let seed: SeedData;

test.describe('Annahme · Neue Bestellung mit offener Bildschirmtastatur', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const { label, size } of KEYBOARD_SIZES) {
    test(`${label}, Suchfeld fokussiert: nur Suchfeld, Karte und Zettel; die Seite steht`, async ({
      page,
    }) => {
      await page.setViewportSize(PILOT);
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await variantButton(page, FUNGHI_LARGE).click();
      await expect(positionItems(page)).toHaveCount(1);
      await openKeyboard(page, searchBox(page), size);

      await expectTypingOnly(page);
      await expectNavSpaceGone(page);
      await expectFullyVisible(page, searchBox(page), 'Suchfeld');
      const searchTop = await searchBox(page).evaluate((el) => el.getBoundingClientRect().top);
      expect(searchTop, 'Suchfeld steht oben').toBeLessThan(size.height / 4);

      await expectOwnScrollArea(page, pizzaList(page), 'Karte');
      await expectAtLeastTwoRows(pizzaList(page), 'Karte');
      await expect(ticket(page)).toBeVisible();
      await expectFullyVisible(page, nextButton(page), 'Weiter');
      await expectFullyVisible(page, discardButton(page), 'Eingabe verwerfen');
      expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
      expect(await pageScrollY(page), 'die Seite selbst hat nicht gescrollt').toBe(0);
    });

    test(`${label}, Suche „Pizza“: Treffer im eigenen Bereich unter dem Suchfeld, mindestens zwei Zeilen`, async ({
      page,
    }) => {
      await page.setViewportSize(PILOT);
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await openKeyboard(page, searchBox(page), size);
      await searchBox(page).fill('Pizza');
      await expect(hits(page).getByRole('listitem')).toHaveCount(4);

      await expectTypingOnly(page);
      await expectFullyVisible(page, searchBox(page), 'Suchfeld');
      const [searchBottom, hitsTop] = await Promise.all([
        searchBox(page).evaluate((el) => el.getBoundingClientRect().bottom),
        hits(page).evaluate((el) => el.getBoundingClientRect().top),
      ]);
      expect(hitsTop, 'Treffer unter dem Suchfeld').toBeGreaterThanOrEqual(searchBottom);
      await expectOwnScrollArea(page, hits(page), 'Treffer');
      await expectAtLeastTwoRows(hits(page), 'Treffer');
      await expectFullyVisible(page, nextButton(page), 'Weiter');
      expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    });
  }

  test('1280 × 400: Tipps auf Treffer lassen den Modus stehen; Positionen rollen im Zettel, die zuletzt getippte ganz im Bild, „Weiter“ und „Eingabe verwerfen“ im Bild', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await openKeyboard(page, searchBox(page));
    await searchBox(page).fill('Pizza');
    await expect(hits(page).getByRole('listitem')).toHaveCount(4);
    await expectTypingOnly(page);

    let count = 0;
    for (const variant of PIZZA_VARIANTS) {
      await variantButton(page, variant).click();
      count += 1;
      await expect(positionItems(page)).toHaveCount(count);
      await expect(searchBox(page), 'Suchfeld behält den Fokus').toBeFocused();
      await expect(banner(page), 'Modus bleibt nach dem Tipp').toBeHidden();
    }

    await expectTypingOnly(page);
    await expectOwnScrollArea(page, positions(page), 'Positionen');
    // Sechs Positionen passen nicht in 400 px: die zuletzt getippte rollt im Zettel ins Bild.
    await expectFullyVisible(page, positionItems(page).last(), 'zuletzt getippte Position');
    await expectFullyVisible(page, nextButton(page), 'Weiter');
    await expectFullyVisible(page, discardButton(page), 'Eingabe verwerfen');
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
  });

  test('Tastatur schließt (Höhe wieder 755 px, Fokus bleibt im Suchfeld): alles kommt zurück', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await openKeyboard(page, searchBox(page));
    await expectTypingOnly(page);

    await page.setViewportSize(PILOT);

    await expectEverythingBack(page);
    await expect(searchBox(page)).toBeFocused();
  });

  test('Fokus verlässt das Feld bei 400 px: alles kommt zurück', async ({ page }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await openKeyboard(page, searchBox(page));
    await expectTypingOnly(page);

    await searchBox(page).blur();
    await expect(searchBox(page)).not.toBeFocused();

    await expectEverythingBack(page);
  });

  test('1280 × 400, Lieferung im Kunden-Schritt: ohne Bestellart und Schritte; Straße und zwei Vorschläge im Bild, Zettel bleibt', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await deliveryAtAddressStep(page);
    await openKeyboard(page, streetBox(page));
    await streetBox(page).fill('Lin');
    const options = streetSuggestions(page).getByRole('option');
    await expect(options.nth(1)).toBeAttached();

    await expect(banner(page), 'Kopfzeile').toBeHidden();
    await expect(orderTypeSwitch(page), 'Bestellart').toBeHidden();
    await expect(steps(page), 'Schritte').toBeHidden();
    await expect(navBar(page), 'Leiste „Ansichten“').toBeHidden();
    await expectFullyVisible(page, streetBox(page), 'Straße');
    await expectFullyVisible(page, options.first(), 'erster Straßenvorschlag');
    await expectFullyVisible(page, options.nth(1), 'zweiter Straßenvorschlag');
    await expect(ticket(page)).toBeVisible();
    await expectFullyVisible(page, discardButton(page), 'Eingabe verwerfen');
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
  });

  // Der Tipp nimmt dem Suchfeld den Fokus; der Modus endet dabei. Der Knopf darf unter dem Finger nicht
  // wegspringen, sonst trifft der Tipp etwas anderes und nichts geschieht.
  for (const { label, size } of KEYBOARD_SIZES) {
    test(`${label}: ein Tipp auf „Weiter“ bei offener Tastatur führt in den Kunden-Schritt`, async ({
      page,
    }) => {
      await page.setViewportSize(PILOT);
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await variantButton(page, FUNGHI_LARGE).click();
      await expect(positionItems(page)).toHaveCount(1);
      await openKeyboard(page, searchBox(page), size);
      await expectTypingOnly(page);

      await nextButton(page).tap();

      await expect(page.getByRole('textbox', { name: /^Name/ })).toBeAttached();
      await expect(steps(page).getByRole('tab', { name: /Kunde/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
  }

  // Jede Ablehnung bleibt sichtbar: Bedienhinweise am Zettel fallen im Modus weg, der Grund neben den
  // Beträgen nicht.
  test('1280 × 400, Lieferung unter dem Mindestwert: der Grund „Unter dem Mindestbestellwert von …“ ist ganz im Bild', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await deliveryAtAddressStep(page);
    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 871');
    await page.getByRole('textbox', { name: /^Name/ }).fill('Tastaturprobe Mindestwert (erfunden)');
    await streetBox(page).fill('Linienweg (erfunden)');
    await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
    await placeField(page).selectOption({ label: ALTDORF_OPTION });
    const reason = ticket(page).getByText(/^Unter dem Mindestbestellwert von /);
    await expect(reason).toBeVisible();

    await openKeyboard(page, page.getByRole('textbox', { name: /^Hausnummer/ }));
    await expect(banner(page), 'Kopfzeile').toBeHidden();
    await expect(steps(page), 'Schritte').toBeHidden();

    await expectFullyVisible(page, reason, 'Grund neben den Beträgen');
  });

  // Der Stand der Summe ist Pflichtinhalt des Zettels und bleibt im Modus stehen; ausgeblendet werden
  // nur Bedienhinweise.
  test('1280 × 400, Verbindung weg: „Keinen Betrag nennen“ am Zettel ist ganz im Bild', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await openKeyboard(page, searchBox(page));
    await expectTypingOnly(page);

    await page.context().setOffline(true);
    const hint = ticket(page).getByText(PREVIEW_OFFLINE_TEXT);
    await expect(hint).toBeAttached();

    await expectFullyVisible(page, hint, 'Hinweis ohne Verbindung');
  });

  test('1280 × 400 mit Position: die Summe steht im Zettel', async ({ page }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);
    await openKeyboard(page, searchBox(page));
    await expectTypingOnly(page);

    await expectFullyVisible(page, ticket(page).getByText('Summe', { exact: true }), 'Summe');
  });

  test('1280 × 400 mit Position, Summe noch unterwegs: „Summe wird berechnet …“ ist ganz im Bild', async ({
    page,
  }) => {
    // Die Vorschau bleibt unbeantwortet, solange der Test läuft.
    await page.route('**/api/orders/preview', () => undefined);
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await openKeyboard(page, searchBox(page));
    await searchBox(page).fill('Funghi');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await expectTypingOnly(page);
    const pending = ticket(page).getByText('Summe wird berechnet …');
    await expect(pending).toBeAttached();

    await expectFullyVisible(page, pending, 'Summe wird berechnet');
  });

  // Zwischen 520 und 600 px treffen feste Höhe und Modus zusammen.
  test('1280 × 560, Suchfeld fokussiert: Kopf weg, die Seite steht, Treffer im eigenen Bereich mit mindestens zwei Zeilen, „Weiter“ im Bild', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await openKeyboard(page, searchBox(page), { width: 1280, height: 560 });
    await searchBox(page).fill('Pizza');
    await expect(hits(page).getByRole('listitem')).toHaveCount(4);

    await expectTypingOnly(page);
    await expectOwnScrollArea(page, hits(page), 'Treffer');
    await expectAtLeastTwoRows(hits(page), 'Treffer');
    await expectFullyVisible(page, nextButton(page), 'Weiter');
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
  });

  test('1280 × 400: Tab vom Suchfeld auf den nächsten Knopf beendet den Modus, der Knopf steht samt Fokus-Umriss im Bild', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await openKeyboard(page, searchBox(page));
    await expectTypingOnly(page);

    await page.keyboard.press('Tab');
    const focused = page.locator(':focus');
    expect(await focused.evaluate((element) => element.tagName), 'ein Knopf hat den Fokus').toBe(
      'BUTTON',
    );
    await expect(banner(page), 'Modus beendet, der Kopf ist zurück').toBeVisible();

    await expectFullyVisible(page, focused, 'fokussierter Knopf', FOCUS_RING);
  });

  test('1280 × 400, Positionsblatt: Notiz und „Fertig“ im Bild, danach steht der Fokus sichtbar auf der Position', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await openKeyboard(page, searchBox(page));
    await expectTypingOnly(page);

    const lineButton = ticket(page).getByRole('button', { name: /: Extras und Notiz$/ });
    await lineButton.click();
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    const note = sheet.getByRole('textbox', { name: /^Notiz/ });
    await note.focus();
    await expect(note).toBeFocused();
    await note.fill('Tastaturprobe (erfunden)');

    await expectFullyVisible(page, note, 'Notiz');
    const done = sheet.getByRole('button', { name: 'Fertig' });
    await expectFullyVisible(page, done, 'Fertig');

    await done.click();
    await expect(sheet).toBeHidden();
    await expect(lineButton).toBeFocused();
    await expectFullyVisible(page, lineButton, 'Position mit Fokus', FOCUS_RING);
  });

  test('1138 × 470: eine Position mit zweizeiligem Namen ist im Zettel nicht angeschnitten', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1138, height: 755 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);
    await openKeyboard(page, searchBox(page), { width: 1138, height: 470 });
    await expectTypingOnly(page);

    const line = positionItems(page).first();
    expect(await wraps(line.locator('.cart__name')), 'der Name bricht in zwei Zeilen um').toBe(
      true,
    );
    await expectFullyVisible(page, line, 'Position');

    // Der eigene Bereich der Positionen ist an seinem Anfang hoch genug für die ganze Zeile: weder oben
    // noch unten angeschnitten, ohne dass erst gerollt werden muss.
    const measured = await line.evaluate((element) => {
      for (
        let node: Element | null = element.parentElement;
        node !== null && node !== document.body && node !== document.documentElement;
        node = node.parentElement
      ) {
        const overflowY = getComputedStyle(node).overflowY;
        if (overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'hidden') continue;
        node.scrollTop = 0;
        const clipTop = node.getBoundingClientRect().top + node.clientTop;
        const rect = element.getBoundingClientRect();
        return {
          area: node.className,
          clipHeight: node.clientHeight,
          lineHeight: rect.height,
          top: rect.top - clipTop,
          bottom: rect.bottom - clipTop,
        };
      }
      return null;
    });
    if (measured === null) throw new Error('die Positionen haben keinen eigenen Bereich');
    expect(
      measured.clipHeight,
      `Ausschnitt („${measured.area}“) mindestens so hoch wie die Position`,
    ).toBeGreaterThanOrEqual(measured.lineHeight);
    expect(measured.top, 'Position oben nicht angeschnitten').toBeGreaterThanOrEqual(-1);
    expect(measured.bottom, 'Position unten nicht angeschnitten').toBeLessThanOrEqual(
      measured.clipHeight + 1,
    );
  });

  // Ein Hinweis der Hülle (Ausgang einer anderen Eingabe) schwebt im Modus über der Seite; der
  // Offline-Hinweis der Seite bleibt dabei ganz lesbar.
  test('1280 × 400 offline: eine Meldung der Hülle überdeckt den Hinweis „Keine Verbindung.“ nicht', async ({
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
      .fill('+49 30 23125 872');
    await nextButton(page).click();
    await page.getByRole('textbox', { name: /^Name/ }).fill('Tastaturprobe Meldung (erfunden)');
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
    await page
      .getByRole('banner')
      .getByRole('button', { name: 'Neue Bestellung', exact: true })
      .click();
    await expect(categories(page)).toBeVisible();
    await openKeyboard(page, searchBox(page));
    await expectTypingOnly(page);

    await page.context().setOffline(true);
    const offlineNote = page.getByRole('main').locator('.note', { hasText: 'Keine Verbindung.' });
    await expect(offlineNote).toBeVisible();

    release();
    const said = page
      .getByRole('region', { name: 'Hinweise zur Annahme' })
      .getByRole('status')
      .filter({ hasText: /angelegt/ });
    await expect(said.locator('.note')).toBeVisible();

    await expectFullyVisible(page, offlineNote, 'Hinweis „Keine Verbindung.“');
    const [noteBox, saidBox] = await Promise.all([
      offlineNote.boundingBox(),
      said.locator('.note').boundingBox(),
    ]);
    if (noteBox === null || saidBox === null) throw new Error('keine Fläche gemessen');
    const overlap =
      noteBox.x < saidBox.x + saidBox.width &&
      saidBox.x < noteBox.x + noteBox.width &&
      noteBox.y < saidBox.y + saidBox.height &&
      saidBox.y < noteBox.y + noteBox.height;
    expect(overlap, 'Meldung und Offline-Hinweis überschneiden sich nicht').toBe(false);
  });

  test('1280 × 400, Lieferung im Kunden-Schritt, Fokus in der Rufnummer: Formathinweis, „Bestellung anlegen“ und „Eingabe verwerfen“ im Bild, die Seite steht', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await deliveryAtAddressStep(page);
    const phone = page.getByRole('textbox', { name: /^Rufnummer/ });
    await openKeyboard(page, phone);
    await expect(banner(page), 'Kopfzeile').toBeHidden();

    await expectFullyVisible(page, page.getByText(/^ohne Vorwahl/), 'Formathinweis der Rufnummer');
    await expectFullyVisible(
      page,
      ticket(page).getByRole('button', { name: 'Bestellung anlegen' }),
      'Bestellung anlegen',
    );
    await expectFullyVisible(page, discardButton(page), 'Eingabe verwerfen');
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße bei 1280 × 400 offline (${colorScheme})`, async ({ page }) => {
      await page.setViewportSize(PILOT);
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await openNewOrder(page, 'Abholung');
      await variantButton(page, FUNGHI_LARGE).click();
      await expect(positionItems(page)).toHaveCount(1);
      await openKeyboard(page, searchBox(page));
      await expectTypingOnly(page);
      await page.context().setOffline(true);
      await expect(
        page.getByRole('main').locator('.note', { hasText: 'Keine Verbindung.' }),
      ).toBeVisible();

      await expectNoAxeViolations(page);
    });
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße bei 1280 × 400 mit Treffern (${colorScheme})`, async ({ page }) => {
      await page.setViewportSize(PILOT);
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await openNewOrder(page, 'Abholung');
      await variantButton(page, FUNGHI_LARGE).click();
      await expect(positionItems(page)).toHaveCount(1);
      await openKeyboard(page, searchBox(page));
      await searchBox(page).fill('Pizza');
      await expect(hits(page).getByRole('listitem')).toHaveCount(4);
      await expectTypingOnly(page);

      await expectNoAxeViolations(page);
    });

    test(`axe ohne Verstöße bei 1280 × 400, Lieferung im Kunden-Schritt (${colorScheme})`, async ({
      page,
    }) => {
      await page.setViewportSize(PILOT);
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await deliveryAtAddressStep(page);
      await openKeyboard(page, streetBox(page));
      await expect(steps(page), 'Schritte').toBeHidden();

      await expectNoAxeViolations(page);
    });
  }
});

test.describe('Annahme · Schritt „1 Artikel“ ab 1100 px Breite einzeilig', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  const WIDE_SIZES = [
    { label: '1280 × 755', size: PILOT },
    { label: '1138 × 712', size: { width: 1138, height: 712 } },
    { label: '1100 × 712', size: { width: 1100, height: 712 } },
  ] as const;

  for (const { label, size } of WIDE_SIZES) {
    test(`${label}: „1 Artikel“ bricht nicht um, bei Abholung und Lieferung`, async ({ page }) => {
      await page.setViewportSize(size);
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await expect(itemsStep(page)).toBeVisible();
      expect(await wraps(itemsStep(page)), '„1 Artikel“ einzeilig (Abholung)').toBe(false);

      await orderTypeSwitch(page).getByRole('button', { name: 'Lieferung' }).click();
      await expect(
        orderTypeSwitch(page).getByRole('button', { name: 'Lieferung' }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(await wraps(itemsStep(page)), '„1 Artikel“ einzeilig (Lieferung)').toBe(false);
    });
  }
});

test.describe('Annahme · Tastatur offen außerhalb der Öffnungszeit', () => {
  test.beforeAll(() => {
    seed = seedAndRead('pnpm seed:closed');
  });

  test.afterAll(() => {
    seedAndRead();
  });

  test('1280 × 400, Abholung im Kunden-Schritt, Fokus im Namen: der Grund bleibt am Knopf, „Bestellung anlegen“ im Bild, die Seite steht', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    const firstPreview = page.waitForResponse((res) => res.url().endsWith('/api/orders/preview'));
    await variantButton(page, FUNGHI_LARGE).click();
    const openingDay = await openingDayOf(firstPreview);
    await expect(positionItems(page)).toHaveCount(1);
    await expect(page.getByRole('main').locator('.note--error')).toBeVisible();
    await nextButton(page).click();
    await page.locator('.timebox').getByLabel('Datum').fill(openingDay);
    await openKeyboard(page, page.getByRole('textbox', { name: /^Name/ }));
    await expect(banner(page), 'Kopfzeile').toBeHidden();

    const blocked = ticket(page).locator('.ticket__foot > .blocked');
    // Geschlossen ist die Vorbestellung vorgewählt: Sie wartet auf die Uhrzeit.
    await expect(blocked).toHaveText('Erst die Uhrzeit wählen.');
    await expectFullyVisible(page, blocked, 'Grund am Knopf');
    await expectFullyVisible(
      page,
      ticket(page).getByRole('button', { name: 'Bestellung anlegen' }),
      'Bestellung anlegen',
    );
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
  });

  test('1280 × 400, Abholung, Fokus im Suchfeld: Suchfeld und zwei Artikelzeilen im Bild, die Seite steht', async ({
    page,
  }) => {
    await page.setViewportSize(PILOT);
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(page.getByRole('main').locator('.note--error')).toBeVisible();
    await openKeyboard(page, searchBox(page));

    await expectTypingOnly(page);
    await expectAtLeastTwoRows(pizzaList(page), 'Karte');
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
  });
});
