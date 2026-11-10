import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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

// Feste Höhe von „Neue Bestellung“ auf dem Tablet im Querformat (Galaxy Tab S4, Chromium) in besonderen
// Zuständen: umbrechender Schritt-Reiter bei Lieferung, schmaleres Querformat, Offline-Hinweis, drei
// offene Eingaben, neue Positionen bei vollem Zettel, Mengen-Grenze, Straßenvorschläge, Mindestwert,
// Rufnummer, Bestätigung, sehr niedrige Höhen und die Beschriftung des Suchfelds. Maßstab: was
// gebraucht wird, ist ohne Suchen im Bild; eine Artikelliste zeigt immer mindestens zwei Zeilen; reicht
// der Platz nicht, scrollt die Seite als Ganzes. Die feste Höhe gilt erst über 1100 × 520: darunter
// (… × 470, kleines Fenster oder starker Zoom, ohne Tastatur) scrollt die Seite als Ganzes; dort gilt
// „erreichbar“ statt „steht“. Hat dabei ein Feld den Fokus, gilt die Tastatur als offen (Modus „Tastatur
// offen“, tastatur-offen.spec.ts); die Fälle hier nehmen den Fokus deshalb vor dem Prüfen aus dem Feld —
// außer beim Straßenfeld, das nur beim Tippen Vorschläge zeigt. Geräte-Code und PIN kommen aus der
// Seed-Ausgabe. Keine festen Wartezeiten. Namen und Rufnummern erfunden.

// Auf Dateiebene: das Gerät bringt `defaultBrowserType` mit, das nur hier oder in der Konfiguration
// gesetzt werden darf.
test.use({ ...devices['Galaxy Tab S4'] });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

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

function positionItems(page: Page): Locator {
  return positions(page).getByRole('listitem');
}

function nextButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: /^Weiter/ });
}

function createButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: 'Bestellung anlegen' });
}

function discardButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: 'Eingabe verwerfen' });
}

function searchBox(page: Page): Locator {
  return page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
}

function searchLabel(page: Page): Locator {
  return page.getByRole('search', { name: 'Artikel suchen' }).locator('label');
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

function phoneBox(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Rufnummer/ });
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

// Stelle von Funghi groß auf dem Zettel nach `addEightLines`.
const FUNGHI_LARGE_LINE = 5;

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

// Drei offene Eingaben mit je einem Artikel; die dritte ist die aktuelle.
async function threeDrafts(page: Page): Promise<void> {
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
}

// Lieferung mit Funghi groß im Schritt „Kunde und Adresse“. Ohne Tastatur geöffnet, damit es auch unter
// 600 px Höhe geht; „Weiter“ legt den Fokus danach auf die Überschrift des Schritts.
async function deliveryAtAddressStep(page: Page): Promise<void> {
  await openNewOrderWithoutKeyboard(page, 'Lieferung');
  await variantButton(page, FUNGHI_LARGE).click();
  await expect(positionItems(page)).toHaveCount(1);
  await nextButton(page).click();
  await expect(placeField(page)).toBeAttached();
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

// Ist das Element ganz zu sehen, ohne von einem Scrollbereich, dem Viewport oder der Leiste unten
// abgeschnitten zu sein?
async function isFullyVisible(page: Page, locator: Locator): Promise<boolean> {
  const part = await visiblePart(locator);
  const bottomLimit = await navTop(page);
  return (
    part.top <= part.elementTop + 1 &&
    part.bottom >= part.elementBottom - 1 &&
    part.elementBottom <= bottomLimit + 1
  );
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

// Ausschnitt, in dem die Liste in sich scrollt (ohne eigenen Bereich: die ganze Liste, die Seite
// scrollt dann als Ganzes). Gemessen bei `scrollTop = 0`: Höhe des sichtbaren Ausschnitts samt
// Innenabstand und die Unterkante der zweiten Zeile, gezählt ab seiner Oberkante — so zählt der
// Innenabstand über der ersten Zeile mit.
interface ListClip {
  readonly clipHeight: number;
  readonly secondBottom: number;
  // Klasse des beschneidenden Bereichs, für die Meldung.
  readonly area: string;
}

function listClip(list: Locator): Promise<ListClip> {
  return list.evaluate((element): ListClip => {
    const items = element.querySelectorAll(':scope > li');
    const second = items[1];
    if (items[0] === undefined || second === undefined) throw new Error('weniger als zwei Zeilen');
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
    return {
      clipHeight: element.getBoundingClientRect().height,
      secondBottom: second.getBoundingClientRect().bottom - element.getBoundingClientRect().top,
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

// Unterhalb der festen Höhe: das Element ist nach dem Scrollen der Seite ganz zu sehen.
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

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Neue Bestellung mit fester Höhe in besonderen Zuständen', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  for (const { width, typeLabel } of [
    { width: 1280, typeLabel: 'Lieferung' },
    { width: 1024, typeLabel: 'Abholung' },
  ] as const) {
    test(`${width} × 470, ${typeLabel}, unter der festen Höhe wie heute: die Seite scrollt als Ganzes, Karte und Treffer mit mindestens zwei Zeilen erreichbar`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 470 });
      await signIn(page, seed);
      await openNewOrderWithoutKeyboard(page, typeLabel);
      await variantButton(page, FUNGHI_LARGE).click();
      await expect(positionItems(page)).toHaveCount(1);

      expect(await pageScrolls(page), 'die Seite scrollt als Ganzes').toBe(true);
      await expectAtLeastTwoRows(pizzaList(page), 'Karte');

      await searchBox(page).fill('Pizza');
      await expect(hits(page).getByRole('listitem')).toHaveCount(4);
      // Die Treffer bleiben stehen, wenn das Suchfeld den Fokus abgibt.
      await leaveField(page);
      expect(await pageScrolls(page), 'die Seite scrollt als Ganzes').toBe(true);
      await expectAtLeastTwoRows(hits(page), 'Treffer');
    });
  }

  test('1280 × 470 offline, unter der festen Höhe wie heute: die Seite scrollt als Ganzes, mit Offline-Hinweis bleibt die Karte mit mindestens zwei Zeilen erreichbar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 470 });
    await signIn(page, seed);
    await openNewOrderWithoutKeyboard(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(positionItems(page)).toHaveCount(1);

    await page.context().setOffline(true);
    await expect(
      page.getByText(/Diese Bestellung auf Papier aufnehmen; die Eingabe bleibt/),
    ).toBeVisible();

    expect(await pageScrolls(page), 'die Seite scrollt als Ganzes').toBe(true);
    await expectAtLeastTwoRows(pizzaList(page), 'Karte');
    await page.context().setOffline(false);
  });

  test('1280 × 470 mit drei offenen Eingaben, unter der festen Höhe wie heute: die Seite scrollt als Ganzes, die Karte bleibt mit mindestens zwei Zeilen erreichbar', async ({
    page,
  }) => {
    // Die Eingaben bei ausreichender Höhe anlegen („+ Neue Bestellung“ legt den Fokus ins Suchfeld);
    // geprüft wird ohne fokussiertes Feld bei der kleinen Größe.
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, seed);
    await threeDrafts(page);
    await leaveField(page);
    await page.setViewportSize({ width: 1280, height: 470 });

    expect(await pageScrolls(page), 'die Seite scrollt als Ganzes').toBe(true);
    await expectAtLeastTwoRows(pizzaList(page), 'Karte');
  });

  test('1280 × 800 mit 16 Positionen: eine weitere getippte Größe steht sichtbar im Zettel, der Fokus bleibt im Suchfeld', async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addLinesWithNotes(page, 16);

    await searchBox(page).fill('Funghi');
    await tapWhereVisible(page, variantButton(page, FUNGHI_LARGE), 'Funghi groß in den Treffern');

    await expect(positionItems(page)).toHaveCount(17);
    await expect(searchBox(page)).toBeFocused();
    await expectFullyVisible(page, positionItems(page).nth(16), 'neue Position');
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageScrollY(page), 'die Seite selbst hat nicht gescrollt').toBe(0);
  });

  test('1280 × 600 mit acht Positionen: die erhöhte Position steht sichtbar im Zettel, der Fokus bleibt im Suchfeld', async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ width: 1280, height: 600 });
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await addEightLines(page);

    await searchBox(page).fill('Funghi');
    const raised = positionItems(page).nth(FUNGHI_LARGE_LINE);
    expect(
      await isFullyVisible(page, raised),
      'vor dem Tipp ist die Position nicht ganz zu sehen',
    ).toBe(false);
    await tapWhereVisible(page, variantButton(page, FUNGHI_LARGE), 'Funghi groß in den Treffern');

    await expect(raised.locator('.qty__n')).toHaveText('2');
    await expect(searchBox(page)).toBeFocused();
    await expectFullyVisible(page, raised, 'erhöhte Position');
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageScrollY(page), 'die Seite selbst hat nicht gescrollt').toBe(0);
  });

  for (const { height, fixed } of [
    { height: 800, fixed: true },
    { height: 470, fixed: false },
  ] as const) {
    test(`1280 × ${height}: der Hinweis an der Mengen-Grenze ist ganz im Bild${fixed ? ', ohne zu scrollen' : ' (die Seite scrollt als Ganzes)'}`, async ({
      page,
    }) => {
      test.slow();
      await page.setViewportSize({ width: 1280, height });
      await signIn(page, seed);
      if (fixed) await openNewOrder(page, 'Abholung');
      else await openNewOrderWithoutKeyboard(page, 'Abholung');
      await addEightLines(page);

      const first = positionItems(page).first();
      const more = first.getByRole('button', { name: 'Eins mehr' });
      // Von 1 bis zur Grenze 99, dann einmal darüber.
      for (let quantity = 1; quantity < 99; quantity += 1) await more.click();
      await expect(first.locator('.qty__n')).toHaveText('99');
      await more.click();

      const notice = ticket(page).locator('.blocked', {
        hasText: 'Menge höchstens 99 je Position.',
      });
      await expect(notice).toBeAttached();
      if (fixed) await expectFullyVisible(page, notice, 'Hinweis Mengen-Grenze');
      else await expectReachable(page, notice, 'Hinweis Mengen-Grenze');
    });
  }

  test('1280 × 470, Lieferung, Tastatur offen im Straßenfeld: Kopf ausgeblendet, die Seite steht, Straßenfeld und erster Vorschlag im Bild, der OpenStreetMap-Hinweis erreichbar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 470 });
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    // Vorschläge gibt es nur beim Tippen: mit dem Fokus im Straßenfeld gilt der Modus „Tastatur offen“.
    await streetBox(page).fill('Lin');
    const firstOption = streetSuggestions(page).getByRole('option').first();
    await expect(firstOption).toBeAttached();
    await expect(page.getByRole('banner'), 'Kopfzeile im Modus ausgeblendet').toBeHidden();
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);

    await expectFullyVisible(page, streetBox(page), 'Straße');
    await expectFullyVisible(page, firstOption, 'erster Straßenvorschlag');

    const attribution = page.getByRole('link', { name: '© OpenStreetMap-Mitwirkende' });
    await attribution.scrollIntoViewIfNeeded();
    await expectFullyVisible(page, attribution, 'OpenStreetMap-Hinweis');
  });

  for (const { width, height, fixed } of [
    { width: 1280, height: 470, fixed: false },
    { width: 1280, height: 700, fixed: true },
    { width: 1138, height: 712, fixed: true },
  ] as const) {
    test(`${width} × ${height}, Lieferung unter dem Mindestwert: „Bestellung anlegen“ und „Eingabe verwerfen“ ${fixed ? 'im Bild, der Rahmen der Seite läuft nicht über' : 'erreichbar (die Seite scrollt als Ganzes)'}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await signIn(page, seed);
      await deliveryAtAddressStep(page);
      await phoneBox(page).fill('+49 30 23125 862');
      await page.getByRole('textbox', { name: /^Name/ }).fill('Höhenprobe Mindestwert (erfunden)');
      await streetBox(page).fill('Linienweg (erfunden)');
      await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
      await placeField(page).selectOption({ label: ALTDORF_OPTION });
      await expect(ticket(page).locator('.warn-note')).toContainText(
        /Unter dem Mindestbestellwert/,
      );
      // Die Auswahl „Ort“ hatte zuletzt den Fokus.
      await leaveField(page);

      const show = fixed ? expectFullyVisible : expectReachable;
      if (fixed) {
        expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
        expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
      }
      await show(page, ticket(page).locator('.warn-note'), 'Mindestwert-Hinweis');
      await show(page, createButton(page), 'Bestellung anlegen');
      await show(page, discardButton(page), 'Eingabe verwerfen');
    });
  }

  for (const { height, fixed } of [
    { height: 800, fixed: true },
    { height: 470, fixed: false },
  ] as const) {
    test(`1280 × ${height}, Lieferung offline im Kunden-Schritt: Sperrhinweis, „Bestellung anlegen“ und „Eingabe verwerfen“ ${fixed ? 'im Bild, der Rahmen der Seite läuft nicht über' : 'erreichbar (die Seite scrollt als Ganzes)'}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height });
      await signIn(page, seed);
      await deliveryAtAddressStep(page);
      await phoneBox(page).fill('+49 30 23125 863');
      await page.getByRole('textbox', { name: /^Name/ }).fill('Höhenprobe Sperre (erfunden)');
      await streetBox(page).fill('Linienweg (erfunden)');
      await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
      await placeField(page).selectOption({ label: ALTDORF_OPTION });
      await expect(ticket(page).locator('.warn-note')).toContainText(
        /Unter dem Mindestbestellwert/,
      );

      await page.context().setOffline(true);
      const blocked = ticket(page).locator('.blocked', {
        hasText: 'Offline: diese Bestellung auf Papier aufnehmen.',
      });
      await expect(blocked).toBeAttached();
      // Die Auswahl „Ort“ hatte zuletzt den Fokus.
      await leaveField(page);

      const show = fixed ? expectFullyVisible : expectReachable;
      if (fixed) {
        expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
        expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
      }
      await show(page, blocked, 'Sperrhinweis');
      await show(page, createButton(page), 'Bestellung anlegen');
      await show(page, discardButton(page), 'Eingabe verwerfen');
      await page.context().setOffline(false);
    });
  }

  test('1280 × 470, Lieferung: nach „Weiter“ ist die Rufnummer ganz im Bild', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 470 });
    await signIn(page, seed);
    await deliveryAtAddressStep(page);

    await expect(phoneBox(page)).toBeAttached();
    await expectFullyVisible(page, phoneBox(page), 'Rufnummer');
  });

  test('1280 × 470: nach dem Anlegen sind „Nächste Bestellung“ und „Zur Übersicht“ erreichbar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 470 });
    await signIn(page, seed);
    await openNewOrderWithoutKeyboard(page, 'Abholung');
    await variantButton(page, FUNGHI_LARGE).click();
    await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);
    // Nach jeder Eingabe den Fokus aus dem Feld nehmen: geprüft wird die Seite ohne Tastatur; Tipps
    // bei offener Tastatur prüft tastatur-offen.spec.ts.
    await phoneBox(page).fill('+49 30 23125 861');
    await leaveField(page);
    await nextButton(page).click();
    await page.getByRole('textbox', { name: /^Name/ }).fill('Höhenprobe Bestätigung (erfunden)');
    await leaveField(page);
    await createButton(page).click();
    await expect(page.getByRole('heading', { name: /^Bestellung .+ angelegt$/ })).toBeVisible();

    for (const name of ['Nächste Bestellung', 'Zur Übersicht']) {
      const button = page.getByRole('main').getByRole('button', { name });
      await button.scrollIntoViewIfNeeded();
      await expectFullyVisible(page, button, name);
    }
  });

  for (const { width, height } of [
    { width: 761, height: 420 },
    { width: 853, height: 533 },
  ]) {
    test(`${width} × ${height}, unter der festen Höhe wie heute: die Seite scrollt als Ganzes, „Weiter“ und die Karte mit mindestens zwei Zeilen erreichbar`, async ({
      page,
    }) => {
      // Die Position bei ausreichender Höhe aufnehmen; geprüft wird erst danach bei der kleinen Größe.
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await variantButton(page, FUNGHI_LARGE).click();
      await expect(positionItems(page)).toHaveCount(1);
      await leaveField(page);
      await page.setViewportSize({ width, height });
      await expect(nextButton(page)).toBeAttached();

      // Die Seite scrollt als Ganzes; „Weiter“ darf erst nach dem Scrollen im Bild sein.
      expect(await pageScrolls(page), 'die Seite scrollt als Ganzes').toBe(true);
      await nextButton(page).scrollIntoViewIfNeeded();
      await expectAtLeastTwoRows(pizzaList(page), 'Karte');
      await expectFullyVisible(page, nextButton(page), 'Weiter');
    });
  }

  test('1280 × 470: die Beschriftung des Suchfelds ist zu sehen', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 470 });
    await signIn(page, seed);
    await openNewOrderWithoutKeyboard(page, 'Abholung');

    await expect(searchLabel(page)).toHaveText(/^Artikel · Nummer oder Name/);
    const box = await boxOf(searchLabel(page), 'Beschriftung des Suchfelds');
    expect(box.height, 'Beschriftung sichtbar, nicht nur für Vorleser').toBeGreaterThan(1);
    await expectFullyVisible(page, searchLabel(page), 'Beschriftung des Suchfelds');
  });
});

// Der Hinweis „Geschlossen“ nimmt denselben Platz wie der Hinweis ohne Verbindung (unter der Eingabespalte,
// von der Artikelliste bzw. dem Kunden-Schritt): die Seite steht, der Fuß des Zettels bleibt im Bild.
test.describe('Annahme · Neue Bestellung mit fester Höhe außerhalb der Öffnungszeit', () => {
  test.beforeAll(() => {
    seed = seedAndRead('pnpm seed:closed');
  });

  test.afterAll(() => {
    seedAndRead();
  });

  function closedNote(page: Page): Locator {
    return page.getByRole('main').locator('.note--error', { hasText: 'Geschlossen' });
  }

  async function expectPageStands(page: Page): Promise<void> {
    expect(await pageScrolls(page), 'die Seite scrollt nicht als Ganzes').toBe(false);
    expect(await pageFrameOverflows(page), 'der Rahmen der Seite läuft nicht über').toBe(false);
    await expectFullyVisible(page, closedNote(page), 'Hinweis Geschlossen');
  }

  for (const height of [800, 755]) {
    for (const typeLabel of ['Abholung', 'Mitnehmen', 'Lieferung'] as const) {
      test(`1280 × ${height}, ${typeLabel}: der Hinweis oben kostet kein Scrollen der Seite, in beiden Schritten`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 1280, height });
        await signIn(page, seed);
        await openNewOrderWithoutKeyboard(page, typeLabel);
        const firstPreview = page.waitForResponse((res) =>
          res.url().endsWith('/api/orders/preview'),
        );
        await variantButton(page, FUNGHI_LARGE).click();
        const openingDay = await openingDayOf(firstPreview);
        await expect(closedNote(page)).toBeVisible();
        await leaveField(page);

        await expectPageStands(page);
        await expectAtLeastTwoRows(pizzaList(page), 'Karte');
        await expectFullyVisible(page, nextButton(page), 'Weiter');

        await nextButton(page).click();
        await expect(createButton(page)).toBeVisible();
        await page.locator('.timebox').getByLabel('Datum').fill(openingDay);
        await leaveField(page);

        await expectPageStands(page);
        const blocked = ticket(page).locator('.ticket__foot > .blocked');
        // Geschlossen ist die Vorbestellung vorgewählt: Sie wartet auf die Uhrzeit.
        await expect(blocked).toHaveText('Erst die Uhrzeit wählen.');
        await expectFullyVisible(page, blocked, 'Grund am Knopf');
        await expectFullyVisible(page, createButton(page), 'Bestellung anlegen');
        await expectFullyVisible(page, discardButton(page), 'Eingabe verwerfen');
      });
    }
  }
});
